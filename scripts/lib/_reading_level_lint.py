#!/usr/bin/env python3
"""
Lead-vs-body reading-level differential linter using System One judgments.

Architecture ("Models make judgments. Code makes decisions."):
  1. Code extracts clean lead & representative body passages and exact word counts.
  2. System One makes three independent atomic judgments per article (batched across
     files, with lead-only and body-only states separated to prevent cross-anchoring):
       - `lead_level`: 6-level education reading level score (0..5)
       - `body_level`: 6-level education reading level score (0..5)
       - `lead_unexplained_jargon`: binary probability that the lead drops
         specialized jargon without plain-language explanation
  3. A pure decision-table function computes the gap, applies named thresholds,
     records a full audit trace, and emits actionable findings.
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

SCHEMA_VERSION = "v1-6level-isolated"
BATCH_SIZE = 8
MIN_LEAD_WORDS = 35
MIN_BODY_WORDS = 120
SKIP_CLASSES = {"NA", "STUB"}
SKIP_FILES = {"Wiki Assessment.md", "index.md", "Glossary.md"}

# Named decision thresholds (code owns all policy & arithmetic)
TARGET_GAP = 2.0        # Editorial target: lead ~2 reading levels below body
MIN_GAP = 1.55          # Hard lint gate (0.45-level smoothing deadband around 2.0)
# List mode: the body is dense table cells and the lead is a short scope
# paragraph for readers already navigating the topic, so the prose-article
# 1.55-level hard gate fails nearly every List page. Lists instead require
# the lead to sit at least 0.75 levels below the cell body; the unexplained-
# jargon wall is unchanged and still does the discriminating work.
LIST_MIN_GAP = 0.75
LEAD_FLOOR = 2.25       # High-school floor: never force encyclopedic leads into baby talk
BODY_FLOOR = 2.30       # Bodies already at high-school level don't need a 2-level drop
LEAD_OVER_BODY_TOL = 0.15
JARGON_THRESHOLD = 0.70
JARGON_LEAD_MIN = 2.30

READING_LEVELS = [
    "Elementary school (grades 3-5): simple everyday words and very short sentences",
    "Middle school (grades 6-8): plain everyday English, simple sentences, no specialist terms",
    "High school (grades 9-12): educated general reader, basic biology or math ideas explained in plain words",
    "Undergraduate college: assumes introductory biology, chemistry, or calculus and standard textbook terms",
    "Postgraduate seminar: assumes advanced subfield mastery, specialized mechanisms, or technical derivations",
    "Research specialist: dense primary-literature jargon, subfield shorthand, or formal proofs",
]

LEVEL_LABELS = (
    "Elementary",
    "Middle school",
    "High school",
    "Undergraduate",
    "Postgraduate",
    "Research specialist",
)

CACHE_PATH = (
    Path(os.environ.get("LOCALAPPDATA") or Path.home())
    / "lint-wiki-reading-level-cache.json"
)


def describe_level(score: float) -> str:
    idx = max(0, min(len(LEVEL_LABELS) - 1, int(round(score))))
    return LEVEL_LABELS[idx]


def extract_lead_and_body(path: Path) -> dict[str, Any]:
    """Deterministically extract clean reader-facing lead and representative body text."""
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

    for idx, line in enumerate(lines, 1):
        if idx == 1 and line.strip() == "---":
            in_frontmatter = True
            continue
        if in_frontmatter:
            if line.strip() == "---":
                in_frontmatter = False
            continue
        if re.match(r"^##\s+(?:See also|References)\b", line, re.I):
            break
        if re.match(r"^##\s+", line):
            seen_h2 = True
            continue
        # List/FL articles carry their body inside table cells. Feed cell
        # prose into the body passage (never the lead) so the reading-level
        # comparison measures what readers actually have to decode. Prose
        # classes keep the previous tables-excluded sampling unchanged.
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

        clean = re.sub(r"\[\^[^\]]+\]", "", line)
        clean = re.sub(r"\[\[(?:[^\]|]+\|)?([^\]]+)\]\]", r"\1", clean)
        clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", clean)
        clean = re.sub(r"\[\s*\d+(?:\s*[-–,]\s*\d+)*\s*\]", "", clean)
        clean = re.sub(r"https?://\S+", "", clean)
        clean = re.sub(r"[*_`]", "", clean)
        clean = re.sub(r"^\s*(?:[-*]|\d+\.)\s+", "", clean).strip()
        if len(clean.split()) >= 6:
            if not seen_h2:
                if not lead_lines:
                    lead_line = idx
                lead_lines.append(clean)
            else:
                body_lines.append(clean)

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

    return {
        "file_name": path.name,
        "article_class": article_class,
        "lead_line": lead_line,
        "lead_text": lead_text,
        "body_text": body_text,
        "lead_words": len(lead_text.split()),
        "body_words": len(all_body_words),
    }


def content_cache_key(lead_text: str, body_text: str) -> str:
    payload = f"{SCHEMA_VERSION}\0{lead_text}\0{body_text}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


@dataclass(frozen=True)
class DecisionResult:
    exit: str  # "skip" | "pass" | "fail"
    rule_fired: str
    finding: dict[str, Any] | None
    trace: dict[str, Any]


def decide_reading_level(
    facts: dict[str, Any],
    judgments: dict[str, float] | None,
    *,
    rel_path: str = "",
) -> DecisionResult:
    """
    Pure decision table mapping extracted facts + calibrated judgments to a lint outcome.

    No I/O, no model calls, deterministic and fully traced.
    """
    file_name = str(facts.get("file_name") or "")
    article_class = str(facts.get("article_class") or "").upper()
    lead_words = int(facts.get("lead_words") or 0)
    body_words = int(facts.get("body_words") or 0)
    lead_line = int(facts.get("lead_line") or 1)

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
    body_level = float(judgments["body_level"])
    lead_jargon_p = float(judgments["lead_unexplained_jargon"])
    gap = round(body_level - lead_level, 2)
    is_list_mode = article_class in ("LIST", "FL")
    min_gap = LIST_MIN_GAP if is_list_mode else MIN_GAP
    target_gap = LIST_MIN_GAP if is_list_mode else TARGET_GAP
    target_lead_max = round(max(LEAD_FLOOR, body_level - min_gap), 2)
    ideal_lead = round(max(1.2, body_level - target_gap), 1)

    trace = {
        "judgments": [
            {
                "id": "lead_level",
                "value": round(lead_level, 2),
                "threshold": target_lead_max,
                "passed": lead_level <= target_lead_max,
            },
            {
                "id": "body_level",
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
        ],
        "computed": {
            "gap": gap,
            "target_lead_max": target_lead_max,
            "ideal_lead": ideal_lead,
        },
        "rule_fired": "",
    }

    if body_level < BODY_FLOOR and lead_level <= body_level + LEAD_OVER_BODY_TOL:
        trace["rule_fired"] = "pass_accessible_body"
        return DecisionResult(
            exit="pass",
            rule_fired="pass_accessible_body",
            finding=None,
            trace=trace,
        )

    if lead_level > body_level + LEAD_OVER_BODY_TOL:
        trace["rule_fired"] = "fail_lead_above_body"
        return DecisionResult(
            exit="fail",
            rule_fired="fail_lead_above_body",
            finding={
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-reading-level-gap",
                "message": (
                    f"Lead is harder to read than the main body "
                    f"(lead={lead_level:.2f} [{describe_level(lead_level)}] vs "
                    f"body={body_level:.2f} [{describe_level(body_level)}], gap={gap:+.2f}; "
                    f"unexplained-jargon P={lead_jargon_p:.2f}, rule=fail_lead_above_body). "
                    f"Write the lead ~2 reading levels below the body (target ~{ideal_lead:.1f}, "
                    f"{describe_level(ideal_lead)})."
                ),
            },
            trace=trace,
        )

    if lead_level > target_lead_max:
        trace["rule_fired"] = "fail_reading_level_gap"
        return DecisionResult(
            exit="fail",
            rule_fired="fail_reading_level_gap",
            finding={
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-reading-level-gap",
                "message": (
                    f"Lead reading level is too close to the main body "
                    f"(lead={lead_level:.2f} [{describe_level(lead_level)}] vs "
                    f"body={body_level:.2f} [{describe_level(body_level)}], gap={gap:+.2f} levels; "
                    f"cap <= {target_lead_max:.2f}, target ~{ideal_lead:.1f} [{describe_level(ideal_lead)}]; "
                    f"unexplained-jargon P={lead_jargon_p:.2f}, rule=fail_reading_level_gap). "
                    f"Explain the core idea in plain language in the lead before introducing technical detail in the body."
                ),
            },
            trace=trace,
        )

    if (
        lead_jargon_p >= JARGON_THRESHOLD
        and lead_level >= JARGON_LEAD_MIN
        and gap < TARGET_GAP
    ):
        trace["rule_fired"] = "fail_lead_jargon_wall"
        return DecisionResult(
            exit="fail",
            rule_fired="fail_lead_jargon_wall",
            finding={
                "file": rel_path,
                "line": lead_line,
                "rule": "lead-jargon-wall",
                "message": (
                    f"Lead drops unexplained technical jargon "
                    f"(unexplained-jargon P={lead_jargon_p:.2f} >= {JARGON_THRESHOLD:.2f}, "
                    f"lead={lead_level:.2f} [{describe_level(lead_level)}] vs "
                    f"body={body_level:.2f} [{describe_level(body_level)}], gap={gap:+.2f}; "
                    f"rule=fail_lead_jargon_wall). Define or translate specialist terms in plain English in the lead."
                ),
            },
            trace=trace,
        )

    trace["rule_fired"] = "pass"
    return DecisionResult(exit="pass", rule_fired="pass", finding=None, trace=trace)


def _load_cache(cache_path: Path) -> dict[str, dict[str, float]]:
    if not cache_path.is_file():
        return {}
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_cache(cache_path: Path, cache: dict[str, dict[str, float]]) -> None:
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
    Evaluate lead-vs-body reading levels across `paths`.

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
        key = content_cache_key(facts["lead_text"], facts["body_text"])
        prepared.append((rel, facts, key))
        if key not in cache:
            uncached.append((rel, facts, key))

    for start in range(0, len(uncached), BATCH_SIZE):
        chunk = uncached[start : start + BATCH_SIZE]
        lead_state = {f"p{i}": facts["lead_text"] for i, (_, facts, _) in enumerate(chunk)}
        body_state = {f"p{i}": facts["body_text"] for i, (_, facts, _) in enumerate(chunk)}
        lead_qs: dict[str, dict[str, Any]] = {}
        body_qs: dict[str, dict[str, Any]] = {}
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
            body_qs[f"body_level_{i}"] = {
                "type": "score",
                "instructions": (
                    f"What education reading level is required to comfortably understand "
                    f"passage `p{i}`?"
                ),
                "criteria": READING_LEVELS,
            }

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
                cache[key] = {
                    "lead_level": round(float(ans_l[f"lead_level_{i}"]["score"]), 3),
                    "body_level": round(float(ans_b[f"body_level_{i}"]["score"]), 3),
                    "lead_unexplained_jargon": round(float(ans_l[f"lead_jargon_{i}"]["noul"]), 3),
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
                "reading_level_gap": decision.trace["computed"]["gap"],
                "lead_unexplained_jargon": round(judgments["lead_unexplained_jargon"], 2),
                "reading_level_rule": decision.rule_fired,
            }
        if decision.finding:
            findings.append(decision.finding)

    return metrics_by_rel, findings, warnings
