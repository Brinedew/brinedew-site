#!/usr/bin/env python3
"""
Reading-level progression, tone, and pronoun clarity linter using System One judgments.

Architecture ("Models make judgments. Code makes decisions."):
  1. Code extracts clean lead prose, each top-level `##` section (excluding
     `See also` / `References`), and exact word counts.
  2. System One makes independent atomic judgments per passage (batched across
     files, with lead and section states isolated to prevent cross-anchoring):
       - `lead_level`: 7-level granular reading scale (0..6, Middle school -> Early postdoc)
       - `lead_unexplained_jargon`: binary probability that the lead drops
         undefined specialist jargon
       - `lead_condescending`: binary probability that the lead talks down to the
         reader with baby-talk or overly cute metaphors
       - `lead_ambiguous_pronoun`: binary probability that the lead overuses
         ambiguous pronouns such as "it" or "this"
       - `section_levels`: per-`##`-section reading level on the same 0..6 scale
         (or `body_level` for List/FL or single-section articles)
  3. A pure decision-table function enforces B-1336 policy in code:
       - Smooth ~1 broad level span from lead to peak section (never forcing a
         jarring 2-level cliff right after the lead)
       - Monotonic non-decreasing complexity across `##` sections (flagging
         simpler sections placed after denser ones with a reorder-earlier fix,
         never an inflate-prose fix)
       - Respectful encyclopedic lead tone (no condescending analogies) and clear
         pronoun antecedents
  4. Judgments are cached on disk by content hash so unchanged pages incur zero
     API calls or latency.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

SCHEMA_VERSION = "v2-monotonic-sections"
BATCH_SIZE = 8
MIN_LEAD_WORDS = 35
MIN_BODY_WORDS = 120
MIN_SECTION_WORDS = 40
MAX_SECTION_SAMPLE_WORDS = 350
SKIP_CLASSES = {"NA", "STUB"}
SKIP_FILES = {"Wiki Assessment.md", "index.md", "Glossary.md"}

# Named decision thresholds (code owns all policy & arithmetic).
# Scale is 0..6 (7 granular sub-levels, where ~1.5-2.0 sub-levels ~= 1 broad tier):
#   0 = Middle school, 1 = Late high school, 2 = Early undergrad,
#   3 = Mid undergrad, 4 = Late undergrad, 5 = Early PhD, 6 = Early postdoc.
MIN_SPAN = 0.50              # Lead should sit slightly below the peak section on technical pages
LIST_MIN_SPAN = 0.40         # List/FL articles: lead vs table-cell body
MAX_LEAD_CLIFF = 2.00        # Flag jarring jumps (> ~1 broad tier) straight from lead to section 1
MONOTONIC_DROP_TOL = 0.75    # Flag later section dropping >0.75 below an earlier section's peak
LEAD_FLOOR = 1.00            # Late high school floor: never push encyclopedic leads into baby talk
BODY_FLOOR = 2.00            # Already accessible articles (<= early undergrad) need no extra span
LEAD_OVER_BODY_TOL = 0.15
JARGON_THRESHOLD = 0.70
JARGON_LEAD_MIN = 2.00
CONDESCENDING_THRESHOLD = 0.70
AMBIGUOUS_PRONOUN_THRESHOLD = 0.70

READING_LEVELS = [
    "Middle school (grades 6-8): plain everyday English, short simple sentences, no specialist vocabulary",
    "Late high school (grades 11-12): clear educated general prose introducing basic biology or math concepts plainly",
    "Early undergraduate: assumes introductory college biology, chemistry, or calculus and standard first-year terms",
    "Mid undergraduate: assumes core major coursework, molecular pathways, or quantitative modeling",
    "Late undergraduate: senior seminar or advanced textbook prose with specialized domain concepts",
    "Early PhD / graduate student: assumes research-level familiarity with primary methods, equations, or mechanisms",
    "Early postdoc / research specialist: dense primary-literature subfield shorthand, niche assays, or formal proofs",
]

LEVEL_LABELS = (
    "Middle school",
    "Late high school",
    "Early undergrad",
    "Mid undergrad",
    "Late undergrad",
    "Early PhD",
    "Early postdoc",
)

CACHE_PATH = (
    Path(os.environ.get("LOCALAPPDATA") or Path.home())
    / "lint-wiki-reading-level-cache.json"
)


def describe_level(score: float) -> str:
    idx = max(0, min(len(LEVEL_LABELS) - 1, int(round(score))))
    return LEVEL_LABELS[idx]


def _clean_prose_line(line: str) -> str:
    clean = re.sub(r"\[\^[^\]]+\]", "", line)
    clean = re.sub(r"\[\[(?:[^\]|]+\|)?([^\]]+)\]\]", r"\1", clean)
    clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", clean)
    clean = re.sub(r"\[\s*\d+(?:\s*[-–,]\s*\d+)*\s*\]", "", clean)
    clean = re.sub(r"https?://\S+", "", clean)
    clean = re.sub(r"[*_`]", "", clean)
    clean = re.sub(r"^\s*(?:[-*]|\d+\.)\s+", "", clean).strip()
    return clean


def extract_lead_and_body(path: Path) -> dict[str, Any]:
    """Deterministically extract clean lead, body summary, and per-H2 sections."""
    raw = path.read_text(encoding="utf-8", errors="ignore")
    fm_match = re.match(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?", raw)
    fm = fm_match.group(1) if fm_match else ""
    cls_match = re.search(r"(?m)^class:\s*([A-Za-z]+)", fm)
    article_class = cls_match.group(1).upper() if cls_match else ""

    lines = raw.splitlines()
    in_frontmatter = False
    in_code = False
    seen_h2 = False
    lead_lines: list[str] = []
    body_lines: list[str] = []
    lead_line = 1

    raw_sections: list[dict[str, Any]] = []
    current_sec: dict[str, Any] | None = None

    for idx, line in enumerate(lines, 1):
        if idx == 1 and line.strip() == "---":
            in_frontmatter = True
            continue
        if in_frontmatter:
            if line.strip() == "---":
                in_frontmatter = False
            continue
        if re.match(r"^##\s+(?:See also|References|Notes|External links)\b", line, re.I):
            break
        h2_match = re.match(r"^##\s+(.+?)\s*$", line)
        if h2_match:
            seen_h2 = True
            current_sec = {
                "heading": re.sub(r"[*_`]", "", h2_match.group(1)).strip(),
                "line": idx,
                "lines": [],
            }
            raw_sections.append(current_sec)
            continue

        # List/FL articles carry their body inside table cells.
        if article_class in ("LIST", "FL") and line.lstrip().startswith("|"):
            if re.match(r"^\s*\|[\s:|-]+\|\s*$", line):
                continue
            for cell in line.strip().strip("|").split("|"):
                clean_cell = re.sub(r"<sup>.*?</sup>", "", cell, flags=re.I)
                clean_cell = re.sub(r"\[\^[^\]]+\]", "", clean_cell)
                clean_cell = re.sub(r"\[\[(?:[^\]|]+\|)?([^\]]+)\]\]", r"\1", clean_cell)
                clean_cell = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", clean_cell)
                clean_cell = re.sub(r"<[^>]+>", "", clean_cell)
                clean_cell = re.sub(r"https?://\S+", "", clean_cell)
                clean_cell = re.sub(r"[*_`]", "", clean_cell).strip()
                if len(clean_cell.split()) >= 6:
                    body_lines.append(clean_cell)
            continue

        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if (
            in_code
            or re.match(r"^\s*[>|#]", line)
            or re.match(r"^\[\^", line)
            or re.match(r"^\s*!\[\[", line)
            or re.match(r"^\s*---+\s*$", line)
        ):
            continue
        if re.match(
            r"^\*(?:For |Part of |Main article:|Further information:)",
            line.strip(),
            re.I,
        ):
            continue

        clean = _clean_prose_line(line)
        if len(clean.split()) >= 6:
            if not seen_h2:
                if not lead_lines:
                    lead_line = idx
                lead_lines.append(clean)
            else:
                body_lines.append(clean)
                if current_sec is not None:
                    current_sec["lines"].append(clean)

    lead_text = " ".join(lead_lines)
    all_body_words = " ".join(body_lines).split()
    if len(all_body_words) <= 600:
        body_text = " ".join(all_body_words)
    else:
        mid = len(all_body_words) // 2
        body_text = (
            " ".join(all_body_words[:300])
            + " ... "
            + " ".join(all_body_words[mid - 150 : mid + 150])
        )

    sections: list[dict[str, Any]] = []
    if article_class not in ("LIST", "FL"):
        for sec in raw_sections:
            words = " ".join(sec["lines"]).split()
            if len(words) < MIN_SECTION_WORDS:
                continue
            sample = " ".join(words[:MAX_SECTION_SAMPLE_WORDS])
            sections.append(
                {
                    "heading": sec["heading"],
                    "line": sec["line"],
                    "text": sample,
                    "words": len(words),
                }
            )

    return {
        "file_name": path.name,
        "article_class": article_class,
        "lead_line": lead_line,
        "lead_text": lead_text,
        "body_text": body_text,
        "lead_words": len(lead_text.split()),
        "body_words": len(all_body_words),
        "sections": sections,
    }


def content_cache_key(
    lead_text: str,
    body_text: str,
    sections: list[dict[str, Any]] | None = None,
) -> str:
    sec_blob = "\0".join(
        f"{s.get('heading', '')}:{s.get('text', '')}" for s in (sections or [])
    )
    payload = f"{SCHEMA_VERSION}\0{lead_text}\0{body_text}\0{sec_blob}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


@dataclass(frozen=True)
class DecisionResult:
    exit: str  # "skip" | "pass" | "fail"
    rule_fired: str
    finding: dict[str, Any] | None
    trace: dict[str, Any]
    findings: tuple[dict[str, Any], ...] = ()


def decide_reading_level(
    facts: dict[str, Any],
    judgments: dict[str, Any] | None,
    *,
    rel_path: str = "",
) -> DecisionResult:
    """
    Pure decision table mapping extracted facts + calibrated judgments to lint outcomes.

    No I/O, no model calls, deterministic and fully traced.
    """
    file_name = str(facts.get("file_name") or "")
    article_class = str(facts.get("article_class") or "").upper()
    lead_words = int(facts.get("lead_words") or 0)
    body_words = int(facts.get("body_words") or 0)
    lead_line = int(facts.get("lead_line") or 1)
    sections: list[dict[str, Any]] = list(facts.get("sections") or [])

    if file_name in SKIP_FILES or article_class in SKIP_CLASSES:
        return DecisionResult(
            exit="skip",
            rule_fired="skip_non_prose_class",
            finding=None,
            trace={"rule_fired": "skip_non_prose_class", "article_class": article_class},
        )

    if lead_words < MIN_LEAD_WORDS or body_words < MIN_BODY_WORDS:
        return DecisionResult(
            exit="skip",
            rule_fired="skip_too_short",
            finding=None,
            trace={
                "rule_fired": "skip_too_short",
                "lead_words": lead_words,
                "body_words": body_words,
            },
        )

    if not judgments:
        return DecisionResult(
            exit="skip",
            rule_fired="skip_no_judgments",
            finding=None,
            trace={"rule_fired": "skip_no_judgments"},
        )

    lead_level = float(judgments["lead_level"])
    lead_jargon_p = float(judgments.get("lead_unexplained_jargon", 0.0))
    lead_condescending_p = float(judgments.get("lead_condescending", 0.0))
    lead_pronoun_p = float(judgments.get("lead_ambiguous_pronoun", 0.0))

    sec_scores_raw = judgments.get("section_levels")
    has_sections = (
        isinstance(sec_scores_raw, list)
        and len(sec_scores_raw) >= 1
        and len(sec_scores_raw) == len(sections)
    )
    sec_scores = [float(x) for x in sec_scores_raw] if has_sections else []

    if has_sections:
        body_level = max(sec_scores)
        first_section_level = sec_scores[0]
    else:
        body_level = float(judgments["body_level"])
        first_section_level = body_level

    span = round(body_level - lead_level, 2)
    first_jump = round(first_section_level - lead_level, 2)
    is_list_mode = article_class in ("LIST", "FL")
    min_span = LIST_MIN_SPAN if is_list_mode else MIN_SPAN
    target_lead_max = round(max(LEAD_FLOOR, body_level - min_span), 2)

    # Detect monotonic regressions across H2 sections (e.g., an easy History section
    # parked after a dense derivation).
    monotonic_drops: list[dict[str, Any]] = []
    if len(sec_scores) >= 2:
        peak_so_far = sec_scores[0]
        peak_heading = str(sections[0].get("heading") or "Section 1")
        for idx in range(1, len(sec_scores)):
            score = sec_scores[idx]
            heading = str(sections[idx].get("heading") or f"Section {idx + 1}")
            if score < peak_so_far - MONOTONIC_DROP_TOL:
                monotonic_drops.append(
                    {
                        "index": idx,
                        "heading": heading,
                        "line": int(sections[idx].get("line") or lead_line),
                        "score": round(score, 2),
                        "prev_peak_heading": peak_heading,
                        "prev_peak_score": round(peak_so_far, 2),
                        "drop": round(peak_so_far - score, 2),
                    }
                )
            if score > peak_so_far:
                peak_so_far = score
                peak_heading = heading

    trace = {
        "judgments": [
            {
                "id": "lead_level",
                "value": round(lead_level, 2),
                "threshold": target_lead_max,
                "passed": lead_level <= target_lead_max,
            },
            {
                "id": "body_peak_level",
                "value": round(body_level, 2),
                "threshold": BODY_FLOOR,
                "passed": body_level >= BODY_FLOOR,
            },
            {
                "id": "lead_unexplained_jargon",
                "value": round(lead_jargon_p, 2),
                "threshold": JARGON_THRESHOLD,
                "passed": lead_jargon_p < JARGON_THRESHOLD,
            },
            {
                "id": "lead_condescending",
                "value": round(lead_condescending_p, 2),
                "threshold": CONDESCENDING_THRESHOLD,
                "passed": lead_condescending_p < CONDESCENDING_THRESHOLD,
            },
            {
                "id": "lead_ambiguous_pronoun",
                "value": round(lead_pronoun_p, 2),
                "threshold": AMBIGUOUS_PRONOUN_THRESHOLD,
                "passed": lead_pronoun_p < AMBIGUOUS_PRONOUN_THRESHOLD,
            },
        ],
        "computed": {
            "gap": span,
            "first_jump": first_jump,
            "target_lead_max": target_lead_max,
            "section_levels": [round(s, 2) for s in sec_scores],
            "monotonic_drops": monotonic_drops,
        },
        "rule_fired": "",
    }

    findings: list[dict[str, Any]] = []
    fired_rules: list[str] = []

    if lead_condescending_p >= CONDESCENDING_THRESHOLD:
        fired_rules.append("fail_lead_condescending")
        findings.append(
            {
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-condescending-tone",
                "message": (
                    f"Lead reads as condescending or overly analogical "
                    f"(condescending P={lead_condescending_p:.2f} >= {CONDESCENDING_THRESHOLD:.2f}, "
                    f"lead={lead_level:.2f} [{describe_level(lead_level)}]; rule=fail_lead_condescending). "
                    f"Replace baby-talk or cute metaphors with direct, respectful encyclopedic prose."
                ),
            }
        )

    if lead_pronoun_p >= AMBIGUOUS_PRONOUN_THRESHOLD:
        fired_rules.append("fail_lead_ambiguous_pronoun")
        findings.append(
            {
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-ambiguous-pronoun",
                "message": (
                    f"Lead has ambiguous or overused pronouns (e.g. unclear 'it'/'this' antecedents; "
                    f"ambiguous-pronoun P={lead_pronoun_p:.2f} >= {AMBIGUOUS_PRONOUN_THRESHOLD:.2f}; "
                    f"rule=fail_lead_ambiguous_pronoun). Name the concrete subject explicitly."
                ),
            }
        )

    if lead_jargon_p >= JARGON_THRESHOLD and lead_level >= JARGON_LEAD_MIN:
        fired_rules.append("fail_lead_jargon_wall")
        findings.append(
            {
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-jargon-wall",
                "message": (
                    f"Lead drops unexplained technical jargon "
                    f"(unexplained-jargon P={lead_jargon_p:.2f} >= {JARGON_THRESHOLD:.2f}, "
                    f"lead={lead_level:.2f} [{describe_level(lead_level)}]; rule=fail_lead_jargon_wall). "
                    f"Define specialist terms cleanly in the lead."
                ),
            }
        )

    if lead_level > body_level + LEAD_OVER_BODY_TOL:
        fired_rules.append("fail_lead_above_body")
        findings.append(
            {
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-reading-level-gap",
                "message": (
                    f"Lead is harder to read than the body "
                    f"(lead={lead_level:.2f} [{describe_level(lead_level)}] vs "
                    f"peak={body_level:.2f} [{describe_level(body_level)}], span={span:+.2f}; "
                    f"rule=fail_lead_above_body). Start slightly simpler in the lead and build complexity through the sections."
                ),
            }
        )
    elif not is_list_mode and first_jump > MAX_LEAD_CLIFF:
        fired_rules.append("fail_lead_complexity_cliff")
        first_heading = str(sections[0].get("heading") or "the first section") if sections else "the body"
        findings.append(
            {
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-complexity-cliff",
                "message": (
                    f"Jarring complexity jump from lead ({lead_level:.2f} [{describe_level(lead_level)}]) "
                    f"to '{first_heading}' ({first_section_level:.2f} [{describe_level(first_section_level)}], "
                    f"jump=+{first_jump:.2f} > {MAX_LEAD_CLIFF:.2f}; rule=fail_lead_complexity_cliff). "
                    f"Keep the whole article within a smooth ~1-level ramp or move an introductory section earlier."
                ),
            }
        )
    elif body_level >= BODY_FLOOR and lead_level > target_lead_max:
        fired_rules.append("fail_reading_level_gap")
        findings.append(
            {
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-reading-level-gap",
                "message": (
                    f"Lead starts at the same reading level as the densest section "
                    f"(lead={lead_level:.2f} [{describe_level(lead_level)}] vs "
                    f"peak={body_level:.2f} [{describe_level(body_level)}], span={span:+.2f}, "
                    f"cap <= {target_lead_max:.2f}; rule=fail_reading_level_gap). "
                    f"Introduce the subject slightly more accessibly in the lead and ramp smoothly across sections."
                ),
            }
        )

    for drop in monotonic_drops:
        fired_rules.append("fail_section_order_drop")
        findings.append(
            {
                "file": rel_path,
                "line": drop["line"],
                "rule": "section-complexity-order",
                "message": (
                    f"Section '{drop['heading']}' ({drop['score']:.2f} [{describe_level(drop['score'])}]) "
                    f"drops {drop['drop']:.2f} levels below earlier section '{drop['prev_peak_heading']}' "
                    f"({drop['prev_peak_score']:.2f} [{describe_level(drop['prev_peak_score'])}]; "
                    f"rule=fail_section_order_drop). Reorder '{drop['heading']}' earlier so complexity "
                    f"rises monotonically toward the final section—do NOT artificially inflate its prose."
                ),
            }
        )

    if findings:
        primary_rule = fired_rules[0]
        trace["rule_fired"] = primary_rule
        return DecisionResult(
            exit="fail",
            rule_fired=primary_rule,
            finding=findings[0],
            trace=trace,
            findings=tuple(findings),
        )

    if body_level < BODY_FLOOR and lead_level <= body_level + LEAD_OVER_BODY_TOL:
        trace["rule_fired"] = "pass_accessible_body"
        return DecisionResult(
            exit="pass",
            rule_fired="pass_accessible_body",
            finding=None,
            trace=trace,
        )

    trace["rule_fired"] = "pass"
    return DecisionResult(exit="pass", rule_fired="pass", finding=None, trace=trace)


def _load_cache(cache_path: Path) -> dict[str, dict[str, Any]]:
    if not cache_path.is_file():
        return {}
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_cache(cache_path: Path, cache: dict[str, dict[str, Any]]) -> None:
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(json.dumps(cache, indent=1), encoding="utf-8")
    except Exception:
        pass


def evaluate_files(
    paths: list[Path],
    *,
    repo_root: Path,
    judge_fn: Callable[[Any, dict[str, dict[str, Any]]], dict[str, Any]] | None = None,
    cache_path: Path = CACHE_PATH,
) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]], list[str]]:
    """
    Evaluate reading-level progression, tone, and pronoun clarity across `paths`.

    Returns (metrics_by_rel_path, findings, warnings).
    """
    if judge_fn is None:
        from _system_one_adapter import judge as default_judge

        judge_fn = default_judge

    cache = _load_cache(cache_path)
    cache_dirty = False
    warnings: list[str] = []
    metrics_by_rel: dict[str, dict[str, Any]] = {}
    findings: list[dict[str, Any]] = []

    prepared: list[tuple[str, dict[str, Any], str]] = []
    uncached: list[tuple[str, dict[str, Any], str]] = []

    for path in paths:
        rel = str(path.relative_to(repo_root)).replace("\\", "/")
        facts = extract_lead_and_body(path)
        if facts["file_name"] in SKIP_FILES or facts["article_class"] in SKIP_CLASSES:
            continue
        if facts["lead_words"] < MIN_LEAD_WORDS or facts["body_words"] < MIN_BODY_WORDS:
            continue
        key = content_cache_key(facts["lead_text"], facts["body_text"], facts["sections"])
        prepared.append((rel, facts, key))
        if key not in cache:
            uncached.append((rel, facts, key))

    for start in range(0, len(uncached), BATCH_SIZE):
        chunk = uncached[start : start + BATCH_SIZE]
        lead_state = {f"p{i}": facts["lead_text"] for i, (_, facts, _) in enumerate(chunk)}
        lead_qs: dict[str, dict[str, Any]] = {}
        for i in range(len(chunk)):
            lead_qs[f"lead_level_{i}"] = {
                "type": "score",
                "instructions": (
                    f"What education reading level is required to comfortably understand "
                    f"passage `p{i}` without looking up undefined terms?"
                ),
                "criteria": READING_LEVELS,
            }
            lead_qs[f"lead_jargon_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Does passage `p{i}` use specialized technical jargon or acronyms "
                    f"without explaining them in plain English?"
                ),
            }
            lead_qs[f"lead_condescending_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Does passage `p{i}` talk down to the reader with condescending baby-talk, "
                    f"patronizing simplification, or overly cute metaphors instead of direct, respectful prose?"
                ),
            }
            lead_qs[f"lead_pronoun_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Does passage `p{i}` overuse pronouns such as 'it', 'this', or 'they' "
                    f"so that it is ambiguous which noun or subject a pronoun refers to?"
                ),
            }

        # Build isolated body/section state for this batch.
        body_state: dict[str, str] = {}
        body_qs: dict[str, dict[str, Any]] = {}
        sec_slots: list[list[str]] = []
        for i, (_, facts, _) in enumerate(chunk):
            secs = facts["sections"]
            if secs:
                keys_for_file: list[str] = []
                for j, sec in enumerate(secs):
                    slot = f"s{i}_{j}"
                    body_state[slot] = sec["text"]
                    body_qs[f"sec_level_{i}_{j}"] = {
                        "type": "score",
                        "instructions": (
                            f"What education reading level is required to comfortably understand "
                            f"passage `{slot}`?"
                        ),
                        "criteria": READING_LEVELS,
                    }
                    keys_for_file.append(f"sec_level_{i}_{j}")
                sec_slots.append(keys_for_file)
            else:
                slot = f"b{i}"
                body_state[slot] = facts["body_text"]
                body_qs[f"body_level_{i}"] = {
                    "type": "score",
                    "instructions": (
                        f"What education reading level is required to comfortably understand "
                        f"passage `{slot}`?"
                    ),
                    "criteria": READING_LEVELS,
                }
                sec_slots.append([])

        rl = judge_fn(lead_state, lead_qs)
        rb = judge_fn(body_state, body_qs)
        if not rl.get("ok") or not rb.get("ok"):
            err = rl.get("error") or rb.get("error") or "unknown_error"
            warnings.append(f"reading-level judge unavailable ({err}); skipped {len(chunk)} file(s)")
            continue

        ans_l = rl["answers"]
        ans_b = rb["answers"]
        for i, (_, _, key) in enumerate(chunk):
            try:
                sec_keys = sec_slots[i]
                if sec_keys:
                    sec_levels = [round(float(ans_b[k]["score"]), 3) for k in sec_keys]
                    body_level = max(sec_levels)
                else:
                    sec_levels = []
                    body_level = round(float(ans_b[f"body_level_{i}"]["score"]), 3)
                cache[key] = {
                    "lead_level": round(float(ans_l[f"lead_level_{i}"]["score"]), 3),
                    "body_level": body_level,
                    "section_levels": sec_levels,
                    "lead_unexplained_jargon": round(float(ans_l[f"lead_jargon_{i}"]["noul"]), 3),
                    "lead_condescending": round(float(ans_l[f"lead_condescending_{i}"]["noul"]), 3),
                    "lead_ambiguous_pronoun": round(float(ans_l[f"lead_pronoun_{i}"]["noul"]), 3),
                }
                cache_dirty = True
            except (KeyError, TypeError, ValueError) as exc:
                warnings.append(f"reading-level parse error: {exc}")

    if cache_dirty:
        _save_cache(cache_path, cache)

    for rel, facts, key in prepared:
        judgments = cache.get(key)
        decision = decide_reading_level(facts, judgments, rel_path=rel)
        if judgments:
            metrics_by_rel[rel] = {
                "lead_reading_level": round(judgments["lead_level"], 2),
                "body_reading_level": round(judgments["body_level"], 2),
                "section_reading_levels": [
                    round(float(s), 2) for s in (judgments.get("section_levels") or [])
                ],
                "reading_level_gap": decision.trace["computed"]["gap"],
                "lead_unexplained_jargon": round(judgments["lead_unexplained_jargon"], 2),
                "lead_condescending": round(float(judgments.get("lead_condescending", 0.0)), 2),
                "lead_ambiguous_pronoun": round(float(judgments.get("lead_ambiguous_pronoun", 0.0)), 2),
                "reading_level_rule": decision.rule_fired,
            }
        findings.extend(decision.findings)

    return metrics_by_rel, findings, warnings
