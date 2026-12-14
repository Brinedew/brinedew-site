#!/usr/bin/env python3
"""Deterministic daily-note intake scanner, multi-route router, and ledger manager.

Scans `content/YYYY-MM-DD.md` files, segments them into topical blocks (keeping
contiguous `### Card N` flashcard subsections grouped under their parent heading),
computes SHA-256 hashes per file and per section, suggests destination routes,
matches concepts against `content/wiki/*.md`, and tracks per-section multi-route
state in `.agents/skills/daily-note-wiki-editor/state/intake_ledger.json`
(outside `content/` so Quartz never publishes operational metadata).

Supported destination routes:
  - wiki      : Brinedew wiki article / glossary work (`daily-note-wiki-editor`)
  - anki      : Anki deck build / rebuild (`anki-deck-building` + `anki-deck-qc`)
  - site      : Quartz / website / app / tooling engineering task
  - post      : Blog post / essay lead (`content/posts/`)
  - reference : Non-buildable context (clarity notes, tweets, personal thoughts)

Supported per-route statuses:
  - queued    : Routed to this destination, work not yet completed
  - done      : Integrated / built at this destination
  - deferred  : Waiting on primary sources or owner decision
  - dismissed : Explicitly non-actionable for this destination (with reason)
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import sys
from pathlib import Path

DAILY_NOTE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\.md$")
CARD_SUBHEADING_RE = re.compile(r"^###\s+Card\s+\d+\b", re.IGNORECASE)

VALID_ROUTES = ("wiki", "anki", "site", "post", "reference")
VALID_STATUSES = ("queued", "done", "deferred", "dismissed")
OPEN_STATUSES = frozenset({"queued", "deferred"})
CLOSED_STATUSES = frozenset({"done", "dismissed"})


def locate_repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in [here.parents[4], Path.cwd().resolve(), Path.cwd().resolve() / "Website"]:
        if (parent / "content" / "wiki").is_dir():
            return parent
    raise FileNotFoundError("Could not locate Website repo root containing content/wiki.")


def parse_frontmatter(raw: str) -> tuple[dict, str]:
    match = re.match(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?", raw)
    if not match:
        return {}, raw
    fm_block = match.group(1)
    body = raw[match.end() :]
    meta: dict = {}
    current_key: str | None = None
    for line in fm_block.splitlines():
        if re.match(r"^\s*-\s+", line) and current_key:
            item = re.sub(r"^\s*-\s+", "", line).strip().strip("'\"")
            existing = meta.get(current_key)
            if isinstance(existing, list):
                existing.append(item)
            else:
                meta[current_key] = [item]
            continue
        kv = re.match(r"^([A-Za-z0-9_-]+)\s*:\s*(.*)$", line)
        if not kv:
            continue
        key, val = kv.group(1), kv.group(2).strip()
        current_key = key
        if val.startswith("[") and val.endswith("]"):
            inner = val[1:-1].strip()
            meta[key] = (
                [p.strip().strip("'\"") for p in inner.split(",") if p.strip()]
                if inner
                else []
            )
        elif val == "":
            meta[key] = []
        else:
            meta[key] = val.strip("'\"")
    return meta, body


def sha256_text(text: str) -> str:
    normalized = "\n".join(line.rstrip() for line in text.strip().splitlines())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:16]


def load_wiki_index(wiki_dir: Path) -> list[dict]:
    entries: list[dict] = []
    for path in sorted(wiki_dir.glob("*.md")):
        if path.name in {"index.md", "Wiki Assessment.md"}:
            continue
        raw = path.read_text(encoding="utf-8", errors="replace")
        meta, _ = parse_frontmatter(raw)
        title = str(meta.get("title") or path.stem).strip()
        aliases_raw = meta.get("aliases") or []
        if isinstance(aliases_raw, str):
            aliases_raw = [aliases_raw]
        terms = {path.stem.lower(), title.lower()}
        for alias in aliases_raw:
            if alias and len(str(alias).strip()) >= 3:
                terms.add(str(alias).strip().lower())
        stem_words = path.stem.replace("-", " ").lower()
        if len(stem_words) >= 4:
            terms.add(stem_words)
        entries.append(
            {
                "rel_path": f"wiki/{path.name}",
                "title": title,
                "class": str(meta.get("class") or ""),
                "vital_level": str(meta.get("vital_level") or ""),
                "terms": sorted((t for t in terms if len(t) >= 3), key=len, reverse=True),
            }
        )
    return entries


def suggest_routes(heading: str, text: str) -> list[str]:
    """Advisory route hints for `inspect` output. Never auto-mutates ledger state."""
    blob = f"{heading}\n{text}"
    lower = blob.lower()
    hints: list[str] = []

    if (
        re.search(r"\bnew anki deck\b|\banki\b|{{c\d+::", lower)
        or re.search(r"\*\*card\s+\d+\*\*|###\s+card\s+\d+", lower)
        or re.search(r"\[(masked-column table|chunked stages|anking 1-by-1|structured cloze|inverted example)\]", lower)
    ):
        hints.append("anki")

    if re.search(r"\b(quartz|tooltip|hovering over|css|sidebar|nav|plugin|script|linter|cli)\b", lower):
        hints.append("site")

    if re.search(r"\b(blog post|post idea|essay idea|substack)\b", lower):
        hints.append("post")

    if re.search(
        r"\b(wiki page|wiki article|wiki list|wiki enrichment|tier list|taxonomy|mechanism|pathway|senescence|longevity)\b",
        lower,
    ) and "anki" not in hints:
        hints.append("wiki")

    if not hints:
        hints.append("wiki")
    return hints


def split_sections(raw: str) -> list[dict]:
    _, body = parse_frontmatter(raw)
    if not body.strip():
        return []
    lines = body.splitlines()
    sections: list[dict] = []
    current_heading = "(Lead / Opening)"
    current_lines: list[str] = []

    def flush() -> None:
        text = "\n".join(current_lines).strip()
        if not text:
            return
        words = len(re.findall(r"\S+", text))
        svg_count = len(re.findall(r"```svg|<svg\b", text, flags=re.IGNORECASE))
        table_count = len(re.findall(r"\n\|[^\n]+\|\r?\n\|[\s:|-]+\|", "\n" + text))
        card_count = len(re.findall(r"(?im)^(?:###\s+Card\s+\d+|\*\*Card\s+\d+\*\*)", text))
        sections.append(
            {
                "heading": current_heading,
                "hash": sha256_text(text),
                "words": words,
                "svg_count": svg_count,
                "table_count": table_count,
                "card_count": card_count,
                "suggested_routes": suggest_routes(current_heading, text),
                "text": text,
            }
        )

    for line in lines:
        heading_match = re.match(r"^(#{1,3})\s+(.+)$", line)
        if heading_match and not CARD_SUBHEADING_RE.match(line):
            flush()
            current_heading = heading_match.group(2).strip()
            current_lines = [line]
        else:
            current_lines.append(line)
    flush()
    return sections


def match_wiki_candidates(text: str, wiki_entries: list[dict], limit: int = 8) -> list[dict]:
    lowered = text.lower()
    scored: list[tuple[int, dict]] = []
    for entry in wiki_entries:
        hits = 0
        matched_term = ""
        for term in entry["terms"]:
            pattern = r"(?<![a-z0-9])" + re.escape(term) + r"(?![a-z0-9])"
            count = len(re.findall(pattern, lowered))
            if count > 0:
                hits += count * max(1, len(term.split()))
                if not matched_term:
                    matched_term = term
        if hits > 0:
            scored.append((hits, {**entry, "score": hits, "matched_term": matched_term}))
    scored.sort(key=lambda item: (-item[0], item[1]["rel_path"]))
    return [item[1] for item in scored[:limit]]


def load_ledger(ledger_path: Path) -> dict:
    if not ledger_path.exists():
        return {"version": 2, "processed_notes": {}}
    return json.loads(ledger_path.read_text(encoding="utf-8"))


def save_ledger(ledger_path: Path, data: dict) -> None:
    data["version"] = 2
    ledger_path.parent.mkdir(parents=True, exist_ok=True)
    with ledger_path.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def effective_section_routes(recorded: dict | None, section_hash: str) -> dict[str, dict]:
    """Return normalized `{route: {status, targets, notes, updated_at}}` for one section.

    Backward-compatible with v1 entries that only stored `section_hashes`.
    """
    if not recorded:
        return {}
    explicit = recorded.get("section_routes", {}).get(section_hash)
    if isinstance(explicit, dict) and explicit:
        return {k: dict(v) for k, v in explicit.items()}
    if section_hash in set(recorded.get("section_hashes", [])):
        return {
            "wiki": {
                "status": "done",
                "targets": list(recorded.get("targets_touched", [])),
                "notes": "",
                "updated_at": recorded.get("processed_at", ""),
            }
        }
    return {}


def analyze_daily_note(path: Path, wiki_entries: list[dict], ledger: dict) -> dict:
    date_key = path.stem
    raw = path.read_text(encoding="utf-8", errors="replace")
    file_hash = sha256_text(raw)
    sections = split_sections(raw)
    total_words = sum(s["words"] for s in sections)
    total_svgs = sum(s["svg_count"] for s in sections)
    total_tables = sum(s["table_count"] for s in sections)

    recorded = ledger.get("processed_notes", {}).get(date_key)

    unrouted_count = 0
    open_by_route: dict[str, int] = {r: 0 for r in VALID_ROUTES}
    done_by_route: dict[str, int] = {r: 0 for r in VALID_ROUTES}
    deferred_by_route: dict[str, int] = {r: 0 for r in VALID_ROUTES}
    dismissed_by_route: dict[str, int] = {r: 0 for r in VALID_ROUTES}

    for sec in sections:
        routes = effective_section_routes(recorded, sec["hash"])
        sec["routes"] = routes
        if not routes:
            sec["status"] = "unrouted"
            unrouted_count += 1
        else:
            has_open = any(r.get("status") in OPEN_STATUSES for r in routes.values())
            sec["status"] = "open" if has_open else "closed"
            for rname, rinfo in routes.items():
                st = rinfo.get("status", "queued")
                if rname not in open_by_route:
                    continue
                if st == "queued":
                    open_by_route[rname] += 1
                elif st == "deferred":
                    open_by_route[rname] += 1
                    deferred_by_route[rname] += 1
                elif st == "done":
                    done_by_route[rname] += 1
                elif st == "dismissed":
                    dismissed_by_route[rname] += 1

        sec["candidates"] = [
            {
                "rel_path": c["rel_path"],
                "title": c["title"],
                "class": c["class"],
                "score": c["score"],
            }
            for c in match_wiki_candidates(sec["text"], wiki_entries, limit=5)
        ]

    total_open_routes = sum(open_by_route.values())

    if total_words == 0:
        status = "empty"
    elif not recorded:
        status = "unrouted"
    elif recorded.get("file_hash") != file_hash and unrouted_count > 0:
        status = "modified_since_processed"
    elif unrouted_count > 0:
        status = "partially_routed"
    elif total_open_routes > 0:
        status = "queued"
    else:
        status = "complete"

    top_candidates = [
        {
            "rel_path": c["rel_path"],
            "title": c["title"],
            "class": c["class"],
            "score": c["score"],
        }
        for c in match_wiki_candidates(raw, wiki_entries, limit=8)
    ]

    return {
        "date": date_key,
        "file": f"content/{path.name}",
        "status": status,
        "file_hash": file_hash,
        "words": total_words,
        "sections_total": len(sections),
        "sections_unrouted": unrouted_count,
        "sections_unprocessed": unrouted_count + open_by_route["wiki"],
        "open_by_route": {k: v for k, v in open_by_route.items() if v > 0},
        "deferred_by_route": {k: v for k, v in deferred_by_route.items() if v > 0},
        "done_by_route": {k: v for k, v in done_by_route.items() if v > 0},
        "dismissed_by_route": {k: v for k, v in dismissed_by_route.items() if v > 0},
        "svg_count": total_svgs,
        "table_count": total_tables,
        "top_wiki_candidates": top_candidates,
        "recorded": recorded,
        "sections": sections,
    }


def note_matches_scan_filter(info: dict, args: argparse.Namespace) -> bool:
    if info["status"] == "empty":
        return bool(args.all)
    if args.all:
        return True
    if args.unrouted:
        return info["sections_unrouted"] > 0

    route = getattr(args, "route", None)
    want_status = getattr(args, "status", "open")

    if route:
        matching = 0
        for sec in info["sections"]:
            rinfo = sec["routes"].get(route)
            if rinfo is None:
                continue
            st = rinfo.get("status")
            if want_status == "all":
                matching += 1
            elif want_status == "open" and st in OPEN_STATUSES:
                matching += 1
            elif st == want_status:
                matching += 1
        # For `scan --route wiki` (default open), also surface brand-new unrouted notes
        # unless the user explicitly filtered to a concrete status like `queued`/`done`.
        if route == "wiki" and want_status == "open" and info["sections_unrouted"] > 0:
            return True
        return matching > 0

    return info["sections_unrouted"] > 0 or bool(info["open_by_route"])


def format_route_summary(info: dict) -> str:
    parts: list[str] = []
    if info["sections_unrouted"] > 0:
        parts.append(f"unrouted:{info['sections_unrouted']}")
    for r in VALID_ROUTES:
        cnt = info["open_by_route"].get(r, 0)
        if cnt:
            parts.append(f"{r}:{cnt} open")
    if not parts:
        done_parts = [f"{r}:{info['done_by_route'][r]}" for r in VALID_ROUTES if r in info["done_by_route"]]
        return "all closed (" + ", ".join(done_parts) + ")" if done_parts else "all closed"
    return ", ".join(parts)


def cmd_scan(args: argparse.Namespace, repo_root: Path, ledger_path: Path) -> int:
    content_dir = repo_root / "content"
    wiki_entries = load_wiki_index(content_dir / "wiki")
    ledger = load_ledger(ledger_path)

    note_paths = sorted(
        p for p in content_dir.iterdir() if p.is_file() and DAILY_NOTE_RE.match(p.name)
    )
    summaries = []
    for path in note_paths:
        info = analyze_daily_note(path, wiki_entries, ledger)
        if not note_matches_scan_filter(info, args):
            continue
        summaries.append({k: v for k, v in info.items() if k != "sections"})

    if args.json:
        print(json.dumps(summaries, indent=2, ensure_ascii=False))
        return 0

    scope_label = (
        "unrouted daily-note sections"
        if args.unrouted
        else (f"daily notes for route `{args.route}` ({args.status})" if args.route else "daily notes needing triage or route work")
    )
    if not summaries:
        print(f"No {scope_label}.")
        return 0

    print(f"Found {len(summaries)} daily note(s) ({scope_label}):\n")
    for item in summaries:
        cand_str = ", ".join(
            f"{c['rel_path']} ({c['class'] or 'unrated'})"
            for c in item["top_wiki_candidates"][:5]
        ) or "none (likely new topic)"
        print(
            f"- {item['date']} [{item['status'].upper()}] "
            f"({item['words']} words, {item['sections_total']} sections | {format_route_summary(item)}, "
            f"{item['table_count']} table(s), {item['svg_count']} SVG(s))"
        )
        if not args.route or args.route == "wiki":
            print(f"  Candidate wiki matches: {cand_str}")
    return 0


def cmd_inspect(args: argparse.Namespace, repo_root: Path, ledger_path: Path) -> int:
    content_dir = repo_root / "content"
    note_path = content_dir / f"{args.date}.md"
    if not note_path.exists():
        print(f"Daily note not found: {note_path}", file=sys.stderr)
        return 1

    wiki_entries = load_wiki_index(content_dir / "wiki")
    ledger = load_ledger(ledger_path)
    info = analyze_daily_note(note_path, wiki_entries, ledger)

    if args.json:
        for sec in info["sections"]:
            sec["preview"] = sec.pop("text")[:300]
        print(json.dumps(info, indent=2, ensure_ascii=False))
        return 0

    print(
        f"=== {info['date']} ({info['status'].upper()}) | {info['words']} words | "
        f"{format_route_summary(info)} | {info['table_count']} table(s) | {info['svg_count']} SVG(s) ==="
    )
    for idx, sec in enumerate(info["sections"], start=1):
        cands = ", ".join(f"{c['rel_path']}" for c in sec["candidates"]) or "none"
        preview = " ".join(sec["text"].splitlines()[:3]).strip()
        if len(preview) > 160:
            preview = preview[:157] + "..."
        if sec["routes"]:
            route_badge = ", ".join(
                f"{r}:{d.get('status', 'queued').upper()}" for r, d in sorted(sec["routes"].items())
            )
        else:
            route_badge = f"UNROUTED (suggest: {'/'.join(sec['suggested_routes'])})"
        cards_str = f", {sec['card_count']} cards" if sec["card_count"] else ""
        print(
            f"\n[{idx}] {sec['heading']} [{route_badge}] "
            f"(hash={sec['hash']}, {sec['words']}w, {sec['table_count']} tbl, {sec['svg_count']} svg{cards_str})"
        )
        print(f"    Matches: {cands}")
        print(f"    Preview: {preview}")
        for rname, rinfo in sorted(sec["routes"].items()):
            t_str = ", ".join(rinfo.get("targets") or [])
            n_str = rinfo.get("notes") or ""
            if t_str or n_str:
                print(f"    Route {rname}: targets=[{t_str}] {n_str}".rstrip())
    return 0


def resolve_section_selection(sections: list[dict], raw_selection: str) -> list[str]:
    """Resolve comma-separated 1-based indices, index ranges (`11-18`), or section hashes."""
    if not raw_selection.strip():
        return [s["hash"] for s in sections]
    by_index = {str(i): s["hash"] for i, s in enumerate(sections, start=1)}
    by_hash = {s["hash"]: s["hash"] for s in sections}
    selected: list[str] = []
    invalid: list[str] = []

    def add_hash(h: str) -> None:
        if h not in selected:
            selected.append(h)

    for token in raw_selection.split(","):
        token = token.strip()
        if not token:
            continue
        range_match = re.match(r"^(\d+)\s*-\s*(\d+)$", token)
        if range_match:
            start, end = int(range_match.group(1)), int(range_match.group(2))
            if start < 1 or end > len(sections) or start > end:
                invalid.append(token)
                continue
            for idx in range(start, end + 1):
                add_hash(by_index[str(idx)])
            continue
        resolved = by_index.get(token) or by_hash.get(token)
        if not resolved:
            invalid.append(token)
        else:
            add_hash(resolved)

    if invalid:
        raise ValueError(
            "Unknown section selector(s): "
            + ", ".join(invalid)
            + ". Use [n] indices, ranges like 2-5, or full section hashes from `inspect`."
        )
    return selected


def ensure_v2_entry(ledger: dict, date_key: str, sections: list[dict], file_hash: str) -> dict:
    """Hydrate an existing v1/v2 ledger entry into canonical v2 shape without losing prior data."""
    processed_notes = ledger.setdefault("processed_notes", {})
    existing = processed_notes.get(date_key)
    current_hashes = [s["hash"] for s in sections]
    section_routes: dict[str, dict[str, dict]] = {}

    if existing:
        raw_routes = existing.get("section_routes") or {}
        for h, rmap in raw_routes.items():
            if isinstance(rmap, dict):
                section_routes[h] = {k: dict(v) for k, v in rmap.items()}
        for h in existing.get("section_hashes", []):
            if h not in section_routes:
                section_routes[h] = {
                    "wiki": {
                        "status": "done",
                        "targets": list(existing.get("targets_touched", [])),
                        "notes": "",
                        "updated_at": existing.get("processed_at", ""),
                    }
                }
        entry = {
            "file_hash": file_hash,
            "section_hashes": list(existing.get("section_hashes", [])),
            "section_routes": section_routes,
            "processed_at": existing.get("processed_at", ""),
            "targets_touched": list(existing.get("targets_touched", [])),
            "notes": existing.get("notes", ""),
        }
    else:
        entry = {
            "file_hash": file_hash,
            "section_hashes": [],
            "section_routes": {},
            "processed_at": "",
            "targets_touched": [],
            "notes": "",
        }

    # Prune stale hashes that no longer exist? Keep only hashes present in file if re-routing?
    # Keep unknown hashes intact in section_routes to preserve audit trail, but order section_hashes by current_hashes.
    entry["_current_order"] = current_hashes
    processed_notes[date_key] = entry
    return entry


def finalize_v2_entry(entry: dict, now_iso: str) -> None:
    current_order = entry.pop("_current_order", [])
    sroutes = entry.get("section_routes", {})
    closed_hashes = {
        h
        for h, rmap in sroutes.items()
        if rmap and all(r.get("status") in CLOSED_STATUSES for r in rmap.values())
    }
    entry["section_hashes"] = [h for h in current_order if h in closed_hashes]
    entry["processed_at"] = now_iso


def apply_route(
    repo_root: Path,
    ledger_path: Path,
    date_key: str,
    sections_arg: str,
    route: str,
    status: str,
    targets_arg: str,
    notes_arg: str,
) -> int:
    note_path = repo_root / "content" / f"{date_key}.md"
    if not note_path.exists():
        print(f"Daily note not found: {note_path}", file=sys.stderr)
        return 1

    raw = note_path.read_text(encoding="utf-8", errors="replace")
    file_hash = sha256_text(raw)
    sections = split_sections(raw)
    targets = [t.strip() for t in (targets_arg or "").split(",") if t.strip()]

    try:
        selected_hashes = resolve_section_selection(sections, sections_arg or "")
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    ledger = load_ledger(ledger_path)
    entry = ensure_v2_entry(ledger, date_key, sections, file_hash)
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()

    for h in selected_hashes:
        rmap = entry["section_routes"].setdefault(h, {})
        prev = rmap.get(route, {})
        merged_targets = list(dict.fromkeys((prev.get("targets") or []) + targets)) if targets else list(prev.get("targets") or [])
        merged_note = notes_arg.strip() if notes_arg.strip() else prev.get("notes", "")
        rmap[route] = {
            "status": status,
            "targets": merged_targets,
            "notes": merged_note,
            "updated_at": now_iso,
        }

    if targets:
        entry["targets_touched"] = list(dict.fromkeys(entry.get("targets_touched", []) + targets))
    if notes_arg.strip():
        entry["notes"] = (entry.get("notes", "") + "\n" + notes_arg.strip()).strip()

    finalize_v2_entry(entry, now_iso)
    save_ledger(ledger_path, ledger)

    print(
        f"Routed {len(selected_hashes)}/{len(sections)} section(s) in {date_key} "
        f"-> {route}:{status} (file_hash={file_hash})."
    )
    return 0


def cmd_route(args: argparse.Namespace, repo_root: Path, ledger_path: Path) -> int:
    return apply_route(
        repo_root=repo_root,
        ledger_path=ledger_path,
        date_key=args.date,
        sections_arg=args.sections or "",
        route=args.to,
        status=args.status,
        targets_arg=args.targets or "",
        notes_arg=args.notes or "",
    )


def cmd_mark(args: argparse.Namespace, repo_root: Path, ledger_path: Path) -> int:
    """Backward-compatible shorthand for `route --to <route> --status <status>` (default wiki:done)."""
    return apply_route(
        repo_root=repo_root,
        ledger_path=ledger_path,
        date_key=args.date,
        sections_arg=args.sections or "",
        route=args.route,
        status=args.status,
        targets_arg=args.targets or "",
        notes_arg=args.notes or "",
    )


def cmd_unmark(args: argparse.Namespace, repo_root: Path, ledger_path: Path) -> int:
    """Reopen sections by clearing a route (or all routes) so they return to unrouted."""
    note_path = repo_root / "content" / f"{args.date}.md"
    if not note_path.exists():
        print(f"Daily note not found: {note_path}", file=sys.stderr)
        return 1

    raw = note_path.read_text(encoding="utf-8", errors="replace")
    file_hash = sha256_text(raw)
    sections = split_sections(raw)
    try:
        reopen_hashes = set(resolve_section_selection(sections, args.sections or ""))
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    ledger = load_ledger(ledger_path)
    if args.date not in ledger.get("processed_notes", {}):
        print(f"No processed entry for {args.date}.", file=sys.stderr)
        return 1

    entry = ensure_v2_entry(ledger, args.date, sections, file_hash)
    reopened = 0
    for h in reopen_hashes:
        rmap = entry["section_routes"].get(h)
        if not rmap:
            continue
        if args.route:
            if args.route in rmap:
                del rmap[args.route]
                reopened += 1
            if not rmap:
                del entry["section_routes"][h]
        else:
            del entry["section_routes"][h]
            reopened += 1

    if args.notes:
        entry["notes"] = (entry.get("notes", "") + "\n" + args.notes).strip()

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    finalize_v2_entry(entry, now_iso)
    save_ledger(ledger_path, ledger)
    route_desc = f"route `{args.route}` on " if args.route else ""
    print(f"Reopened {route_desc}{reopened} section(s) in {args.date}.")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_scan = sub.add_parser("scan", help="List daily notes needing triage or open route work")
    p_scan.add_argument("--all", action="store_true", help="Include completely closed and empty notes")
    p_scan.add_argument("--unrouted", action="store_true", help="Only notes with unrouted sections")
    p_scan.add_argument(
        "--route",
        choices=VALID_ROUTES,
        default=None,
        help="Filter to one destination queue (wiki, anki, site, post, reference)",
    )
    p_scan.add_argument(
        "--status",
        choices=("open", "all", *VALID_STATUSES),
        default="open",
        help="Status filter when --route is given (default: open = queued + deferred)",
    )
    p_scan.add_argument("--json", action="store_true", help="Output JSON")

    p_inspect = sub.add_parser("inspect", help="Inspect sections, routes, and wiki matches for one daily note")
    p_inspect.add_argument("--date", required=True, help="Daily note date (YYYY-MM-DD)")
    p_inspect.add_argument("--json", action="store_true", help="Output JSON")

    p_route = sub.add_parser("route", help="Assign or update a destination route and status on selected sections")
    p_route.add_argument("--date", required=True, help="Daily note date (YYYY-MM-DD)")
    p_route.add_argument(
        "--sections",
        default="",
        help="Comma-separated 1-based indices, ranges (e.g. '11-18'), or full hashes. Omit for all sections.",
    )
    p_route.add_argument("--to", required=True, choices=VALID_ROUTES, help="Destination route")
    p_route.add_argument(
        "--status",
        choices=VALID_STATUSES,
        default="queued",
        help="Route status (default: queued)",
    )
    p_route.add_argument("--targets", default="", help="Comma-separated targets (wiki paths, Anki deck names, Linear IDs)")
    p_route.add_argument("--notes", default="", help="Brief summary or triage rationale")

    p_mark = sub.add_parser("mark", help="Mark sections done (shorthand for `route --to wiki --status done`)")
    p_mark.add_argument("--date", required=True, help="Daily note date (YYYY-MM-DD)")
    p_mark.add_argument(
        "--sections",
        default="",
        help="Comma-separated 1-based indices, ranges (e.g. '2-5'), or full hashes. Omit for all sections.",
    )
    p_mark.add_argument("--route", choices=VALID_ROUTES, default="wiki", help="Destination route (default: wiki)")
    p_mark.add_argument("--status", choices=VALID_STATUSES, default="done", help="Route status (default: done)")
    p_mark.add_argument("--targets", default="", help="Comma-separated targets updated/created")
    p_mark.add_argument("--notes", default="", help="Summary of what was integrated or decided")

    p_unmark = sub.add_parser("unmark", help="Clear a route (or all routes) on sections to reopen triage")
    p_unmark.add_argument("--date", required=True, help="Daily note date (YYYY-MM-DD)")
    p_unmark.add_argument(
        "--sections",
        required=True,
        help="Comma-separated 1-based indices, ranges (e.g. '2-5'), or full hashes to reopen",
    )
    p_unmark.add_argument("--route", choices=VALID_ROUTES, default=None, help="Only clear this route (omit to clear all)")
    p_unmark.add_argument("--notes", default="", help="Reason the section was reopened")

    return parser


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = build_parser()
    args = parser.parse_args(argv)
    repo_root = locate_repo_root()
    ledger_path = (
        repo_root
        / ".agents"
        / "skills"
        / "daily-note-wiki-editor"
        / "state"
        / "intake_ledger.json"
    )

    if args.cmd == "scan":
        return cmd_scan(args, repo_root, ledger_path)
    if args.cmd == "inspect":
        return cmd_inspect(args, repo_root, ledger_path)
    if args.cmd == "route":
        return cmd_route(args, repo_root, ledger_path)
    if args.cmd == "mark":
        return cmd_mark(args, repo_root, ledger_path)
    if args.cmd == "unmark":
        return cmd_unmark(args, repo_root, ledger_path)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
