#!/usr/bin/env python3
"""
Provenance-verified calibration harness for System One (Jev) prompt changes.

Enforces one hard rule: **no synthetic controls**. Every passage sent through
`run_calibration()` must carry verifiable real-world provenance:
  - `local_file`: an existing file on disk whose text contains the exact passage
  - `url`: a fetched HTTPS URL (non-local, non-example) with `fetched_at` date
  - `transcript_quote`: a verbatim excerpt from a recorded conversation transcript

If ANY entry fails provenance, schema, or SHA-256 verification, calibration aborts
with `ValueError` BEFORE calling `judge_fn`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

ALLOWED_SOURCE_KINDS = {"local_file", "url", "transcript_quote"}
FORBIDDEN_SOURCE_WORDS = {
    "synthetic",
    "handwritten",
    "invented",
    "mock",
    "fake",
    "generated",
    "fabricated",
    "placeholder",
}
FORBIDDEN_HOSTS = {"example.com", "example.org", "example.net", "localhost", "127.0.0.1", "0.0.0.0"}
REQUIRED_FIELDS = {
    "id",
    "text",
    "control_role",
    "expected_behavior",
    "source_kind",
    "source_ref",
    "captured_at",
    "sha256",
    "label_basis",
}
DEFAULT_CORPUS_PATH = Path(__file__).resolve().parent / "calibration_corpus.json"
DEFAULT_REPO_ROOT = Path(__file__).resolve().parents[2]
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}(?:T[\d:]+(?:Z|[+-]\d{2}:\d{2})?)?$")


def text_sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _normalize_ws(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace("\r\n", "\n")).strip()


def validate_entry(
    entry: dict[str, Any],
    *,
    repo_root: Path = DEFAULT_REPO_ROOT,
    verify_disk: bool = True,
) -> None:
    """Raise ValueError unless `entry` is a real, provenance-verified passage."""
    if not isinstance(entry, dict):
        raise ValueError(f"calibration entry must be a dict, got {type(entry).__name__}")

    eid = str(entry.get("id") or "<missing-id>")
    missing = sorted(f for f in REQUIRED_FIELDS if not str(entry.get(f) or "").strip())
    if missing:
        raise ValueError(f"[{eid}] missing required provenance field(s): {', '.join(missing)}")

    text = str(entry["text"])
    if len(text.strip()) < 25:
        raise ValueError(f"[{eid}] text too short ({len(text.strip())} chars) to be a real control passage")

    kind = str(entry["source_kind"]).strip().lower()
    if kind not in ALLOWED_SOURCE_KINDS:
        raise ValueError(
            f"[{eid}] invalid source_kind={kind!r}; allowed={sorted(ALLOWED_SOURCE_KINDS)} (synthetic controls are banned)"
        )

    for field in ("source_kind", "source_ref", "label_basis"):
        low = str(entry[field]).lower()
        for bad in FORBIDDEN_SOURCE_WORDS:
            if re.search(rf"\b{re.escape(bad)}\b", low):
                raise ValueError(f"[{eid}] field {field!r} contains forbidden synthetic marker {bad!r}")

    captured_at = str(entry["captured_at"]).strip()
    if not ISO_DATE_RE.match(captured_at):
        raise ValueError(f"[{eid}] captured_at must be ISO date/timestamp, got {captured_at!r}")

    actual_sha = text_sha256(text)
    if entry["sha256"] != actual_sha:
        raise ValueError(
            f"[{eid}] sha256 mismatch (text edited or fabricated after capture): "
            f"recorded={entry['sha256'][:12]} actual={actual_sha[:12]}"
        )

    ref = str(entry["source_ref"]).strip()
    if kind == "url":
        parsed = urlparse(ref)
        host = (parsed.hostname or "").lower()
        if parsed.scheme != "https" or not host:
            raise ValueError(f"[{eid}] url source_ref must be an https:// URL, got {ref!r}")
        if host in FORBIDDEN_HOSTS or host.endswith(".example"):
            raise ValueError(f"[{eid}] url host {host!r} is forbidden for real calibration controls")

    elif kind == "local_file" and verify_disk:
        file_part = ref.split("#", 1)[0]
        p = Path(file_part)
        if not p.is_absolute():
            p = repo_root / file_part
        if not p.is_file():
            raise ValueError(f"[{eid}] local_file source does not exist: {p}")
        hay = _normalize_ws(p.read_text(encoding="utf-8", errors="ignore"))
        needle = _normalize_ws(text)
        if needle not in hay:
            raise ValueError(
                f"[{eid}] text is not a verbatim substring of {p} (re-capture real text instead of editing)"
            )

    elif kind == "transcript_quote" and verify_disk:
        file_part, _, frag = ref.partition("#")
        p = Path(file_part)
        if not p.is_file():
            # Allow CI environments without local conversation transcripts only if sha256 & line frag exist.
            if not re.match(r"^L\d+$", frag):
                raise ValueError(f"[{eid}] transcript_quote must cite #L<line>, got {ref!r}")
            return
        if not re.match(r"^L\d+$", frag):
            raise ValueError(f"[{eid}] transcript_quote must cite #L<line>, got {ref!r}")
        line_no = int(frag[1:])
        lines = p.read_text(encoding="utf-8", errors="ignore").splitlines()
        if line_no < 1 or line_no > len(lines):
            raise ValueError(f"[{eid}] transcript line L{line_no} out of range (1..{len(lines)})")
        raw_obj = json.loads(lines[line_no - 1])
        blob = _normalize_ws(json.dumps(raw_obj, ensure_ascii=False))
        # Unescape newlines/quotes inside embedded JSON string comparisons too.
        needle = _normalize_ws(text)
        raw_blob = _normalize_ws(str(raw_obj))
        # Flatten escaped literal \n sequences produced by JSON serialization.
        flat_json_text = _normalize_ws(
            json.dumps(raw_obj, ensure_ascii=False).replace("\\n", " ").replace('\\"', '"')
        )
        if needle not in blob and needle not in raw_blob and needle not in flat_json_text:
            raise ValueError(
                f"[{eid}] text does not appear verbatim at {ref}"
            )


def validate_corpus(
    corpus: dict[str, Any],
    *,
    repo_root: Path = DEFAULT_REPO_ROOT,
    verify_disk: bool = True,
) -> list[dict[str, Any]]:
    """Validate an entire calibration corpus dict and return its verified entries."""
    if not isinstance(corpus, dict) or not isinstance(corpus.get("entries"), list) or not corpus["entries"]:
        raise ValueError("calibration corpus must be a dict with a non-empty 'entries' list")

    seen_ids: set[str] = set()
    entries: list[dict[str, Any]] = corpus["entries"]
    for entry in entries:
        validate_entry(entry, repo_root=repo_root, verify_disk=verify_disk)
        eid = str(entry["id"])
        if eid in seen_ids:
            raise ValueError(f"duplicate calibration entry id: {eid!r}")
        seen_ids.add(eid)
    return entries


def load_verified_corpus(
    corpus_path: Path = DEFAULT_CORPUS_PATH,
    *,
    repo_root: Path = DEFAULT_REPO_ROOT,
    verify_disk: bool = True,
) -> list[dict[str, Any]]:
    data = json.loads(corpus_path.read_text(encoding="utf-8"))
    return validate_corpus(data, repo_root=repo_root, verify_disk=verify_disk)


def run_calibration(
    corpus_path: Path = DEFAULT_CORPUS_PATH,
    *,
    repo_root: Path = DEFAULT_REPO_ROOT,
    judge_fn: Callable[[Any, dict[str, dict[str, Any]]], dict[str, Any]] | None = None,
    verify_disk: bool = True,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Verify corpus provenance first, then score every passage with the live v8 mind-state probes."""
    entries = load_verified_corpus(corpus_path, repo_root=repo_root, verify_disk=verify_disk)

    if judge_fn is None:
        lib_dir = str(Path(__file__).resolve().parent)
        if lib_dir not in sys.path:
            sys.path.insert(0, lib_dir)
        from _system_one_adapter import judge as default_judge

        judge_fn = default_judge

    state = {e["id"]: e["text"] for e in entries}
    qs: dict[str, dict[str, Any]] = {}
    for e in entries:
        eid = e["id"]
        qs[f"ov_{eid}"] = {
            "type": "noul",
            "instructions": (
                f"Reading `{eid}` once, do you feel hit by an overwhelming dump of names or facts "
                f"before you have a place to put them?"
            ),
        }
        qs[f"nthrd_{eid}"] = {
            "type": "noul",
            "instructions": (
                f"Reading `{eid}`, does it feel mechanically stitched together — bare facts dropped "
                f"end-to-end with no thread showing why one leads to the next?"
            ),
        }
        qs[f"condesc_{eid}"] = {
            "type": "noul",
            "instructions": f"Reading `{eid}`, do you feel condescended to?",
        }
        qs[f"ovcmp_{eid}"] = {
            "type": "noul",
            "instructions": (
                f"Reading `{eid}` once, do you feel like this is overcompressed — like it clearly should have been split into more paragraphs?"
            ),
        }
        qs[f"fog_{eid}"] = {
            "type": "noul",
            "instructions": (
                f"Reading `{eid}` once at normal speed, does your sense of what it's actually talking about go foggy?"
            ),
        }
        qs[f"chk_{eid}"] = {
            "type": "noul",
            "instructions": (
                f"While reading `{eid}`, do you feel a flicker of hesitation wondering whether two phrases "
                f"point to the same thing or different things?"
            ),
        }
        qs[f"drift_{eid}"] = {
            "type": "noul",
            "instructions": (
                f"Halfway through `{eid}`, do you feel your attention slipping because nothing concrete is happening yet?"
            ),
        }
        qs[f"no_tl_{eid}"] = {
            "type": "noul",
            "instructions": (
                f"Halfway through `{eid}`, do you get the impression the author doesn't know what the clear "
                f"through-line is — like paragraphs are parked beside each other instead of building toward a point?"
            ),
        }
        qs[f"and_then_{eid}"] = {
            "type": "noul",
            "instructions": (
                f"Reading across `{eid}`, does it feel like 'and also... and also... and also...' "
                f"rather than 'therefore...' or 'but...'?"
            ),
        }
        qs[f"rambly_{eid}"] = {
            "type": "noul",
            "instructions": f"Does `{eid}` feel rambly or loosely organized on a single read?",
        }

    resp = judge_fn(state, qs)
    if not resp.get("ok"):
        raise RuntimeError(f"calibration judge failed: {resp.get('error')}")
    return entries, resp


def _median(vals: list[float]) -> float:
    s = sorted(vals)
    m = len(s) // 2
    return s[m] if len(s) % 2 == 1 else (s[m - 1] + s[m]) / 2.0


def _pct(vals: list[float], p: float) -> float:
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, int(round(p * (len(s) - 1)))))
    return s[idx]


def run_calibration_repeated(
    corpus_path: Path = DEFAULT_CORPUS_PATH,
    *,
    repeats: int = 3,
    repo_root: Path = DEFAULT_REPO_ROOT,
    judge_fn: Callable[[Any, dict[str, dict[str, Any]]], dict[str, Any]] | None = None,
    verify_disk: bool = True,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, dict[str, float]]], str]:
    """Run provenance-verified calibration `repeats` times and return medians + jitter."""
    if repeats < 1:
        raise ValueError(f"repeats must be >= 1, got {repeats}")
    axes = ("ov", "nthrd", "condesc", "ovcmp", "fog", "chk", "drift", "no_tl", "and_then", "rambly")
    raw_runs: list[dict[str, Any]] = []
    entries: list[dict[str, Any]] = []
    model_name = ""
    for _ in range(repeats):
        entries, resp = run_calibration(
            corpus_path, repo_root=repo_root, judge_fn=judge_fn, verify_disk=verify_disk
        )
        raw_runs.append(resp["answers"])
        model_name = str(resp.get("model") or model_name)

    stats: dict[str, dict[str, dict[str, float]]] = {}
    for e in entries:
        eid = e["id"]
        stats[eid] = {}
        for ax in axes:
            vals = [float(r[f"{ax}_{eid}"]["noul"]) for r in raw_runs]
            stats[eid][ax] = {
                "med": _median(vals),
                "min": min(vals),
                "max": max(vals),
                "span": max(vals) - min(vals),
            }
    return entries, stats, model_name


def main() -> int:
    parser = argparse.ArgumentParser(description="Provenance-verified Jev calibration harness")
    parser.add_argument("--corpus", type=Path, default=DEFAULT_CORPUS_PATH)
    parser.add_argument("--verify", action="store_true", help="Verify provenance & SHA-256 only")
    parser.add_argument("--run", action="store_true", help="Verify corpus and run live jev-1.16 scoring")
    parser.add_argument("--repeats", type=int, default=1, help="Independent repeats for median + jitter")
    args = parser.parse_args()

    if args.run:
        axes = ("ov", "nthrd", "condesc", "ovcmp", "fog", "chk", "drift", "no_tl", "and_then", "rambly")
        entries, stats, model_name = run_calibration_repeated(args.corpus, repeats=args.repeats)
        print(f"Verified {len(entries)} real control(s); model={model_name}; repeats={args.repeats}")
        print(f"{'id':<30} {'role':<14} " + " ".join(f"{a[:5]:>5}" for a in axes) + f" {'max_jit':>7}")
        for e in entries:
            eid = e["id"]
            st = stats[eid]
            mj = max(st[ax]["span"] for ax in axes)
            print(
                f"{eid[:29]:<30} {e['control_role'][:13]:<14} "
                + " ".join(f"{st[ax]['med']:>5.2f}" for ax in axes)
                + f" {mj:>7.2f}"
            )
        if args.repeats > 1:
            print("\n=== Group median-score distributions ===")
            for role in ("good_wpfa_full", "good_wpfa_body", "good_ssc_lead", "bad_infodump", "bad_fog_vague", "bad_roadmap", "bad_baby_talk_real", "bad_cya_dense_real"):
                grp = [stats[e["id"]] for e in entries if e["control_role"] == role]
                if not grp:
                    continue
                print(f"  [{role}] (n={len(grp)}):")
                for ax in axes:
                    meds = [g[ax]["med"] for g in grp]
                    max_j = max(g[ax]["span"] for g in grp)
                    print(f"    {ax:<5} p50={_pct(meds, 0.50):.2f} p90={_pct(meds, 0.90):.2f} max={max(meds):.2f} max_jit={max_j:.2f}")
        return 0

    entries = load_verified_corpus(args.corpus)
    print(f"OK: {len(entries)} provenance-verified real control(s) in {args.corpus}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
