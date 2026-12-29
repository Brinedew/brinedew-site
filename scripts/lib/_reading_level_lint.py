#!/usr/bin/env python3
"""
Reading-level progression, tone, and pronoun clarity linter using System One judgments.

Architecture ("Models make judgments. Code makes decisions."):
  1. Code extracts clean lead prose, each top-level `##` section (excluding
     `See also` / `References`), and exact word counts.
  2. System One makes independent atomic mind-state judgments per passage
     (batched across files, with lead, paragraph, and section states isolated):
       - `lead_level` / `section_levels`: 7-level reading scale (0..6)
       - `lead_lucid`: 5-level lucidity feeling (0..4)
       - `lead_overwhelmed`: feeling hit by an unmotivated name/fact dump
       - `lead_no_thread`: mechanically stitched bare facts with no causal thread
       - `lead_condescended`: feeling condescended to
       - `lead_overcompressed`: feeling a paragraph should be split into more paragraphs
       - `lead_fog`: sense of what the passage refers to going foggy
       - `lead_recheck`: hesitation over whether two phrases refer to the same thing
       - `lead_no_throughline` / `lead_and_then` / `lead_rambly`: multi-paragraph flow
       - per-paragraph `overwhelmed`, `overcompressed`, `fog`, `drift`, `recheck`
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

SCHEMA_VERSION = "v13d-go-jev116-diagrams"
BATCH_SIZE = 8
MIN_LEAD_WORDS = 35
MIN_BODY_WORDS = 120
MIN_SECTION_WORDS = 40
MIN_PARA_WORDS = 15
MIN_BODY_LONG_PARA_WORDS = 90
MAX_BODY_LONG_PARAS_PER_FILE = 24
MAX_SECTION_SAMPLE_WORDS = 350
SKIP_CLASSES = {"NA", "STUB"}
SKIP_FILES = {"Wiki Assessment.md", "index.md", "Glossary.md"}
NON_FLOW_SECTION_HEADINGS = {
    "history",
    "methods",
    "methodology",
    "data",
    "data and figures",
    "sources",
    "terminology",
    "definitions",
    "examples",
    "further reading",
}
MIN_FLOW_SECTION_WORDS = 120
MIN_FLOW_SECTION_PARAS = 2
NON_MECHANISM_CATEGORIES = {"category/researchers", "category/fiction"}

# Named decision thresholds (code owns all policy & arithmetic).
# Reading-level scale is 0..6 (7 granular sub-levels, where ~1.5-2.0 sub-levels ~= 1 broad tier):
#   0 = Middle school, 1 = Late high school, 2 = Early undergrad,
#   3 = Mid undergrad, 4 = Late undergrad, 5 = Early PhD, 6 = Early postdoc.
MIN_SPAN = 0.50              # Lead should sit slightly below the peak section on technical pages
LIST_MIN_SPAN = 0.40         # List/FL articles: lead vs table-cell body
MAX_LEAD_CLIFF = 2.00        # Flag jarring jumps (> ~1 broad tier) straight from lead to section 1
MONOTONIC_DROP_TOL = 0.75    # Flag later section dropping >0.75 below an earlier section's peak
LEAD_FLOOR = 1.00            # Late high school floor: never push encyclopedic leads into oversimplification
BODY_FLOOR = 3.00            # Already accessible articles (< mid undergrad) need no extra span
LEAD_OVER_BODY_TOL = 0.15

# Mind-state proxies mapped directly to the wiki's real bad attractors.
# Thresholds use two bands calibrated against `calibration_corpus.json` (3-repeat
# `jev-1.16` medians on 11 Wikipedia FAs + 4 Scott Alexander leads vs real failed drafts):
#   - `*_WARN`: sensitive advisory bar just above good WPFA/SSC baselines -> warning (non-blocking)
#   - `*_BLOCK`: clear failure threshold above jitter & matching broken drafts -> exit-1 error
OVERWHELMED_WARN = 0.68      # WPFA max=0.61, SSC max=0.66
OVERWHELMED_BLOCK = 0.76     # mTOR=0.77, G1S=0.81
NO_THREAD_WARN = 0.50        # WPFA max=0.45, SSC max=0.16
NO_THREAD_BLOCK = 0.65       # notch1=0.73
CONDESCENDED_WARN = 0.37     # WPFA max=0.07, SSC max=0.32
CONDESCENDED_BLOCK = 0.42    # real Hedgehog draft=0.43
OVERCOMPRESSED_WARN = 0.30   # WPFA max=0.19, SSC max=0.18
OVERCOMPRESSED_BLOCK = 0.50  # notch1=0.51, mTOR=0.76
FOG_WARN = 0.45              # WPFA max=0.37, SSC max=0.35
FOG_BLOCK = 0.55             # mTOR=0.55
RECHECK_LEAD_WARN = 0.80     # WPFA max=0.75, SSC max=0.52
RECHECK_LEAD_BLOCK = 0.88
RECHECK_PARA_WARN = 0.78
RECHECK_PARA_BLOCK = 0.86
DRIFT_WARN = 0.42            # WPFA max=0.28, SSC max=0.19
DRIFT_BLOCK = 0.58           # roadmap=0.78
NO_THROUGHLINE_WARN = 0.35   # WPFA lead max=0.31, SSC max=0.25
NO_THROUGHLINE_BLOCK = 0.50
BODY_OVERWHELMED_WARN = 0.72 # WPFA body p90=0.69
BODY_OVERWHELMED_BLOCK = 0.82 # dense RNAi=0.86
BODY_RECHECK_WARN = 0.90     # WPFA body max=0.88
BODY_RECHECK_BLOCK = 0.94
BODY_NO_THROUGHLINE_WARN = 0.42 # WPFA body max=0.39
BODY_NO_THROUGHLINE_BLOCK = 0.55
AND_THEN_WARN = 0.85
AND_THEN_BLOCK = 0.90
RAMBLY_WARN = 0.65           # WPFA max=0.53, SSC max=0.60
RAMBLY_BLOCK = 0.75
READING_GAP_JITTER = 0.15    # Grace band for minor lead-gap misses near 0.50 -> warning

# Backwards-compatible aliases kept at the warn bar
OVERWHELMED_THRESHOLD = OVERWHELMED_WARN
NO_THREAD_THRESHOLD = NO_THREAD_WARN
CONDESCENDED_THRESHOLD = CONDESCENDED_WARN
OVERCOMPRESSED_THRESHOLD = OVERCOMPRESSED_WARN
FOG_THRESHOLD = FOG_WARN
RECHECK_LEAD_THRESHOLD = RECHECK_LEAD_WARN
RECHECK_PARA_THRESHOLD = RECHECK_PARA_WARN
DRIFT_THRESHOLD = DRIFT_WARN
NO_THROUGHLINE_THRESHOLD = NO_THROUGHLINE_WARN
BODY_OVERWHELMED_THRESHOLD = BODY_OVERWHELMED_WARN
BODY_RECHECK_THRESHOLD = BODY_RECHECK_WARN
BODY_NO_THROUGHLINE_THRESHOLD = BODY_NO_THROUGHLINE_WARN
AND_THEN_THRESHOLD = AND_THEN_WARN
RAMBLY_THRESHOLD = RAMBLY_WARN

LUCID_CRITERIA = [
    "Completely opaque or lost: I have no clear picture at all",
    "Foggy and straining: I keep re-reading or guessing what things refer to",
    "Partly clear: I get the gist, with noticeable friction or haze",
    "Clear and steady: easy to follow with a grounded picture",
    "Effortlessly lucid: every sentence lands cleanly and builds on the last",
]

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


@dataclass(frozen=True)
class ArchetypeProfile:
    """Explicit linting stack for one wiki page archetype (single source of truth)."""

    name: str
    description: str
    run_judge: bool = True
    check_mind_states: bool = True        # overwhelmed, overcompressed, condescended, fog, recheck
    check_mechanism_thread: bool = True   # no_thread, drift (lead & section codas)
    check_org_flow: bool = True           # no_throughline, rambly (lead & multi-para H2s)
    check_and_then: bool = False          # "and also... and also..." chains (Intro pages only)
    check_reading_ramp: bool = True       # B-1336 lead-to-body gap, cliff, monotonic H2 order
    require_lead: bool = True             # False for Intro pages (no pre-Chapter-1 summary lead)
    min_span: float = 0.50
    check_cliff: bool = True


# Canonical per-archetype linting stacks covering 100% of content/wiki/*.md.
ARCHETYPE_PROFILES: dict[str, ArchetypeProfile] = {
    "skip": ArchetypeProfile(
        name="skip",
        description="Meta/index/glossary/stub/NA/FI files (non-prose or excluded)",
        run_judge=False,
        check_mind_states=False,
        check_mechanism_thread=False,
        check_org_flow=False,
        check_and_then=False,
        check_reading_ramp=False,
        require_lead=False,
        min_span=0.0,
        check_cliff=False,
    ),
    "intro_pathway": ArchetypeProfile(
        name="intro_pathway",
        description="class: Intro scrollytelling pathway walkthroughs (Introduction to ...)",
        check_mind_states=True,
        check_mechanism_thread=True,
        check_org_flow=True,
        check_and_then=True,
        check_reading_ramp=False,
        require_lead=False,
        min_span=0.0,
        check_cliff=False,
    ),
    "list_reference": ArchetypeProfile(
        name="list_reference",
        description="class: LIST / FL catalog pages (table-heavy body)",
        check_mind_states=True,
        check_mechanism_thread=True,
        check_org_flow=True,
        check_and_then=False,
        check_reading_ramp=True,
        min_span=0.40,
        check_cliff=False,
    ),
    "bio_or_fiction": ArchetypeProfile(
        name="bio_or_fiction",
        description="category/researchers biographies and category/fiction entries",
        check_mind_states=True,
        check_mechanism_thread=False,
        check_org_flow=True,
        check_and_then=False,
        check_reading_ramp=True,
        min_span=0.50,
        check_cliff=True,
    ),
    "article_prose": ArchetypeProfile(
        name="article_prose",
        description="General START/C/B/GA concept, protein, theory, and model articles",
        check_mind_states=True,
        check_mechanism_thread=True,
        check_org_flow=True,
        check_and_then=False,
        check_reading_ramp=True,
        min_span=0.50,
        check_cliff=True,
    ),
}


def resolve_archetype(facts: dict[str, Any]) -> ArchetypeProfile:
    """Map one page's frontmatter facts to exactly one ArchetypeProfile."""
    file_name = str(facts.get("file_name") or "")
    article_class = str(facts.get("article_class") or "").upper()
    categories = {str(c).lower() for c in (facts.get("categories") or [])}

    if file_name in SKIP_FILES or article_class in SKIP_CLASSES or article_class == "FI":
        return ARCHETYPE_PROFILES["skip"]
    if article_class == "INTRO":
        return ARCHETYPE_PROFILES["intro_pathway"]
    if article_class in ("LIST", "FL"):
        return ARCHETYPE_PROFILES["list_reference"]
    if categories & NON_MECHANISM_CATEGORIES:
        return ARCHETYPE_PROFILES["bio_or_fiction"]
    return ARCHETYPE_PROFILES["article_prose"]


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


def load_glossary_terms(glossary_path: Path | None) -> list[str]:
    """Extract Glossary.md entry names and explicit `also:` aliases."""
    if glossary_path is None or not glossary_path.is_file():
        return []
    terms: list[str] = []
    for line in glossary_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        m = re.match(r"^\*\*(.+?)\*\*(?:\s+\*\(also:\s*([^)]+)\)\*)?\s*$", line.strip())
        if not m:
            continue
        name = re.sub(r"\s*\([^)]*\)\s*", " ", m.group(1)).strip()
        if name:
            terms.append(name)
        if m.group(2):
            for alias in m.group(2).split(","):
                a = alias.strip()
                if a:
                    terms.append(a)
    return sorted(set(terms), key=str.lower)


def extract_lead_and_body(
    path: Path, *, glossary_terms: list[str] | None = None
) -> dict[str, Any]:
    """Deterministically extract clean lead, linked/glossary terms, body summary, and per-H2 sections."""
    raw = path.read_text(encoding="utf-8", errors="ignore")
    fm_match = re.match(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?", raw)
    fm = fm_match.group(1) if fm_match else ""
    cls_match = re.search(r"(?m)^class:\s*([A-Za-z]+)", fm)
    article_class = cls_match.group(1).upper() if cls_match else ""
    categories = [
        m.group(1).strip().lower()
        for m in re.finditer(r"(?m)^\s*-\s*(category/[^\s#]+)\s*$", fm)
    ]

    lines = raw.splitlines()
    in_frontmatter = False
    in_code = False
    seen_h2 = False
    lead_lines: list[str] = []
    lead_raw_lines: list[str] = []
    lead_paragraphs: list[dict[str, Any]] = []
    cur_lead_para: list[str] = []
    cur_lead_para_line = 1
    body_lines: list[str] = []
    lead_line = 1

    raw_sections: list[dict[str, Any]] = []
    current_sec: dict[str, Any] | None = None

    def _flush_lead_para() -> None:
        nonlocal cur_lead_para
        if cur_lead_para:
            p_text = " ".join(cur_lead_para)
            if len(p_text.split()) >= MIN_PARA_WORDS:
                lead_paragraphs.append({"line": cur_lead_para_line, "text": p_text})
            cur_lead_para = []

    for idx, line in enumerate(lines, 1):
        if idx == 1 and line.strip() == "---":
            in_frontmatter = True
            continue
        if in_frontmatter:
            if line.strip() == "---":
                in_frontmatter = False
            continue
        if re.match(r"^##\s+(?:See also|Related|References|Notes|External links)\b", line, re.I):
            break
        h2_match = re.match(r"^##\s+(.+?)\s*$", line)
        if h2_match:
            _flush_lead_para()
            seen_h2 = True
            current_sec = {
                "heading": re.sub(r"[*_`]", "", h2_match.group(1)).strip(),
                "line": idx,
                "lines": [],
                "paragraphs": [],
                "cur_para": [],
                "cur_para_line": idx,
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
        if article_class not in ("LIST", "FL") and line.lstrip().startswith("|"):
            if current_sec is not None and current_sec["cur_para"]:
                sp_text = " ".join(current_sec["cur_para"])
                if len(sp_text.split()) >= MIN_PARA_WORDS:
                    current_sec["paragraphs"].append(
                        {"line": current_sec["cur_para_line"], "text": sp_text}
                    )
                current_sec["cur_para"] = []
            continue
        if not line.strip():
            if not seen_h2:
                _flush_lead_para()
            elif current_sec is not None and current_sec["cur_para"]:
                sp_text = " ".join(current_sec["cur_para"])
                if len(sp_text.split()) >= MIN_PARA_WORDS:
                    current_sec["paragraphs"].append(
                        {"line": current_sec["cur_para_line"], "text": sp_text}
                    )
                current_sec["cur_para"] = []
            continue
        if re.match(r"^!\[\[", line) and current_sec is not None and not in_code:
            dm = re.match(r"^!\[\[([^|\]]+\.(?:svg|png|jpe?g|webp))(?:\|([^\]]+))?\]\]", line.strip(), re.I)
            if dm and dm.group(2):
                if current_sec["cur_para"]:
                    sp_text = " ".join(current_sec["cur_para"])
                    if len(sp_text.split()) >= MIN_PARA_WORDS:
                        current_sec["paragraphs"].append(
                            {"line": current_sec["cur_para_line"], "text": sp_text}
                        )
                    current_sec["cur_para"] = []
                cap = _clean_prose_line(dm.group(2))
                if cap:
                    current_sec["paragraphs"].append(
                        {"line": idx, "text": f"[Diagram: {cap}]", "is_diagram": True}
                    )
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

        # Flush prose/previous list item at each bullet/numbered item so lists do not merge into fake wall-of-text paragraphs.
        if re.match(r"^\s*(?:[-*]|\d+\.)\s+", line):
            if not seen_h2:
                _flush_lead_para()
            elif current_sec is not None and current_sec["cur_para"]:
                sp_text = " ".join(current_sec["cur_para"])
                if len(sp_text.split()) >= MIN_PARA_WORDS:
                    current_sec["paragraphs"].append(
                        {"line": current_sec["cur_para_line"], "text": sp_text}
                    )
                current_sec["cur_para"] = []

        clean = _clean_prose_line(line)
        if len(clean.split()) >= 6:
            if not seen_h2:
                if not lead_lines:
                    lead_line = idx
                if not cur_lead_para:
                    cur_lead_para_line = idx
                cur_lead_para.append(clean)
                lead_lines.append(clean)
                lead_raw_lines.append(line)
            else:
                body_lines.append(clean)
                if current_sec is not None:
                    if not current_sec["cur_para"]:
                        current_sec["cur_para_line"] = idx
                    current_sec["cur_para"].append(clean)
                    current_sec["lines"].append(clean)

    _flush_lead_para()

    lead_text = " ".join(lead_lines)
    lead_raw = " ".join(lead_raw_lines)
    linked_terms = [
        (m.group(2) or m.group(1)).strip()
        for m in re.finditer(r"\[\[([^\]|#]+)(?:#[^|\]]+)?(?:\|([^\]]+))?\]\]", lead_raw)
    ]
    gloss_in_lead: list[str] = []
    if glossary_terms:
        low_lead = lead_text.lower()
        for gt in glossary_terms:
            gl = gt.lower()
            if len(gl) < 5:
                continue
            if re.search(rf"\b{re.escape(gl)}s?\b", low_lead):
                gloss_in_lead.append(gt)
    defined_via_link_or_glossary = sorted(set(linked_terms + gloss_in_lead), key=str.lower)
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
    body_long_paragraphs: list[dict[str, Any]] = []
    if article_class not in ("LIST", "FL"):
        for sec in raw_sections:
            if sec["cur_para"]:
                sp_text = " ".join(sec["cur_para"])
                if len(sp_text.split()) >= MIN_PARA_WORDS:
                    sec["paragraphs"].append(
                        {"line": sec["cur_para_line"], "text": sp_text}
                    )
                sec["cur_para"] = []
            words = " ".join(sec["lines"]).split()
            if len(words) < MIN_SECTION_WORDS:
                continue
            sample = " ".join(words[:MAX_SECTION_SAMPLE_WORDS])
            prose_paras = [p_obj for p_obj in sec["paragraphs"] if not p_obj.get("is_diagram")]
            last_para = prose_paras[-1] if prose_paras else None
            # Check if a Markdown table follows the last paragraph (table legend, not a coda).
            last_before_table = False
            if last_para is not None:
                lp_line = last_para["line"]
                for look_idx in range(lp_line, min(len(lines), lp_line + 12)):
                    nxt = lines[look_idx].strip()
                    if not nxt:
                        continue
                    if nxt.startswith("|"):
                        last_before_table = True
                    break
            # Preserve paragraph breaks and inline diagram markers for section flow/mind-state probes.
            flow_paras: list[str] = []
            flow_words = 0
            for p_obj in sec["paragraphs"]:
                pt = p_obj["text"]
                pw = len(pt.split())
                if (
                    not p_obj.get("is_diagram")
                    and pw >= MIN_BODY_LONG_PARA_WORDS
                    and len(body_long_paragraphs) < MAX_BODY_LONG_PARAS_PER_FILE
                ):
                    body_long_paragraphs.append(
                        {
                            "line": p_obj["line"],
                            "heading": sec["heading"],
                            "text": pt,
                            "before_table": (last_para is p_obj and last_before_table),
                        }
                    )
                if flow_paras and flow_words + pw > MAX_SECTION_SAMPLE_WORDS:
                    break
                flow_paras.append(pt)
                flow_words += pw
            flow_text = "\n\n".join(flow_paras)
            sections.append(
                {
                    "heading": sec["heading"],
                    "line": sec["line"],
                    "text": sample,
                    "flow_text": flow_text,
                    "paragraph_count": len(prose_paras),
                    "words": len(words),
                    "last_paragraph": last_para["text"] if last_para else "",
                    "last_paragraph_line": last_para["line"] if last_para else sec["line"],
                    "last_before_table": last_before_table,
                }
            )

    return {
        "file_name": path.name,
        "article_class": article_class,
        "lead_line": lead_line,
        "lead_text": lead_text,
        "lead_paragraphs": lead_paragraphs,
        "body_long_paragraphs": body_long_paragraphs,
        "body_text": body_text,
        "lead_words": len(lead_text.split()),
        "body_words": len(all_body_words),
        "categories": categories,
        "defined_via_link_or_glossary": defined_via_link_or_glossary,
        "sections": sections,
    }


def content_cache_key(
    lead_text: str,
    body_text: str,
    sections: list[dict[str, Any]] | None = None,
    defined_terms: list[str] | None = None,
    article_class: str = "",
    body_long_paragraphs: list[dict[str, Any]] | None = None,
) -> str:
    sec_blob = "\0".join(
        f"{s.get('heading', '')}:{s.get('text', '')}" for s in (sections or [])
    )
    blp_blob = "\0".join(
        f"{p.get('line', 0)}:{p.get('text', '')}" for p in (body_long_paragraphs or [])
    )
    def_blob = ",".join(defined_terms or [])
    payload = f"{SCHEMA_VERSION}\0{article_class.upper()}\0{lead_text}\0{def_blob}\0{body_text}\0{sec_blob}\0{blp_blob}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


@dataclass(frozen=True)
class DecisionResult:
    exit: str  # "skip" | "pass" | "warn" | "fail"
    rule_fired: str
    finding: dict[str, Any] | None
    trace: dict[str, Any]
    findings: tuple[dict[str, Any], ...] = ()


def _band_severity(value: float, warn_threshold: float, block_threshold: float) -> str | None:
    """Map a continuous probe probability to 'error', 'warning', or None."""
    if value >= block_threshold:
        return "error"
    if value >= warn_threshold:
        return "warning"
    return None


def _emit_banded(
    findings: list[dict[str, Any]],
    fired_rules: list[str],
    warn_rules: list[str],
    *,
    rel_path: str,
    line: int,
    rule_code: str,
    fired_name: str,
    value: float,
    warn_threshold: float,
    block_threshold: float,
    detail: str,
) -> None:
    """Emit a blocking error or non-blocking warning according to warn/block thresholds."""
    sev = _band_severity(value, warn_threshold, block_threshold)
    if sev is None:
        return
    if sev == "error":
        fired_rules.append(fired_name)
        tag = f"P={value:.2f} >= {block_threshold:.2f}; rule={fired_name}"
    else:
        warn_rules.append(fired_name)
        tag = f"warn P={value:.2f} >= {warn_threshold:.2f}, block >= {block_threshold:.2f}; rule={fired_name.replace('fail_', 'warn_')}"
    findings.append(
        {
            "file": rel_path,
            "line": line,
            "rule": rule_code,
            "severity": sev,
            "message": f"{detail} ({tag}).",
        }
    )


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
    categories = {str(c).lower() for c in (facts.get("categories") or [])}
    profile = resolve_archetype(facts)
    sections: list[dict[str, Any]] = list(facts.get("sections") or [])

    if not profile.run_judge:
        return DecisionResult(
            exit="skip",
            rule_fired="skip_non_prose_class",
            finding=None,
            trace={"rule_fired": "skip_non_prose_class", "archetype": profile.name, "article_class": article_class},
        )

    if (profile.require_lead and lead_words < MIN_LEAD_WORDS) or body_words < MIN_BODY_WORDS:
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
    has_lead = lead_words >= MIN_LEAD_WORDS

    if not judgments:
        return DecisionResult(
            exit="skip",
            rule_fired="skip_no_judgments",
            finding=None,
            trace={"rule_fired": "skip_no_judgments"},
        )

    lead_level = float(judgments["lead_level"])
    lead_lucid = (
        float(judgments["lead_lucid"])
        if "lead_lucid" in judgments and judgments["lead_lucid"] is not None
        else None
    )
    lead_overwhelmed_p = float(judgments.get("lead_overwhelmed", 0.0))
    lead_no_thread_p = float(judgments.get("lead_no_thread", 0.0))
    lead_condescended_p = float(judgments.get("lead_condescended", 0.0))
    lead_overcompressed_p = float(judgments.get("lead_overcompressed", 0.0))
    lead_fog_p = float(judgments.get("lead_fog", 0.0))
    lead_recheck_p = float(judgments.get("lead_recheck", 0.0))
    lead_no_tl_p = float(judgments.get("lead_no_throughline", 0.0))
    lead_and_then_p = float(judgments.get("lead_and_then", 0.0))
    lead_rambly_p = float(judgments.get("lead_rambly", 0.0))
    lead_para_judgments: list[dict[str, Any]] = list(judgments.get("lead_paragraph_judgments") or [])
    body_para_judgments: list[dict[str, Any]] = list(judgments.get("body_paragraph_judgments") or [])
    sec_coda_judgments: list[dict[str, Any]] = list(judgments.get("section_coda_judgments") or [])
    sec_flow_judgments: list[dict[str, Any]] = list(judgments.get("section_flow_judgments") or [])
    sec_mind_judgments: list[dict[str, Any]] = list(judgments.get("section_mind_judgments") or [])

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
    min_span = profile.min_span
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
                "id": "lead_lucid",
                "value": round(lead_lucid, 2) if lead_lucid is not None else None,
                "threshold": None,
                "passed": True,
            },
            {
                "id": "lead_overwhelmed",
                "value": round(lead_overwhelmed_p, 2),
                "threshold": OVERWHELMED_BLOCK,
                "warn_threshold": OVERWHELMED_WARN,
                "passed": lead_overwhelmed_p < OVERWHELMED_BLOCK,
            },
            {
                "id": "lead_no_thread",
                "value": round(lead_no_thread_p, 2),
                "threshold": NO_THREAD_BLOCK if profile.check_mechanism_thread else None,
                "warn_threshold": NO_THREAD_WARN if profile.check_mechanism_thread else None,
                "passed": (not profile.check_mechanism_thread) or lead_no_thread_p < NO_THREAD_BLOCK,
            },
            {
                "id": "lead_condescended",
                "value": round(lead_condescended_p, 2),
                "threshold": CONDESCENDED_BLOCK,
                "warn_threshold": CONDESCENDED_WARN,
                "passed": lead_condescended_p < CONDESCENDED_BLOCK,
            },
            {
                "id": "lead_overcompressed",
                "value": round(lead_overcompressed_p, 2),
                "threshold": OVERCOMPRESSED_BLOCK,
                "warn_threshold": OVERCOMPRESSED_WARN,
                "passed": lead_overcompressed_p < OVERCOMPRESSED_BLOCK,
            },
            {
                "id": "lead_fog",
                "value": round(lead_fog_p, 2),
                "threshold": FOG_BLOCK,
                "warn_threshold": FOG_WARN,
                "passed": lead_fog_p < FOG_BLOCK,
            },
            {
                "id": "lead_recheck",
                "value": round(lead_recheck_p, 2),
                "threshold": RECHECK_LEAD_BLOCK,
                "warn_threshold": RECHECK_LEAD_WARN,
                "passed": lead_recheck_p < RECHECK_LEAD_BLOCK,
            },
            {
                "id": "lead_no_throughline",
                "value": round(lead_no_tl_p, 2),
                "threshold": NO_THROUGHLINE_BLOCK,
                "warn_threshold": NO_THROUGHLINE_WARN,
                "passed": lead_no_tl_p < NO_THROUGHLINE_BLOCK,
            },
            {
                "id": "lead_and_then",
                "value": round(lead_and_then_p, 2),
                "threshold": AND_THEN_BLOCK if profile.check_and_then else None,
                "warn_threshold": AND_THEN_WARN if profile.check_and_then else None,
                "passed": (not profile.check_and_then) or lead_and_then_p < AND_THEN_BLOCK,
            },
            {
                "id": "lead_rambly",
                "value": round(lead_rambly_p, 2),
                "threshold": RAMBLY_BLOCK,
                "warn_threshold": RAMBLY_WARN,
                "passed": lead_rambly_p < RAMBLY_BLOCK,
            },
        ],
        "archetype": profile.name,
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
    warn_rules: list[str] = []

    if has_lead:
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=lead_line,
            rule_code="lead-condescending-tone", fired_name="fail_lead_condescending",
            value=lead_condescended_p, warn_threshold=CONDESCENDED_WARN, block_threshold=CONDESCENDED_BLOCK,
            detail=f"Lead makes the reader feel condescended to (lead={lead_level:.2f} [{describe_level(lead_level)}]). Replace patronizing framing or cute metaphors with calm adult prose",
        )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=lead_line,
            rule_code="lead-infodump-overwhelm", fired_name="fail_lead_infodump",
            value=lead_overwhelmed_p, warn_threshold=OVERWHELMED_WARN, block_threshold=OVERWHELMED_BLOCK,
            detail=f"Lead feels like an overwhelming dump of names or facts (lead={lead_level:.2f} [{describe_level(lead_level)}]). Motivate the role first and pace specialist names",
        )
        if profile.check_mechanism_thread:
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=lead_line,
                rule_code="lead-fact-recital", fired_name="fail_lead_fact_recital",
                value=lead_no_thread_p, warn_threshold=NO_THREAD_WARN, block_threshold=NO_THREAD_BLOCK,
                detail=f"Lead feels mechanically stitched together with bare facts (lead={lead_level:.2f} [{describe_level(lead_level)}]). Connect each sentence to the previous one",
            )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=lead_line,
            rule_code="lead-overcompressed", fired_name="fail_lead_overcompressed",
            value=lead_overcompressed_p, warn_threshold=OVERCOMPRESSED_WARN, block_threshold=OVERCOMPRESSED_BLOCK,
            detail=f"Lead feels overcompressed (lead={lead_level:.2f} [{describe_level(lead_level)}]). Break packed ideas into separate paragraphs with one clear job each",
        )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=lead_line,
            rule_code="lead-foggy", fired_name="fail_lead_foggy",
            value=lead_fog_p, warn_threshold=FOG_WARN, block_threshold=FOG_BLOCK,
            detail=f"Reader's sense of what the lead is talking about goes foggy on one read (lead={lead_level:.2f} [{describe_level(lead_level)}]). Replace vague wrappers with one steady name and concrete anchor",
        )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=lead_line,
            rule_code="lead-ambiguous-referent", fired_name="fail_lead_ambiguous_referent",
            value=lead_recheck_p, warn_threshold=RECHECK_LEAD_WARN, block_threshold=RECHECK_LEAD_BLOCK,
            detail="Reader hesitates over whether two phrases in the lead point to the same thing. Reuse one exact name per entity",
        )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=lead_line,
            rule_code="lead-no-throughline", fired_name="fail_lead_no_throughline",
            value=lead_no_tl_p, warn_threshold=NO_THROUGHLINE_WARN, block_threshold=NO_THROUGHLINE_BLOCK,
            detail="Reader gets the impression there is no clear through-line in the lead. Build each paragraph toward one question or mechanism",
        )
        if profile.check_and_then:
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=lead_line,
                rule_code="lead-and-then-chain", fired_name="fail_lead_and_then",
                value=lead_and_then_p, warn_threshold=AND_THEN_WARN, block_threshold=AND_THEN_BLOCK,
                detail="Lead reads like 'and also... and also...' rather than 'therefore...' or 'but...'. Replace stacked independent facts with causal links",
            )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=lead_line,
            rule_code="lead-rambly", fired_name="fail_lead_rambly",
            value=lead_rambly_p, warn_threshold=RAMBLY_WARN, block_threshold=RAMBLY_BLOCK,
            detail="Lead feels rambly or loosely organized on one read. Cut side tracks and order paragraphs so each answers the last",
        )

    reported_drift_lines: set[int] = set()
    for lp in lead_para_judgments + body_para_judgments:
        ln = int(lp.get("line") or lead_line)
        fog = float(lp.get("fog", 0.0))
        drift = float(lp.get("drift", 0.0))
        recheck = float(lp.get("recheck", 0.0))
        overwhelmed = float(lp.get("overwhelmed", 0.0))
        overcompressed = float(lp.get("overcompressed", 0.0))
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=ln,
            rule_code="paragraph-infodump-overwhelm", fired_name="fail_paragraph_infodump",
            value=overwhelmed, warn_threshold=OVERWHELMED_WARN, block_threshold=OVERWHELMED_BLOCK,
            detail="Reader feels hit by an overwhelming dump of names or facts in this paragraph. Motivate each name before introducing it",
        )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=ln,
            rule_code="paragraph-overcompressed", fired_name="fail_paragraph_overcompressed",
            value=overcompressed, warn_threshold=OVERCOMPRESSED_WARN, block_threshold=OVERCOMPRESSED_BLOCK,
            detail="Paragraph feels overcompressed, as if it should be split into multiple paragraphs. Give each paragraph one main idea",
        )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=ln,
            rule_code="paragraph-lose-referent", fired_name="fail_paragraph_lose_referent",
            value=fog, warn_threshold=FOG_WARN, block_threshold=FOG_BLOCK,
            detail="Reader's sense of what this paragraph refers to goes foggy on one read. Replace vague wrappers or unclear pronouns with one steady name",
        )
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=ln,
            rule_code="paragraph-ambiguous-referent", fired_name="fail_paragraph_ambiguous_referent",
            value=recheck, warn_threshold=RECHECK_PARA_WARN, block_threshold=RECHECK_PARA_BLOCK,
            detail="Reader hesitates over whether two phrases in this paragraph mean the same thing. Reuse one steady name per entity",
        )
        if profile.check_mechanism_thread and not lp.get("skip_drift"):
            if drift >= DRIFT_WARN:
                reported_drift_lines.add(ln)
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=ln,
                rule_code="paragraph-low-value-coda", fired_name="fail_paragraph_low_value",
                value=drift, warn_threshold=DRIFT_WARN, block_threshold=DRIFT_BLOCK,
                detail="Reader's attention slips halfway through this paragraph because nothing concrete is happening yet. Cut roadmap filler or state a concrete result",
            )

    skip_coda_headings = {"data and figures", "data", "methods", "methodology", "sources"}
    sec_by_heading = {str(s.get("heading") or ""): s for s in sections}
    for sc in sec_coda_judgments:
        if not profile.check_mechanism_thread:
            continue
        ln = int(sc.get("line") or lead_line)
        if ln in reported_drift_lines:
            continue
        drift = float(sc.get("drift", 0.0))
        heading = str(sc.get("heading") or "section")
        if heading.strip().lower() in skip_coda_headings:
            continue
        if sec_by_heading.get(heading, {}).get("last_before_table"):
            continue
        _emit_banded(
            findings, fired_rules, warn_rules,
            rel_path=rel_path, line=ln,
            rule_code="paragraph-low-value-coda", fired_name="fail_paragraph_low_value",
            value=drift, warn_threshold=DRIFT_WARN, block_threshold=DRIFT_BLOCK,
            detail=f"Closing paragraph of '{heading}' makes the reader's attention slip on empty framing. End on a concrete fact or cut the closing disclaimer",
        )

    if profile.check_mind_states:
        for sm in sec_mind_judgments:
            ln = int(sm.get("line") or lead_line)
            heading = str(sm.get("heading") or "section")
            hdg_low = heading.strip().lower()
            s_ov = float(sm.get("overwhelmed", 0.0))
            s_cnd = float(sm.get("condescended", 0.0))
            s_fog = float(sm.get("fog", 0.0))
            s_chk = float(sm.get("recheck", 0.0))
            s_nthrd = float(sm.get("no_thread", 0.0))
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=ln,
                rule_code="section-condescending-tone", fired_name="fail_section_condescending",
                value=s_cnd, warn_threshold=CONDESCENDED_WARN, block_threshold=CONDESCENDED_BLOCK,
                detail=f"Section '{heading}' makes the reader feel condescended to. Replace patronizing framing with calm adult prose",
            )
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=ln,
                rule_code="section-infodump-overwhelm", fired_name="fail_section_infodump",
                value=s_ov, warn_threshold=BODY_OVERWHELMED_WARN, block_threshold=BODY_OVERWHELMED_BLOCK,
                detail=f"Section '{heading}' hits the reader with an overwhelming dump of names or facts. Motivate each actor or pace with a diagram",
            )
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=ln,
                rule_code="section-foggy", fired_name="fail_section_foggy",
                value=s_fog, warn_threshold=FOG_WARN, block_threshold=FOG_BLOCK,
                detail=f"Reader's sense of what section '{heading}' refers to goes foggy on one read. Replace vague wrappers with one steady name and concrete anchor",
            )
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=ln,
                rule_code="section-ambiguous-referent", fired_name="fail_section_ambiguous_referent",
                value=s_chk, warn_threshold=BODY_RECHECK_WARN, block_threshold=BODY_RECHECK_BLOCK,
                detail=f"Reader hesitates over whether two phrases in section '{heading}' point to the same thing. Reuse one exact name per entity",
            )
            if profile.check_mechanism_thread and hdg_low not in NON_FLOW_SECTION_HEADINGS:
                _emit_banded(
                    findings, fired_rules, warn_rules,
                    rel_path=rel_path, line=ln,
                    rule_code="section-fact-recital", fired_name="fail_section_fact_recital",
                    value=s_nthrd, warn_threshold=NO_THREAD_WARN, block_threshold=NO_THREAD_BLOCK,
                    detail=f"Section '{heading}' feels mechanically stitched together with no thread showing why one fact leads to the next. Connect sentences",
                )

    if profile.check_org_flow:
        for sf in sec_flow_judgments:
            ln = int(sf.get("line") or lead_line)
            heading = str(sf.get("heading") or "section")
            if heading.strip().lower() in NON_FLOW_SECTION_HEADINGS:
                continue
            no_tl = float(sf.get("no_throughline", 0.0))
            and_then = float(sf.get("and_then", 0.0))
            rambly = float(sf.get("rambly", 0.0))
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=ln,
                rule_code="section-no-throughline", fired_name="fail_section_no_throughline",
                value=no_tl, warn_threshold=BODY_NO_THROUGHLINE_WARN, block_threshold=BODY_NO_THROUGHLINE_BLOCK,
                detail=f"Section '{heading}' reads like paragraphs parked beside each other with no clear through-line. Order paragraphs so each answers the last",
            )
            if profile.check_and_then:
                _emit_banded(
                    findings, fired_rules, warn_rules,
                    rel_path=rel_path, line=ln,
                    rule_code="section-and-then-chain", fired_name="fail_section_and_then",
                    value=and_then, warn_threshold=AND_THEN_WARN, block_threshold=AND_THEN_BLOCK,
                    detail=f"Section '{heading}' reads like 'and also... and also...' rather than 'therefore...' or 'but...'. Connect paragraphs causally",
                )
            _emit_banded(
                findings, fired_rules, warn_rules,
                rel_path=rel_path, line=ln,
                rule_code="section-rambly", fired_name="fail_section_rambly",
                value=rambly, warn_threshold=RAMBLY_WARN, block_threshold=RAMBLY_BLOCK,
                detail=f"Section '{heading}' feels rambly or loosely organized on one read. Cut side tracks and give each paragraph one job",
            )

    if profile.check_reading_ramp:
        if lead_level > body_level + LEAD_OVER_BODY_TOL:
            fired_rules.append("fail_lead_above_body")
            findings.append(
                {
                    "file": rel_path,
                    "line": lead_line,
                    "rule": "lead-reading-level-gap",
                    "severity": "error",
                    "message": (
                        f"Lead is harder to read than the body "
                        f"(lead={lead_level:.2f} [{describe_level(lead_level)}] vs "
                        f"peak={body_level:.2f} [{describe_level(body_level)}], span={span:+.2f}; "
                        f"rule=fail_lead_above_body). Start slightly simpler in the lead and build complexity through the sections."
                    ),
                }
            )
        elif profile.check_cliff and first_jump > MAX_LEAD_CLIFF:
            fired_rules.append("fail_lead_complexity_cliff")
            first_heading = str(sections[0].get("heading") or "the first section") if sections else "the body"
            findings.append(
                {
                    "file": rel_path,
                    "line": lead_line,
                    "rule": "lead-complexity-cliff",
                    "severity": "error",
                    "message": (
                        f"Jarring complexity jump from lead ({lead_level:.2f} [{describe_level(lead_level)}]) "
                        f"to '{first_heading}' ({first_section_level:.2f} [{describe_level(first_section_level)}], "
                        f"jump=+{first_jump:.2f} > {MAX_LEAD_CLIFF:.2f}; rule=fail_lead_complexity_cliff). "
                        f"Keep the whole article within a smooth ~1-level ramp or move an introductory section earlier."
                    ),
                }
            )
        elif body_level >= BODY_FLOOR and lead_level > target_lead_max:
            gap_sev = "warning" if lead_level <= target_lead_max + READING_GAP_JITTER else "error"
            if gap_sev == "error":
                fired_rules.append("fail_reading_level_gap")
            else:
                warn_rules.append("fail_reading_level_gap")
            findings.append(
                {
                    "file": rel_path,
                    "line": lead_line,
                    "rule": "lead-reading-level-gap",
                    "severity": gap_sev,
                    "message": (
                        f"Lead starts at nearly the same reading level as the densest section "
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
                    "severity": "error",
                    "message": (
                        f"Section '{drop['heading']}' ({drop['score']:.2f} [{describe_level(drop['score'])}]) "
                        f"drops {drop['drop']:.2f} levels below earlier section '{drop['prev_peak_heading']}' "
                        f"({drop['prev_peak_score']:.2f} [{describe_level(drop['prev_peak_score'])}]; "
                        f"rule=fail_section_order_drop). Reorder '{drop['heading']}' earlier so complexity "
                        f"rises monotonically toward the final section—do NOT artificially inflate its prose."
                    ),
                }
            )

    blocking_findings = [f for f in findings if f.get("severity") != "warning"]
    if blocking_findings:
        primary_rule = fired_rules[0]
        trace["rule_fired"] = primary_rule
        return DecisionResult(
            exit="fail",
            rule_fired=primary_rule,
            finding=blocking_findings[0],
            trace=trace,
            findings=tuple(findings),
        )

    if findings:
        primary_rule = warn_rules[0]
        trace["rule_fired"] = primary_rule
        return DecisionResult(
            exit="warn",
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

    glossary_terms = load_glossary_terms(repo_root / "content" / "wiki" / "Glossary.md")

    for path in paths:
        rel = str(path.relative_to(repo_root)).replace("\\", "/")
        facts = extract_lead_and_body(path, glossary_terms=glossary_terms)
        profile = resolve_archetype(facts)
        if not profile.run_judge:
            continue
        if (profile.require_lead and facts["lead_words"] < MIN_LEAD_WORDS) or facts["body_words"] < MIN_BODY_WORDS:
            continue
        key = content_cache_key(
            facts["lead_text"],
            facts["body_text"],
            facts["sections"],
            facts["defined_via_link_or_glossary"],
            facts["article_class"],
            facts.get("body_long_paragraphs"),
        )
        prepared.append((rel, facts, key))
        if key not in cache:
            uncached.append((rel, facts, key))

    for start in range(0, len(uncached), BATCH_SIZE):
        chunk = uncached[start : start + BATCH_SIZE]
        lead_state = {
            f"p{i}": {
                "passage": facts["lead_text"],
                "defined_via_link_or_glossary": facts["defined_via_link_or_glossary"],
            }
            for i, (_, facts, _) in enumerate(chunk)
            if facts["lead_words"] >= MIN_LEAD_WORDS
        }
        lead_qs: dict[str, dict[str, Any]] = {}
        for i, (_, facts, _) in enumerate(chunk):
            if facts["lead_words"] < MIN_LEAD_WORDS:
                continue
            lead_qs[f"lead_level_{i}"] = {
                "type": "score",
                "instructions": (
                    f"What education reading level is required to comfortably understand "
                    f"passage `p{i}.passage` without looking up undefined terms?"
                ),
                "criteria": READING_LEVELS,
            }
            lead_qs[f"lead_lucid_{i}"] = {
                "type": "score",
                "instructions": (
                    f"How lucid and effortless does `p{i}.passage` feel on a single read at normal speed?"
                ),
                "criteria": LUCID_CRITERIA,
            }
            lead_qs[f"lead_overwhelmed_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Reading `p{i}.passage` once, do you feel hit by an overwhelming dump of names or facts before you have a place to put them?"
                ),
            }
            lead_qs[f"lead_no_thread_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Reading `p{i}.passage`, does it feel mechanically stitched together — bare facts dropped end-to-end with no thread showing why one leads to the next?"
                ),
            }
            lead_qs[f"lead_condescended_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Reading `p{i}.passage`, do you feel condescended to?"
                ),
            }
            lead_qs[f"lead_overcompressed_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Reading `p{i}.passage` once, do you feel like this is overcompressed — like it clearly should have been split into more paragraphs?"
                ),
            }
            lead_qs[f"lead_fog_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Reading `p{i}.passage` once at normal speed, does your sense of what it's actually talking about go foggy?"
                ),
            }
            lead_qs[f"lead_recheck_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"While reading `p{i}.passage`, do you feel a flicker of hesitation wondering whether two phrases point to the same thing or different things?"
                ),
            }
            lead_qs[f"lead_no_tl_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Halfway through `p{i}.passage`, do you get the impression the author doesn't know what the clear "
                    f"through-line is — like paragraphs are parked beside each other instead of building toward a point?"
                ),
            }
            if resolve_archetype(chunk[i][1]).check_and_then:
                lead_qs[f"lead_and_then_{i}"] = {
                    "type": "noul",
                    "instructions": (
                        f"Reading across `p{i}.passage`, does it feel like 'and also... and also... and also...' "
                        f"rather than 'therefore...' or 'but...'?"
                    ),
                }
            lead_qs[f"lead_rambly_{i}"] = {
                "type": "noul",
                "instructions": (
                    f"Does `p{i}.passage` feel rambly or loosely organized on a single read?"
                ),
            }

        # Isolated paragraph-level state for mind-state overwhelm, fog, drift, and recheck probes.
        para_state: dict[str, str] = {}
        para_qs: dict[str, dict[str, Any]] = {}
        lead_para_slots: list[list[tuple[int, str, str, str, str, str]]] = []
        body_para_slots: list[list[tuple[int, str, str, str, str, str, bool]]] = []
        sec_coda_slots: list[list[tuple[int, str, str]]] = []
        for i, (_, facts, _) in enumerate(chunk):
            prof_i = resolve_archetype(facts)
            l_slots: list[tuple[int, str, str, str, str, str]] = []
            for j, lp in enumerate(facts.get("lead_paragraphs") or []):
                slot = f"lp{i}_{j}"
                para_state[slot] = lp["text"]
                ov_key = f"lp_ov_{i}_{j}"
                ovcmp_key = f"lp_ovcmp_{i}_{j}"
                fog_key = f"lp_fog_{i}_{j}"
                drift_key = f"lp_drift_{i}_{j}"
                chk_key = f"lp_recheck_{i}_{j}"
                para_qs[ov_key] = {
                    "type": "noul",
                    "instructions": (
                        f"Reading `{slot}` once, do you feel hit by an overwhelming dump of names or facts before you have a place to put them?"
                    ),
                }
                para_qs[ovcmp_key] = {
                    "type": "noul",
                    "instructions": (
                        f"Reading `{slot}` once, do you feel like this is overcompressed — like it clearly should have been split into more paragraphs?"
                    ),
                }
                para_qs[fog_key] = {
                    "type": "noul",
                    "instructions": (
                        f"Reading `{slot}` once at normal speed, does your sense of what it's actually talking about go foggy?"
                    ),
                }
                para_qs[drift_key] = {
                    "type": "noul",
                    "instructions": (
                        f"Halfway through `{slot}`, do you feel your attention slipping because nothing concrete is happening yet?"
                    ),
                }
                para_qs[chk_key] = {
                    "type": "noul",
                    "instructions": (
                        f"While reading `{slot}`, do you feel a flicker of hesitation wondering whether two phrases point to the same thing or different things?"
                    ),
                }
                l_slots.append((lp["line"], ov_key, ovcmp_key, fog_key, drift_key, chk_key))
            lead_para_slots.append(l_slots)

            skip_coda_headings = {"data and figures", "data", "methods", "methodology", "sources"}
            b_slots: list[tuple[int, str, str, str, str, str, bool]] = []
            for j, bp in enumerate(facts.get("body_long_paragraphs") or []):
                slot = f"bp{i}_{j}"
                para_state[slot] = bp["text"]
                ov_key = f"bp_ov_{i}_{j}"
                ovcmp_key = f"bp_ovcmp_{i}_{j}"
                fog_key = f"bp_fog_{i}_{j}"
                drift_key = f"bp_drift_{i}_{j}"
                chk_key = f"bp_recheck_{i}_{j}"
                para_qs[ov_key] = {
                    "type": "noul",
                    "instructions": (
                        f"Reading `{slot}` once, do you feel hit by an overwhelming dump of names or facts before you have a place to put them?"
                    ),
                }
                para_qs[ovcmp_key] = {
                    "type": "noul",
                    "instructions": (
                        f"Reading `{slot}` once, do you feel like this is overcompressed — like it clearly should have been split into more paragraphs?"
                    ),
                }
                para_qs[fog_key] = {
                    "type": "noul",
                    "instructions": (
                        f"Reading `{slot}` once at normal speed, does your sense of what it's actually talking about go foggy?"
                    ),
                }
                para_qs[chk_key] = {
                    "type": "noul",
                    "instructions": (
                        f"While reading `{slot}`, do you feel a flicker of hesitation wondering whether two phrases point to the same thing or different things?"
                    ),
                }
                skip_drift = (
                    (not prof_i.check_mechanism_thread)
                    or bp.get("heading", "").strip().lower() in skip_coda_headings
                    or bool(bp.get("before_table"))
                )
                if not skip_drift:
                    para_qs[drift_key] = {
                        "type": "noul",
                        "instructions": (
                            f"Halfway through `{slot}`, do you feel your attention slipping because nothing concrete is happening yet?"
                        ),
                    }
                b_slots.append((bp["line"], ov_key, ovcmp_key, fog_key, drift_key, chk_key, skip_drift))
            body_para_slots.append(b_slots)

            c_slots: list[tuple[int, str, str]] = []
            for j, sec in enumerate(facts.get("sections") or []):
                if sec.get("heading", "").strip().lower() in skip_coda_headings:
                    continue
                if sec.get("last_before_table"):
                    continue
                last_p = sec.get("last_paragraph") or ""
                if not last_p or len(last_p.split()) < 22:
                    continue
                slot = f"sc{i}_{j}"
                para_state[slot] = last_p
                drift_key = f"sc_drift_{i}_{j}"
                para_qs[drift_key] = {
                    "type": "noul",
                    "instructions": (
                        f"Halfway through `{slot}`, do you feel your attention slipping because nothing concrete is happening yet?"
                    ),
                }
                c_slots.append((sec.get("last_paragraph_line") or sec["line"], sec["heading"], drift_key))
            sec_coda_slots.append(c_slots)

        # Build isolated body/section state for this batch.
        body_state: dict[str, str] = {}
        body_qs: dict[str, dict[str, Any]] = {}
        sec_slots: list[list[str]] = []
        sec_flow_slots: list[list[tuple[int, str, str, str, str]]] = []
        sec_mind_slots: list[list[tuple[int, str, str, str, str, str, str]]] = []
        for i, (_, facts, _) in enumerate(chunk):
            prof_i = resolve_archetype(facts)
            secs = facts["sections"]
            f_slots: list[tuple[int, str, str, str, str]] = []
            m_slots: list[tuple[int, str, str, str, str, str, str]] = []
            if secs:
                keys_for_file: list[str] = []
                for j, sec in enumerate(secs):
                    slot = f"s{i}_{j}"
                    body_state[slot] = sec.get("flow_text") or sec["text"]
                    body_qs[f"sec_level_{i}_{j}"] = {
                        "type": "score",
                        "instructions": (
                            f"What education reading level is required to comfortably understand "
                            f"passage `{slot}`?"
                        ),
                        "criteria": READING_LEVELS,
                    }
                    keys_for_file.append(f"sec_level_{i}_{j}")
                    hdg_low = str(sec.get("heading") or "").strip().lower()
                    ov_k = f"sec_ov_{i}_{j}"
                    cnd_k = f"sec_cnd_{i}_{j}"
                    fog_k = f"sec_fog_{i}_{j}"
                    chk_k = f"sec_recheck_{i}_{j}"
                    nth_k = f"sec_nthrd_{i}_{j}"
                    body_qs[ov_k] = {
                        "type": "noul",
                        "instructions": (
                            f"Reading `{slot}` once, do you feel hit by an overwhelming dump of names or facts before you have a place to put them?"
                        ),
                    }
                    body_qs[cnd_k] = {
                        "type": "noul",
                        "instructions": f"Reading `{slot}`, do you feel condescended to?",
                    }
                    body_qs[fog_k] = {
                        "type": "noul",
                        "instructions": (
                            f"Reading `{slot}` once at normal speed, does your sense of what it's actually talking about go foggy?"
                        ),
                    }
                    body_qs[chk_k] = {
                        "type": "noul",
                        "instructions": (
                            f"While reading `{slot}`, do you feel a flicker of hesitation wondering whether two phrases point to the same thing or different things?"
                        ),
                    }
                    if prof_i.check_mechanism_thread and hdg_low not in NON_FLOW_SECTION_HEADINGS:
                        body_qs[nth_k] = {
                            "type": "noul",
                            "instructions": (
                                f"Reading `{slot}`, does it feel mechanically stitched together — bare facts dropped end-to-end with no thread showing why one leads to the next?"
                            ),
                        }
                    m_slots.append((sec["line"], sec["heading"], ov_k, cnd_k, fog_k, chk_k, nth_k))
                    if (
                        hdg_low not in NON_FLOW_SECTION_HEADINGS
                        and int(sec.get("paragraph_count") or 0) >= MIN_FLOW_SECTION_PARAS
                        and int(sec.get("words") or 0) >= MIN_FLOW_SECTION_WORDS
                    ):
                        tl_k = f"sec_no_tl_{i}_{j}"
                        at_k = f"sec_and_then_{i}_{j}"
                        rm_k = f"sec_rambly_{i}_{j}"
                        body_qs[tl_k] = {
                            "type": "noul",
                            "instructions": (
                                f"Halfway through `{slot}`, do you get the impression the author doesn't know what the clear "
                                f"through-line is — like paragraphs are parked beside each other instead of building toward a point?"
                            ),
                        }
                        if prof_i.check_and_then:
                            body_qs[at_k] = {
                                "type": "noul",
                                "instructions": (
                                    f"Reading across `{slot}`, does it feel like 'and also... and also... and also...' "
                                    f"rather than 'therefore...' or 'but...'?"
                                ),
                            }
                        body_qs[rm_k] = {
                            "type": "noul",
                            "instructions": (
                                f"Does `{slot}` feel rambly or loosely organized on a single read?"
                            ),
                        }
                        f_slots.append((sec["line"], sec["heading"], tl_k, at_k, rm_k))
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
            sec_flow_slots.append(f_slots)
            sec_mind_slots.append(m_slots)

        rl = judge_fn(lead_state, lead_qs) if lead_qs else {"ok": True, "answers": {}}
        rb = judge_fn(body_state, body_qs)
        rp = judge_fn(para_state, para_qs) if para_qs else {"ok": True, "answers": {}}
        if not rl.get("ok") or not rb.get("ok"):
            err = rl.get("error") or rb.get("error") or "unknown_error"
            warnings.append(f"reading-level judge unavailable ({err}); skipped {len(chunk)} file(s)")
            continue
        if not rp.get("ok"):
            warnings.append(f"paragraph judge unavailable ({rp.get('error', 'unknown_error')})")

        ans_l = rl.get("answers", {})
        ans_b = rb["answers"]
        ans_p = rp.get("answers", {}) if rp.get("ok") else {}
        for i, (_, _, key) in enumerate(chunk):
            try:
                sec_keys = sec_slots[i]
                if sec_keys:
                    sec_levels = [round(float(ans_b[k]["score"]), 3) for k in sec_keys]
                    body_level = max(sec_levels)
                else:
                    sec_levels = []
                    body_level = round(float(ans_b[f"body_level_{i}"]["score"]), 3)
                lp_judgments = [
                    {
                        "line": ln,
                        "overwhelmed": round(float(ans_p[ok]["noul"]), 3),
                        "overcompressed": round(float(ans_p[oc]["noul"]), 3),
                        "fog": round(float(ans_p[fk]["noul"]), 3),
                        "drift": round(float(ans_p[dk]["noul"]), 3),
                        "recheck": round(float(ans_p[ck]["noul"]), 3),
                    }
                    for ln, ok, oc, fk, dk, ck in lead_para_slots[i]
                    if ok in ans_p and oc in ans_p and fk in ans_p and dk in ans_p and ck in ans_p
                ]
                sc_judgments = [
                    {
                        "line": ln,
                        "heading": hdg,
                        "drift": round(float(ans_p[dk]["noul"]), 3),
                    }
                    for ln, hdg, dk in sec_coda_slots[i]
                    if dk in ans_p
                ]
                sf_judgments = [
                    {
                        "line": ln,
                        "heading": hdg,
                        "no_throughline": round(float(ans_b[tk]["noul"]), 3),
                        "and_then": round(float(ans_b[ak]["noul"]), 3) if ak in ans_b else 0.0,
                        "rambly": round(float(ans_b[rk]["noul"]), 3),
                    }
                    for ln, hdg, tk, ak, rk in sec_flow_slots[i]
                    if tk in ans_b and rk in ans_b
                ]
                bp_judgments = [
                    {
                        "line": ln,
                        "overwhelmed": round(float(ans_p[ok]["noul"]), 3),
                        "overcompressed": round(float(ans_p[oc]["noul"]), 3),
                        "fog": round(float(ans_p[fk]["noul"]), 3),
                        "drift": round(float(ans_p[dk]["noul"]), 3) if (not sd and dk in ans_p) else 0.0,
                        "recheck": round(float(ans_p[ck]["noul"]), 3),
                        "skip_drift": sd,
                    }
                    for ln, ok, oc, fk, dk, ck, sd in body_para_slots[i]
                    if ok in ans_p and oc in ans_p and fk in ans_p and ck in ans_p
                ]
                sm_judgments = [
                    {
                        "line": ln,
                        "heading": hdg,
                        "overwhelmed": round(float(ans_b[ov_k]["noul"]), 3),
                        "condescended": round(float(ans_b[cnd_k]["noul"]), 3),
                        "fog": round(float(ans_b[fog_k]["noul"]), 3),
                        "recheck": round(float(ans_b[chk_k]["noul"]), 3),
                        "no_thread": round(float(ans_b[nth_k]["noul"]), 3) if nth_k in ans_b else 0.0,
                    }
                    for ln, hdg, ov_k, cnd_k, fog_k, chk_k, nth_k in sec_mind_slots[i]
                    if ov_k in ans_b and cnd_k in ans_b and fog_k in ans_b and chk_k in ans_b
                ]
                has_lead_ans = f"lead_level_{i}" in ans_l
                cache[key] = {
                    "lead_level": round(float(ans_l[f"lead_level_{i}"]["score"]), 3) if has_lead_ans else 0.0,
                    "body_level": body_level,
                    "section_levels": sec_levels,
                    "lead_lucid": round(float(ans_l[f"lead_lucid_{i}"]["score"]), 3) if has_lead_ans else 0.0,
                    "lead_overwhelmed": round(float(ans_l[f"lead_overwhelmed_{i}"]["noul"]), 3) if has_lead_ans else 0.0,
                    "lead_no_thread": round(float(ans_l[f"lead_no_thread_{i}"]["noul"]), 3) if has_lead_ans else 0.0,
                    "lead_condescended": round(float(ans_l[f"lead_condescended_{i}"]["noul"]), 3) if has_lead_ans else 0.0,
                    "lead_overcompressed": round(float(ans_l[f"lead_overcompressed_{i}"]["noul"]), 3) if has_lead_ans else 0.0,
                    "lead_fog": round(float(ans_l[f"lead_fog_{i}"]["noul"]), 3) if has_lead_ans else 0.0,
                    "lead_recheck": round(float(ans_l[f"lead_recheck_{i}"]["noul"]), 3) if has_lead_ans else 0.0,
                    "lead_no_throughline": round(float(ans_l[f"lead_no_tl_{i}"]["noul"]), 3) if has_lead_ans else 0.0,
                    "lead_and_then": round(float(ans_l[f"lead_and_then_{i}"]["noul"]), 3) if f"lead_and_then_{i}" in ans_l else 0.0,
                    "lead_rambly": round(float(ans_l[f"lead_rambly_{i}"]["noul"]), 3) if has_lead_ans else 0.0,
                    "lead_paragraph_judgments": lp_judgments,
                    "body_paragraph_judgments": bp_judgments,
                    "section_coda_judgments": sc_judgments,
                    "section_flow_judgments": sf_judgments,
                    "section_mind_judgments": sm_judgments,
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
            lp_j = judgments.get("lead_paragraph_judgments") or []
            sc_j = judgments.get("section_coda_judgments") or []
            drift_vals = [float(x["drift"]) for x in lp_j + sc_j if "drift" in x]
            metrics_by_rel[rel] = {
                "lead_reading_level": round(judgments["lead_level"], 2),
                "body_reading_level": round(judgments["body_level"], 2),
                "section_reading_levels": [
                    round(float(s), 2) for s in (judgments.get("section_levels") or [])
                ],
                "reading_level_gap": decision.trace["computed"]["gap"],
                "lead_lucid": round(float(judgments.get("lead_lucid", 0.0)), 2),
                "lead_overwhelmed": round(float(judgments.get("lead_overwhelmed", 0.0)), 2),
                "lead_no_thread": round(float(judgments.get("lead_no_thread", 0.0)), 2),
                "lead_condescended": round(float(judgments.get("lead_condescended", 0.0)), 2),
                "lead_overcompressed": round(float(judgments.get("lead_overcompressed", 0.0)), 2),
                "lead_fog": round(float(judgments.get("lead_fog", 0.0)), 2),
                "lead_recheck": round(float(judgments.get("lead_recheck", 0.0)), 2),
                "lead_no_throughline": round(float(judgments.get("lead_no_throughline", 0.0)), 2),
                "lead_and_then": round(float(judgments.get("lead_and_then", 0.0)), 2),
                "lead_rambly": round(float(judgments.get("lead_rambly", 0.0)), 2),
                "max_para_overwhelmed": round(max((float(x["overwhelmed"]) for x in lp_j), default=0.0), 2),
                "max_para_overcompressed": round(max((float(x.get("overcompressed", 0.0)) for x in lp_j), default=0.0), 2),
                "max_para_fog": round(max((float(x["fog"]) for x in lp_j), default=0.0), 2),
                "max_para_drift": round(max(drift_vals, default=0.0), 2),
                "reading_level_rule": decision.rule_fired,
            }
        findings.extend(decision.findings)

    return metrics_by_rel, findings, warnings
