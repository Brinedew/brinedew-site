#!/usr/bin/env python3
"""
Internal spaCy stylometry and crash-blossom engine invoked exclusively by
`scripts/lint-wiki.mjs` (`pnpm run lint:wiki`).

Do not invoke directly; use `pnpm run lint:wiki [files...]`.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

if os.environ.get("BRINEDEW_LINT_WIKI_INTERNAL") != "1":
    sys.stderr.write(
        "This is an internal module of the wiki linter. Do not invoke it directly.\n"
        "Use the single canonical command instead: pnpm run lint:wiki [files...]\n"
    )
    raise SystemExit(2)

import spacy

LIB_DIR = Path(__file__).resolve().parent
if str(LIB_DIR) not in sys.path:
    sys.path.insert(0, str(LIB_DIR))

from _reading_level_lint import evaluate_files as evaluate_reading_levels

REPO_ROOT = Path(__file__).resolve().parents[2]
WIKI_DIR = REPO_ROOT / "content" / "wiki"
SKIP_FILES = {"Wiki Assessment.md", "index.md", "Glossary.md"}
NV_CACHE_PATH = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "lint-wiki-style-brown-nv.json"

_NV_BROWN_COUNTS: dict[str, list[int]] | None = None
_WN = None


def _get_nv_resources():
    """Load Brown corpus NOUN/VERB counts (cached to disk) and WordNet."""
    global _NV_BROWN_COUNTS, _WN
    if _WN is None:
        from nltk.corpus import wordnet as wn

        _WN = wn
    if _NV_BROWN_COUNTS is None:
        if NV_CACHE_PATH.exists():
            try:
                _NV_BROWN_COUNTS = json.loads(NV_CACHE_PATH.read_text(encoding="utf-8"))
            except Exception:
                _NV_BROWN_COUNTS = None
        if _NV_BROWN_COUNTS is None:
            from nltk.corpus import brown

            counts: dict[str, list[int]] = {}
            for w, tag in brown.tagged_words(tagset="universal"):
                if tag not in ("NOUN", "VERB"):
                    continue
                wl = w.lower()
                pair = counts.setdefault(wl, [0, 0])
                if tag == "NOUN":
                    pair[0] += 1
                else:
                    pair[1] += 1
            _NV_BROWN_COUNTS = counts
            try:
                NV_CACHE_PATH.write_text(json.dumps(counts), encoding="utf-8")
            except Exception:
                pass
    return _NV_BROWN_COUNTS, _WN


def _token_nv_priors(tok) -> tuple[float, float, int, int]:
    """Return (noun_prior, verb_prior, wn_noun_synsets, wn_verb_synsets) for a token."""
    counts, wn = _get_nv_resources()
    w = tok.text.lower()
    lem = tok.lemma_.lower()
    if lem.endswith("s") and not wn.synsets(lem, pos=wn.VERB) and wn.synsets(w[:-1], pos=wn.VERB):
        lem = w[:-1]
    n_syn = len(wn.synsets(lem, pos=wn.NOUN))
    v_syn = len(wn.synsets(lem, pos=wn.VERB))
    if n_syn == 0 or v_syn == 0:
        return 0.0, 0.0, n_syn, v_syn
    w_pair = counts.get(w, [0, 0])
    l_pair = counts.get(lem, [0, 0])
    bn = w_pair[0] + l_pair[0] + 2 * n_syn
    bv = w_pair[1] + l_pair[1] + 2 * v_syn
    tot = bn + bv
    return (bn / tot if tot else 0.0), (bv / tot if tot else 0.0), n_syn, v_syn


REPORTING_VERBS = {
    "show",
    "demonstrate",
    "find",
    "argue",
    "propose",
    "suggest",
    "report",
    "observe",
    "note",
    "conclude",
    "describe",
    "review",
    "establish",
    "reveal",
    "identify",
    "introduce",
    "develop",
    "frame",
}

LEAD_ACADEMESE_RE = re.compile(
    r"\b(?:comprises?|constitutes?|encompasses?|represents? an?|characterizes?|serves? as|operates? as|functions? as|enforce[sd]? .{1,30} homeostasis|canonical)\b",
    re.I,
)

TRAILING_PARTICIPLE_RE = re.compile(r",\s+([a-z]{4,}ing)\b")
TRAILING_PARTICIPLE_STOP = {
    "including", "excluding", "during", "following", "regarding", "concerning",
    "according", "depending", "considering", "assuming", "starting", "ending",
    "using", "being", "having", "nothing", "something", "everything", "anything",
    "aging", "ageing", "signaling", "signalling", "funding", "spending", "feeding",
    "remodeling", "crosslinking", "bundling", "sequencing", "profiling", "staining",
    "labeling", "cloning", "breeding", "foraging", "kneeling", "winding", "timing",
    "coupling", "wiring", "rewiring", "leveling", "sanctioning", "policing", "shedding",
    "crowding", "competing", "dividing", "renewing", "warming", "shading", "wounding",
    "streaming", "reading", "writing", "meaning", "building", "ceiling", "setting",
    "finding", "offspring", "string", "ring", "king", "wing", "thing", "bring", "spring",
}

CONTRASTIVE_NEG_RE = re.compile(
    r"\b(?:(?:is|are|was|were|does|do|did)\s+not\s+(?:merely|simply|just|only|an?\s+(?:mere|simple|peripheral|single|universal|fixed|passive|static))\b"
    r"|not\s+(?:merely|simply|just|only)\b[^.?!]{1,100}\b(?:but|rather|instead)\b"
    r"|rather\s+than\b"
    r"|instead\s+of\b"
    r"|(?:does|do|did)\s+not\s+(?:prove|settle|show|imply|mean|guarantee|explain|remove|eliminate|change|alter|require)\b)",
    re.I,
)

NEGATION_WORDS = {"not", "no", "never", "neither", "nor", "nothing", "none"}

# Standard multi-word biological noun heads whose leading adjective should not
# count as an arbitrary stacked triple-adjective modifier ("mature mammalian red blood cells").
LEXICAL_ADJ_NOUN_HEADS = {
    ("red", "blood"),
    ("white", "blood"),
    ("brown", "fat"),
    ("brown", "adipose"),
    ("natural", "killer"),
    ("stem", "cell"),
    ("t", "cell"),
    ("b", "cell"),
}


# Common plain verbs that happen to have a high noun prior in Brown but do not
# trigger real garden-path crash blossoms after a subject noun.
SAFE_BODY_VERBS = {
    "use", "uses", "make", "makes", "give", "gives", "take", "takes",
    "show", "shows", "hold", "holds", "keep", "keeps", "set", "sets",
    "run", "runs", "move", "moves", "play", "plays", "fall", "falls",
    "rise", "rises", "drop", "drops", "stay", "stays", "live", "lives",
    "need", "needs", "mean", "means", "help", "helps", "cause", "causes",
    "change", "changes", "start", "starts", "end", "ends", "lead", "leads",
    "cut", "cuts", "pull", "pulls", "push", "pushes", "turn", "turns",
    "pay", "pays", "raise", "raises", "lower", "lowers", "grow", "grows",
    "call", "calls", "reach", "reaches", "leave", "leaves", "break", "breaks",
    "stop", "stops", "build", "builds", "stand", "stands", "carry", "carries",
    "act", "acts", "work", "works", "fit", "fits", "last", "lasts",
}

# Common non-ambiguous gerund-like nouns/adjectives that aren't crash blossoms
SAFE_ING_PREFIXES = {
    "during", "including", "excluding", "following", "regarding", "concerning",
    "according", "using", "being", "having", "aging", "ageing", "signaling",
    "signalling", "existing", "remaining", "resulting", "underlying", "neighboring",
    "surrounding", "dividing", "renewing", "developing", "competing", "expanding",
    "working", "living", "feeding", "growing", "repeating", "increasing", "rising",
    "falling", "leading", "supporting", "competing", "standing", "funding", "spending",
}


def _article_class(path: Path) -> str:
    raw = path.read_text(encoding="utf-8", errors="ignore")
    m = re.search(r"(?m)^class:\s*([A-Za-z]+)", raw)
    return m.group(1).upper() if m else ""


def _compute_mattr(words: list[str], window: int = 50) -> float:
    if len(words) < window:
        return 0.0
    total = sum(len(set(words[i : i + window])) / window for i in range(len(words) - window + 1))
    return total / (len(words) - window + 1)


def _compute_mtld_dir(words: list[str], threshold: float = 0.72) -> float:
    factors = 0.0
    types: set[str] = set()
    tokens = 0
    for w in words:
        tokens += 1
        types.add(w)
        ttr = len(types) / tokens
        if ttr <= threshold:
            factors += 1.0
            types.clear()
            tokens = 0
    if tokens > 0:
        ttr = len(types) / tokens
        if ttr < 1.0:
            factors += (1.0 - ttr) / (1.0 - threshold)
    return len(words) / factors if factors > 0 else float(len(words))


def _compute_mtld(words: list[str]) -> float:
    if len(words) < 50:
        return 0.0
    seq = words[:2000]
    return (_compute_mtld_dir(seq) + _compute_mtld_dir(list(reversed(seq)))) / 2.0


# Strict true-synonym families commonly cycled across adjacent sentences.
# Parenthetical glosses and direct quotes are stripped before matching so
# first-mention definitions never trigger false positives.
SYNONYM_FAMILIES: dict[str, set[str]] = {
    "arrest/halt": {"arrest", "halt", "stoppage", "cessation"},
    "paradox/puzzle": {"paradox", "puzzle", "enigma", "conundrum", "riddle"},
    "collective/group": {"collective", "group", "ensemble"},
    "reversion/reversal": {"reversion", "reversal"},
    "vitality/reserve": {"vitality", "reserve"},
    "use/employ/utilize": {"use", "employ", "utilize", "leverage"},
    "trigger/induce/provoke": {"trigger", "induce", "provoke"},
    "variant/formulation/scheme": {"variant", "formulation", "scheme"},
    "remove/clear/eliminate": {"remove", "clear", "eliminate"},
    "removal/clearance/elimination": {"removal", "clearance", "elimination"},
}

# Paired UK vs US spellings grouped by concept key so one article picks one locale.
SPELLING_PAIRS: dict[str, tuple[set[str], set[str]]] = {
    "ageing/aging": ({"ageing"}, {"aging"}),
    "tumour/tumor": ({"tumour", "tumours"}, {"tumor", "tumors"}),
    "signalling/signaling": ({"signalling"}, {"signaling"}),
    "programme/program": ({"programme", "programmes"}, {"program", "programs"}),
    "remodelling/remodeling": ({"remodelling"}, {"remodeling"}),
    "behaviour/behavior": ({"behaviour", "behaviours"}, {"behavior", "behaviors"}),
    "analyse/analyze": ({"analyse", "analysed", "analysing"}, {"analyze", "analyzed", "analyzing"}),
    "organisation/organization": ({"organisation", "organise", "organised"}, {"organization", "organize", "organized"}),
    "characterised/characterized": ({"characterised"}, {"characterized"}),
    "modelled/modeled": ({"modelled", "modelling"}, {"modeled", "modeling"}),
    "favour/favor": ({"favour", "favours", "favoured"}, {"favor", "favors", "favored"}),
    "colour/color": ({"colour", "colours"}, {"color", "colors"}),
    "defence/defense": ({"defence", "defences"}, {"defense", "defenses"}),
    "labour/labor": ({"labour"}, {"labor"}),
    "centre/center": ({"centre", "centred"}, {"center", "centered"}),
    "formalised/formalized": ({"formalised"}, {"formalized"}),
    "stabilised/stabilized": ({"stabilised"}, {"stabilized"}),
    "localised/localized": ({"localised"}, {"localized"}),
    "recognise/recognize": ({"recognise", "recognised"}, {"recognize", "recognized"}),
    "specialised/specialized": ({"specialised"}, {"specialized"}),
}


def strip_quotes_and_glosses(text: str) -> str:
    """Remove direct quotes and parenthetical glosses before synonym/spelling checks."""
    out = re.sub(r'["\u201c][^"\u201d]*["\u201d]', " ", text)
    out = re.sub(r"\([^()]*\)", " ", out)
    return out


def find_synonym_pair_findings(
    rel: str, sent_records: list[tuple[int, int, set[str]]]
) -> list[dict]:
    """Flag adjacent sentences in the same section that alternate words in one synonym family.

    Each item in ``sent_records`` is ``(section_idx, line_num, word_and_lemma_set)``.
    """
    findings: list[dict] = []
    seen_windows: set[tuple[str, tuple[str, ...], int]] = set()
    emitted_per_family: dict[str, int] = {}
    for i, (sec_i, line_i, words_i) in enumerate(sent_records):
        window = set(words_i)
        if i + 1 < len(sent_records) and sent_records[i + 1][0] == sec_i:
            window |= sent_records[i + 1][2]
        for fam, members in SYNONYM_FAMILIES.items():
            hits = sorted(w for w in members if w in window)
            if len(hits) < 2:
                continue
            key = (fam, tuple(hits), i // 2)
            if key in seen_windows:
                continue
            seen_windows.add(key)
            if emitted_per_family.get(fam, 0) >= 3:
                continue
            emitted_per_family[fam] = emitted_per_family.get(fam, 0) + 1
            pair_txt = ", ".join(f"'{w}'" for w in hits)
            findings.append(
                {
                    "file": rel,
                    "line": line_i,
                    "severity": "warning",
                    "rule": "stylometry-synonym-pair",
                    "message": f"Adjacent sentences alternate {pair_txt} ({fam}). Pick one plain term and reuse it instead of synonym cycling.",
                }
            )
    return findings


def find_spelling_drift_findings(
    rel: str, token_lines: list[tuple[int, str]]
) -> list[dict]:
    """Flag articles that mix UK and US spellings of the same word in non-quoted prose."""
    first_line: dict[str, int] = {}
    for ln, word in token_lines:
        if word not in first_line:
            first_line[word] = ln
    findings: list[dict] = []
    for concept, (uk_set, us_set) in SPELLING_PAIRS.items():
        uk_found = sorted(w for w in uk_set if w in first_line)
        us_found = sorted(w for w in us_set if w in first_line)
        if uk_found and us_found:
            ln = min(first_line[uk_found[0]], first_line[us_found[0]])
            findings.append(
                {
                    "file": rel,
                    "line": ln,
                    "rule": "stylometry-spelling-drift",
                    "message": f"Mixed UK/US spelling for {concept} ({', '.join(uk_found)} vs {', '.join(us_found)}). Pick one spelling across the entire article.",
                }
            )
    return findings


def check_synonym_cycling_metric(
    rel: str,
    mattr50: float,
    mtld: float,
    mtld_np: float,
    content_token_count: int,
) -> dict | None:
    """Return a finding if article-wide lexical diversity indicates synonym cycling.

    Calibrated on 131 Brinedew prose articles + Wikipedia FA baselines (FA MTLD=67–94;
    grounded Brinedew GA/B articles sit at MTLD=64–127 and content MTLD=52–105).
    """
    high_global = mattr50 > 0.855 and mtld > 150.0
    high_content = content_token_count >= 200 and mtld_np > 125.0
    if not (high_global or high_content):
        return None
    return {
        "file": rel,
        "line": 1,
        "severity": "warning",
        "rule": "stylometry-synonym-cycling",
        "message": (
            f"High synonym-cycling vocabulary signature (MATTR-50={mattr50}, MTLD={mtld}, "
            f"content MTLD excl. proper nouns={mtld_np}; Wikipedia FA MTLD=67–94, "
            f"grounded Brinedew GA/B content MTLD<=105). Reuse plain, concrete domain nouns."
        ),
    }


def extract_prose_lines(path: Path) -> list[tuple[int, str, bool]]:
    """Extract reader-facing body prose lines with (line_num, clean_text, is_lead_first_para)."""
    raw = path.read_text(encoding="utf-8", errors="ignore")
    lines = raw.splitlines()
    out: list[tuple[int, str, bool]] = []
    in_frontmatter = False
    in_code = False
    in_math = False
    seen_h2 = False
    found_lead = False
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
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if line.strip() == "$$":
            in_math = not in_math
            continue
        if in_code or in_math or re.match(r"^\s*[>|#]", line) or re.match(r"^\[\^", line):
            continue
        if re.match(r"^\s*---+\s*$", line) or re.match(r"^\s*!\[\[", line):
            continue
        if re.match(r"^\*(?:For |Part of |Main article:|Further information:)", line.strip(), re.I):
            continue
        clean = re.sub(r"\[\^[^\]]+\]", "", line)
        clean = re.sub(r"\[\[(?:[^\]|]+\|)?([^\]]+)\]\]", r"\1", clean)
        clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", clean)
        clean = re.sub(r"\[\s*\d+(?:\s*[-–,]\s*\d+)*\s*\]", "", clean)
        clean = re.sub(r"https?://\S+|\$\$[\s\S]*?\$\$|\$[^$]+\$", "", clean)
        clean = re.sub(r"[*_`]", "", clean)
        clean = re.sub(r"^\s*(?:[-*]|\d+\.)\s+", "", clean).strip()
        if len(clean.split()) >= 6:
            is_lead = (not seen_h2) and (not found_lead)
            if is_lead:
                found_lead = True
            out.append((idx, clean, is_lead))
    return out


def extract_table_cells(path: Path) -> list[tuple[int, str]]:
    """Extract reader-facing Markdown table cells as (line_num, clean_text).

    List/FL articles carry most of their prose inside table cells, so the
    List-mode stylometry pass feeds cells (minus the header row) to the same
    sentence-level checks as body paragraphs. Superscript genotype notation
    such as ``<sup>df/df</sup>`` is removed whole so it cannot trip the
    slash-compound rule.
    """
    raw = path.read_text(encoding="utf-8", errors="ignore")
    out: list[tuple[int, str]] = []
    in_frontmatter = False
    in_code = False
    in_table = False
    for idx, line in enumerate(raw.splitlines(), 1):
        if idx == 1 and line.strip() == "---":
            in_frontmatter = True
            continue
        if in_frontmatter:
            if line.strip() == "---":
                in_frontmatter = False
            continue
        if re.match(r"^##\s+(?:See also|References)\b", line, re.I):
            break
        if line.strip().startswith("```"):
            in_code = not in_code
            in_table = False
            continue
        if in_code or not line.lstrip().startswith("|"):
            in_table = False
            continue
        if re.match(r"^\s*\|[\s:|-]+\|\s*$", line):
            in_table = True
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if not in_table:
            # First row of a table block is the header row.
            in_table = True
            continue
        for cell in cells:
            clean = re.sub(r"<sup>.*?</sup>", "", cell, flags=re.I)
            clean = re.sub(r"\[\^[^\]]+\]", "", clean)
            clean = re.sub(r"\[\[(?:[^\]|]+\|)?([^\]]+)\]\]", r"\1", clean)
            clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", clean)
            clean = re.sub(r"<[^>]+>", "", clean)
            clean = re.sub(r"https?://\S+|\$\$[\s\S]*?\$\$|\$[^$]+\$", "", clean)
            clean = re.sub(r"[*_`]", "", clean).strip()
            if clean:
                out.append((idx, clean))
    return out


def prep_chain_depth(token) -> int:
    """Return nested prepositional chain depth starting at an ADP/prep token."""
    if token.dep_ != "prep":
        return 0
    best = 1
    for child in token.children:
        if child.dep_ == "pobj":
            for grandchild in child.children:
                if grandchild.dep_ == "prep":
                    best = max(best, 1 + prep_chain_depth(grandchild))
    return best


# Strict discourse/causal/logical connectors used to detect overcompressed
# fact-fact-fact cadence (noun-glossing "which" is intentionally omitted so a
# clipped stack of bare assertions cannot hide behind a single relative tag).
DISCOURSE_CONNECTORS = {
    "because", "since", "although", "though", "while", "whereas", "unless",
    "until", "once", "before", "after", "when", "whenever", "if", "whether",
    "so", "yet", "but", "however", "therefore", "thus", "hence", "consequently",
    "instead", "otherwise", "meanwhile", "nonetheless", "nevertheless",
}


def extract_narrative_paragraphs(path: Path) -> list[tuple[str, int, str]]:
    """Extract (section_heading, start_line, clean_text) for body prose paragraphs only.

    Excludes headings, tables, callouts, images, code/math blocks, bullet/numbered
    lists, and hatnotes so compact summary lists never masquerade as staccato prose.
    """
    raw_lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    in_fm = in_code = in_math = False
    sec = "Lead"
    paras: list[tuple[str, int, str]] = []
    cur: list[str] = []
    cur_line = 1

    def _flush() -> None:
        nonlocal cur
        if cur:
            paras.append((sec, cur_line, " ".join(cur)))
            cur = []

    for idx, line in enumerate(raw_lines, 1):
        if idx == 1 and line.strip() == "---":
            in_fm = True
            continue
        if in_fm:
            if line.strip() == "---":
                in_fm = False
            continue
        if re.match(r"^##\s+(?:See also|References|Related|Notes|External links)\b", line, re.I):
            break
        hm = re.match(r"^##\s+(.+?)\s*$", line)
        if hm:
            _flush()
            sec = re.sub(r"[*_`]", "", hm.group(1)).strip()
            continue
        stripped = line.strip()
        if stripped.startswith("```"):
            _flush()
            in_code = not in_code
            continue
        if stripped == "$$":
            _flush()
            in_math = not in_math
            continue
        if in_code or in_math or re.match(r"^\s*(?:[>|#]|\[\^|!\[\[|---+$)", line):
            _flush()
            continue
        if re.match(r"^\s*(?:[-*]|\d+\.)\s+", line) or re.match(
            r"^\*(?:For |Part of |Main article:|Further information:)", stripped, re.I
        ):
            _flush()
            continue
        if not stripped:
            _flush()
            continue
        clean = re.sub(r"\[\^[^\]]+\]", "", line)
        clean = re.sub(r"\[\[(?:[^\]|]+\|)?([^\]]+)\]\]", r"\1", clean)
        clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", clean)
        clean = re.sub(r"https?://\S+|\$\$[\s\S]*?\$\$|\$[^$]+\$", "", clean)
        clean = re.sub(r"[*_`]", "", clean).strip()
        if clean:
            if not cur:
                cur_line = idx
            cur.append(clean)
    _flush()
    return paras


def find_fact_cadence_findings(nlp, rel: str, path: Path) -> tuple[dict, list[dict]]:
    """Detect overcompressed fact-fact-fact cadence in narrative prose (incl. Intro pages).

    Calibrated on all 12 `Introduction to *.md` pages (clean 11: avg 21.5-27.4w,
    SD 7.8-14.1, bare18 12-26%, max run 1-3; condemned `sirtuins` draft: avg 16.2w,
    SD 6.4, bare18 46%, 5 clipped chapters) and 127 prose wiki pages (0 false
    positives on GA `saturating-removal-model-of-senescence.md`).
    """
    paras = extract_narrative_paragraphs(path)
    all_sents: list[tuple[str, int, int, bool, str]] = []
    by_sec: dict[str, list[tuple[str, int, int, bool, str]]] = {}

    for sec, pln, ptxt in paras:
        if len(ptxt.split()) < 6:
            continue
        doc = nlp(ptxt)
        for sent in doc.sents:
            st = sent.text.strip()
            if st.endswith("?"):
                continue
            toks = [t for t in sent if not t.is_space and not t.is_punct]
            if len(toks) < 4:
                continue
            lows = {t.text.lower() for t in toks}
            has_dc = (
                bool(lows & DISCOURSE_CONNECTORS)
                or any(t.dep_ in ("mark", "advcl") for t in toks)
                or any(t.text in (";", "—") for t in sent)
            )
            is_bare18 = len(toks) <= 18 and not has_dc
            rec = (sec, pln, len(toks), is_bare18, st)
            all_sents.append(rec)
            by_sec.setdefault(sec, []).append(rec)

    if not all_sents:
        return {}, []

    lens = [r[2] for r in all_sents]
    avg = round(sum(lens) / len(lens), 1)
    if len(lens) > 1:
        sd = round((sum((x - avg) ** 2 for x in lens) / (len(lens) - 1)) ** 0.5, 1)
    else:
        sd = 0.0
    bare_count = sum(1 for r in all_sents if r[3])
    bare_ratio = round(bare_count / len(all_sents), 3)

    findings: list[dict] = []
    max_run_all = 0
    for sec, ss in by_sec.items():
        cur_run = 0
        run_start_line = ss[0][1]
        run_reported = False
        sec_max_run = 0
        for r in ss:
            if r[3]:
                if cur_run == 0:
                    run_start_line = r[1]
                cur_run += 1
                sec_max_run = max(sec_max_run, cur_run)
                max_run_all = max(max_run_all, cur_run)
            else:
                if cur_run >= 5 and not run_reported:
                    findings.append(
                        {
                            "file": rel,
                            "line": run_start_line,
                            "severity": "warning",
                            "rule": "stylometry-staccato-run",
                            "message": (
                                f"Section '{sec}' stacks {cur_run} consecutive short declarative sentences (<=18 words) "
                                f"with no causal, contrastive, or temporal connector. Join related beats with the real "
                                f"relation (`because`, `so`, `when`, `while`, `whereas`, `until`, `yet`) or unpack the "
                                f"missing mechanism instead of padding with filler adverbs."
                            ),
                        }
                    )
                    run_reported = True
                cur_run = 0
        if cur_run >= 5 and not run_reported:
            findings.append(
                {
                    "file": rel,
                    "line": run_start_line,
                    "severity": "warning",
                    "rule": "stylometry-staccato-run",
                    "message": (
                        f"Section '{sec}' stacks {cur_run} consecutive short declarative sentences (<=18 words) "
                        f"with no causal, contrastive, or temporal connector. Join related beats with the real "
                        f"relation (`because`, `so`, `when`, `while`, `whereas`, `until`, `yet`) or unpack the "
                        f"missing mechanism instead of padding with filler adverbs."
                    ),
                }
            )
        if len(ss) >= 6:
            s_avg = round(sum(r[2] for r in ss) / len(ss), 1)
            s_bare = sum(1 for r in ss if r[3]) / len(ss)
            if s_avg < 16.5 and s_bare >= 0.50:
                findings.append(
                    {
                        "file": rel,
                        "line": ss[0][1],
                        "severity": "warning",
                        "rule": "stylometry-staccato-section",
                        "message": (
                            f"Section '{sec}' reads like overcompressed fact cards (mean {s_avg} words/sentence, "
                            f"{round(100 * s_bare)}% bare <=18-word declaratives with no causal/contrastive link; "
                            f"clean prose chapters sit around 21-27 words and 12-26% bare). Give each mechanism "
                            f"room to connect why one step causes or constrains the next."
                        ),
                    }
                )

    if len(all_sents) >= 12:
        if avg < 16.5 and bare_ratio >= 0.45 and sd < 7.0:
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": "error",
                    "rule": "stylometry-fact-cadence",
                    "message": (
                        f"Severe overcompressed fact-fact-fact cadence across body prose (mean {avg} words/sentence, "
                        f"SD={sd}, {round(100 * bare_ratio)}% bare <=18-word declaratives with no discourse connector; "
                        f"Wikipedia FAs: 18.9-22.9w, SD 9.0-11.0; clean Intro pages: 21.5-27.4w, SD 7.8-14.1, 12-26% bare). "
                        f"Unpack clipped actor dossiers into connected causal sentences; never insert filler adverbs or stub fragments."
                    ),
                }
            )
        elif avg < 17.5 and bare_ratio >= 0.42:
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": "warning",
                    "rule": "stylometry-fact-cadence",
                    "message": (
                        f"Overcompressed fact-fact-fact cadence across body prose (mean {avg} words/sentence, "
                        f"SD={sd}, {round(100 * bare_ratio)}% bare <=18-word declaratives with no discourse connector; "
                        f"Wikipedia FAs: 18.9-22.9w, SD 9.0-11.0; clean Intro pages: 21.5-27.4w, SD 7.8-14.1, 12-26% bare). "
                        f"Combine clipped fact cards with their real causal, contrastive, or temporal hinges."
                    ),
                }
            )

    cadence_metrics = {
        "prose_avg_sent_len": avg,
        "prose_sd_sent_len": sd,
        "bare18_ratio": bare_ratio,
        "max_staccato_run": max_run_all,
    }
    return cadence_metrics, findings


def analyze_file(nlp, path: Path) -> tuple[dict, list[dict]]:
    try:
        rel = str(path.resolve().relative_to(REPO_ROOT)).replace("\\", "/")
    except ValueError:
        rel = path.name
    article_cls = _article_class(path)
    if path.name in SKIP_FILES or article_cls in ("NA", "STUB", "FI"):
        return {"file": rel, "class": article_cls, "skipped": True}, []
    if article_cls == "INTRO":
        # Intro scrollytelling pages skip legacy FA stylometry rules (which were
        # calibrated on encyclopedic articles and misfire on valid Intro pages),
        # but MUST run the fact-fact-fact cadence guard.
        cadence_metrics, cadence_findings = find_fact_cadence_findings(nlp, rel, path)
        return {"file": rel, "class": article_cls, **cadence_metrics}, cadence_findings

    # List mode: List/FL articles carry their prose in table cells, so cells
    # join the ordinary prose lines and additionally get cell-specific rules
    # (length, contractions, slash-compounds, repeated openers) below.
    is_list_mode = article_cls in ("LIST", "FL")
    table_cells = extract_table_cells(path) if is_list_mode else []

    prose_lines = extract_prose_lines(path)
    if is_list_mode:
        prose_lines = prose_lines + [
            (line_num, text, False)
            for line_num, text in table_cells
            if len(text.split()) >= 6
        ]
    findings: list[dict] = []

    if is_list_mode:
        _CONTRACTION_RE = re.compile(r"\b[A-Za-z]+(?:n't|'re|'ll|'ve|'d)\b", re.I)
        _SLASH_RE = re.compile(r"\b([a-z][a-z'-]*)\/([a-z][a-z'-]*)\b")
        _openers: dict[str, int] = {}
        _opener_cells = 0
        for line_num, cell in table_cells:
            words = cell.split()
            if len(words) > 45:
                findings.append(
                    {
                        "file": rel,
                        "line": line_num,
                        "rule": "list-cell-too-long",
                        "message": f"Table cell runs {len(words)} words (List-mode cap: 45). Split the observation or delegate detail to the linked canonical page: \"{cell[:110]}...\"",
                    }
                )
            for sent_text in re.split(r"(?<=[.!?])\s+", cell):
                sent_words = len(sent_text.split())
                if sent_words > 35:
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "rule": "list-long-sentence",
                            "message": f"Table-cell sentence runs {sent_words} words (List-mode cap: 35): \"{sent_text[:110]}...\"",
                        }
                    )
            contractions = _CONTRACTION_RE.findall(cell)
            if contractions:
                findings.append(
                    {
                        "file": rel,
                        "line": line_num,
                        "rule": "list-contraction",
                        "message": f"Contraction(s) {', '.join(sorted(set(contractions))[:3])} in a table cell; encyclopedic cells use the full forms (does not, cannot, is not).",
                    }
                )
            # Only lowercase common-word compounds count ("accumulation/
            # depletion"); paired nomenclature (ATM/ATR, JAK/STAT, Traka/B
            # style paralog shorthand) is standard in reference tables.
            slashes = [
                f"{a}/{b}"
                for a, b in _SLASH_RE.findall(cell)
                if len(a) >= 4 and len(b) >= 4 and a.isalpha() and b.isalpha()
            ]
            if slashes:
                findings.append(
                    {
                        "file": rel,
                        "line": line_num,
                        "rule": "list-slash-compound",
                        "message": f"Slash compound(s) {', '.join(sorted(set(slashes))[:3])} in a table cell; pick one term or write both words out.",
                    }
                )
            if len(words) >= 6:
                _opener_cells += 1
                first = re.sub(r"[^A-Za-z]", "", words[0]).lower()
                if first:
                    _openers[first] = _openers.get(first, 0) + 1
        if _opener_cells >= 12 and _openers:
            top_word, top_count = max(_openers.items(), key=lambda kv: kv[1])
            if top_count >= 8 and top_count / _opener_cells >= 0.40:
                findings.append(
                    {
                        "file": rel,
                        "line": 1,
                        "rule": "list-template-opener",
                        "message": f"Table cells open with \"{top_word}\" in {top_count} of {_opener_cells} cells (40%+); a repeated sentence template reads mechanically. Vary the cell openings.",
                    }
                )

    raw_lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
    sent_lens: list[int] = []
    alpha_words: list[str] = []
    content_lemmas: list[str] = []
    syn_sent_records: list[tuple[int, int, set[str]]] = []
    spelling_tokens: list[tuple[int, str]] = []
    body_chunks: list[str] = []
    tok_cnt = 0
    noun_cnt = 0
    verb_cnt = 0
    prep_cnt = 0
    pass_cnt = 0
    participle_clause_cnt = 0
    section_idx = 0
    prev_line_num = 0

    for line_num, text, is_lead in prose_lines:
        if prev_line_num and line_num - prev_line_num > 3:
            section_idx += 1
        prev_line_num = line_num
        body_chunks.append(text)
        doc = nlp(text)
        clean_for_syn = strip_quotes_and_glosses(text)
        if clean_for_syn.strip():
            syn_doc = nlp(clean_for_syn)
            for s_syn in syn_doc.sents:
                ws_syn = [t for t in s_syn if t.is_alpha]
                if len(ws_syn) < 4:
                    continue
                word_set: set[str] = set()
                for t in ws_syn:
                    if t.pos_ == "PROPN":
                        continue
                    wl = t.text.lower()
                    ll = t.lemma_.lower()
                    word_set.add(wl)
                    word_set.add(ll)
                syn_sent_records.append((section_idx, line_num, word_set))
        if not is_list_mode and 1 <= line_num <= len(raw_lines):
            raw_no_links = re.sub(r"\[\[[^\]]+\]\]", " ", raw_lines[line_num - 1])
            raw_no_links = re.sub(r"\[\^[^\]]+\]", " ", raw_no_links)
            raw_no_links = strip_quotes_and_glosses(raw_no_links)
            for mw in re.findall(r"\b[a-z]+\b", raw_no_links):
                spelling_tokens.append((line_num, mw))
        if is_lead:
            lead_match = LEAD_ACADEMESE_RE.search(text)
            if lead_match:
                findings.append(
                    {
                        "file": rel,
                        "line": line_num,
                        "rule": "lead-academese",
                        "message": f"Stuffy academic phrasing in lead paragraph (`{lead_match.group(0)}`); open with plain, concrete English.",
                    }
                )
        for sent in doc.sents:
            toks = [t for t in sent if not t.is_space and not t.is_punct]
            if len(toks) < 4:
                continue
            sent_lens.append(len(toks))
            sent_passives = 0
            max_prep_depth = 0

            if is_lead:
                if len(toks) > 25:
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "rule": "lead-sent-length",
                            "message": f"Lead sentence is {len(toks)} words (strict intro cap: 25): \"{sent.text[:95]}...\"",
                        }
                    )
                has_finite_verb = any(
                    t.pos_ in ("VERB", "AUX") and t.tag_ in ("VBZ", "VBP", "VBD", "MD")
                    for t in toks
                )
                for tok in toks:
                    if tok.i == 0:
                        continue
                    prev = doc[tok.i - 1]
                    if prev.is_punct or prev.is_space:
                        continue
                    nr, vr, ns, vs = _token_nv_priors(tok)
                    if ns == 0 or vs == 0:
                        continue
                    if (
                        tok.pos_ == "VERB"
                        and tok.tag_ in ("VBZ", "VBP")
                        and prev.pos_ in ("NOUN", "PROPN")
                        and (nr >= 0.50 or (nr >= 0.28 and ns >= 5 and vs >= 5))
                    ):
                        findings.append(
                            {
                                "file": rel,
                                "line": line_num,
                                "rule": "lead-verb-noun-ambiguity",
                                "message": f"Garden-path verb-noun ambiguity `{prev.text} {tok.text}` (`{tok.text}` has {nr:.0%} noun prior / {ns} noun synsets after a noun; rewrite with an unambiguous verb).",
                            }
                        )
                    elif (
                        tok.pos_ == "NOUN"
                        and prev.pos_ in ("NOUN", "PROPN")
                        and (
                            (
                                vr >= 0.50
                                and tok.dep_ in ("nsubj", "ROOT", "conj")
                                and not any(c.dep_ == "det" for c in tok.children)
                            )
                            or (tok.tag_ == "NNS" and not has_finite_verb)
                        )
                    ):
                        findings.append(
                            {
                                "file": rel,
                                "line": line_num,
                                "rule": "lead-verb-noun-ambiguity",
                                "message": f"Garden-path verb-noun ambiguity `{prev.text} {tok.text}` (`{tok.text}` collides between noun and verb after `{prev.text}`; rewrite so subject and main verb are unmistakable).",
                            }
                        )
                    elif tok.text.lower().endswith("ing") and prev.pos_ == "ADJ" and vr >= 0.75:
                        findings.append(
                            {
                                "file": rel,
                                "line": line_num,
                                "rule": "lead-verb-noun-ambiguity",
                                "message": f"Garden-path gerund-participle ambiguity `{prev.text} {tok.text}` (`{tok.text}` has {vr:.0%} verb prior after an adjective; use a concrete noun instead of a bare `-ing` form).",
                            }
                        )

            # Body-wide crash-blossom / garden-path ambiguity detection
            reported_cb: set[int] = set()
            for idx_t, tok in enumerate(toks):
                if idx_t == 0:
                    continue
                prev = toks[idx_t - 1]
                if prev.i + 1 != tok.i:
                    continue
                nr, vr, ns, vs = _token_nv_priors(tok)
                if ns == 0 or vs == 0:
                    continue
                has_det = any(c.dep_ in ("det", "poss", "nummod") for c in tok.children)

                # 1. Phrasal-verb particle + bare ambiguous noun-verb (e.g. "playing down wins")
                if (
                    tok.pos_ == "NOUN"
                    and not has_det
                    and vr >= 0.40
                    and prev.dep_ == "prt"
                    and prev.head.i + 1 == prev.i
                ):
                    reported_cb.add(tok.i)
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "severity": "warning",
                            "rule": "crash-blossom",
                            "message": f"Crash-blossom phrasal-verb ambiguity `{prev.head.text} {prev.text} {tok.text}` (`{tok.text}` has {vr:.0%} verb prior with no determiner after particle `{prev.text}`; add a determiner or use an unambiguous noun).",
                        }
                    )
                    continue

                # 2. Gerund/-ing + bare ambiguous plural noun (e.g. "downplaying wins feels", "Crosslinking breaks")
                if (
                    tok.pos_ == "NOUN"
                    and tok.tag_ == "NNS"
                    and not has_det
                    and vr >= 0.45
                    and prev.text.lower().endswith("ing")
                    and prev.text.lower() not in SAFE_ING_PREFIXES
                ):
                    reported_cb.add(tok.i)
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "severity": "warning",
                            "rule": "crash-blossom",
                            "message": f"Crash-blossom gerund+plural ambiguity `{prev.text} {tok.text}` (`{tok.text}` has {vr:.0%} verb prior with no determiner after `{prev.text}`; add a determiner or use an unambiguous noun).",
                        }
                    )
                    continue

                # 3. Verb parsed right after a particle/gerund that looks like a crash-blossom noun object
                if (
                    tok.pos_ == "VERB"
                    and tok.tag_ in ("VBZ", "VBP")
                    and nr >= 0.30
                    and (
                        (prev.dep_ == "prt" and prev.head.i + 1 == prev.i)
                        or (
                            prev.tag_ == "VBG"
                            and prev.text.lower() not in SAFE_ING_PREFIXES
                            and idx_t + 1 < len(toks)
                            and toks[idx_t + 1].pos_ in ("VERB", "AUX")
                        )
                    )
                ):
                    reported_cb.add(tok.i)
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "severity": "warning",
                            "rule": "crash-blossom",
                            "message": f"Crash-blossom ambiguity `{prev.text} {tok.text}` (`{tok.text}` collides between noun and verb after `{prev.text}`; rewrite so object and main verb are unmistakable).",
                        }
                    )
                    continue

                # 4. Body-wide NOUN + strongly noun-dominant VERB (e.g. "gene patterns", "layer speeds", "pool backs", "dimers pair", "marks control")
                # Even when a writer intended a plural noun compound followed by another verb (e.g. "AI pairs lack", "tissue controls suppress"),
                # spaCy parsing the head noun as a verb shows the phrase garden-paths left-to-right readers too.
                if (
                    not is_lead
                    and tok.pos_ == "VERB"
                    and tok.tag_ in ("VBZ", "VBP")
                    and prev.pos_ in ("NOUN", "PROPN")
                    and tok.text.lower() not in SAFE_BODY_VERBS
                    and nr >= 0.72
                    and ns >= 4
                    and tok.i not in reported_cb
                ):
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "severity": "warning",
                            "rule": "crash-blossom",
                            "message": f"Crash-blossom noun-verb ambiguity `{prev.text} {tok.text}` (`{tok.text}` has {nr:.0%} noun prior / {ns} noun synsets directly after noun `{prev.text}`; rewrite with an unambiguous verb or replace the ambiguous noun phrase).",
                        }
                    )

            for t in toks:
                tok_cnt += 1
                if t.is_alpha:
                    alpha_words.append(t.text.lower())
                    if t.pos_ != "PROPN":
                        content_lemmas.append(t.lemma_.lower())
                if t.pos_ == "NOUN":
                    noun_cnt += 1
                elif t.pos_ == "VERB":
                    verb_cnt += 1
                if t.tag_ == "VBG" and t.dep_ in ("advcl", "acl"):
                    participle_clause_cnt += 1
                if t.dep_ == "prep":
                    prep_cnt += 1
                    d = prep_chain_depth(t)
                    if d > max_prep_depth:
                        max_prep_depth = d
                if t.dep_ in ("nsubjpass", "auxpass"):
                    if t.dep_ == "auxpass":
                        pass_cnt += 1
                        sent_passives += 1

            # 1. Deep nested prepositional chain (depth >= 4)
            if max_prep_depth >= 4:
                findings.append(
                    {
                        "file": rel,
                        "line": line_num,
                        "rule": "dep-prep-chain",
                        "message": f"Nested prepositional chain of depth {max_prep_depth}: \"{sent.text[:110]}...\"",
                    }
                )

            # 2. Multiple passive-voice clauses in one sentence
            if sent_passives >= 2:
                findings.append(
                    {
                        "file": rel,
                        "line": line_num,
                        "rule": "dep-passive-chain",
                        "message": f"Sentence chains {sent_passives} passive clauses: \"{sent.text[:110]}...\"",
                    }
                )

            # 3. Triple-adjective pileup (3 separate non-hyphenated consecutive ADJ tokens)
            for i in range(len(toks) - 2):
                a, b, c = toks[i], toks[i + 1], toks[i + 2]
                if a.i + 1 != b.i or b.i + 1 != c.i:
                    continue
                if a.pos_ == b.pos_ == c.pos_ == "ADJ":
                    raw_span = doc.text[a.idx : c.idx + len(c.text)]
                    if "-" in raw_span:
                        continue
                    if (
                        i + 3 < len(toks)
                        and c.i + 1 == toks[i + 3].i
                        and (c.lemma_.lower(), toks[i + 3].lemma_.lower()) in LEXICAL_ADJ_NOUN_HEADS
                    ):
                        continue
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "severity": "warning",
                            "rule": "pos-adj-pileup",
                            "message": f"Stacked triple-adjective modifier `{raw_span}`.",
                        }
                    )
                    break

            # 3b. Pied-piped prepositional relative ("in which", "by which", "at which", "through which")
            for i in range(len(toks) - 1):
                if (
                    toks[i].pos_ == "ADP"
                    and toks[i + 1].text.lower() == "which"
                    and toks[i + 1].dep_ == "pobj"
                ):
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "rule": "dep-pied-piping",
                            "message": f"Pied-piped relative `{toks[i].text} which`; rewrite with a direct clause.",
                        }
                    )
                    break

            # 4. Author-led literature-review opener
            author_start = 0
            if (
                len(toks) >= 6
                and toks[0].text.lower() == "in"
                and re.match(r"^(?:1[6-9]\d\d|20\d\d)s?$", toks[1].text)
            ):
                author_start = 2
            if len(toks) >= author_start + 4 and toks[author_start].pos_ == "PROPN":
                window = toks[author_start : author_start + 6]
                has_author_group = (
                    author_start == 2
                    or any(
                        t.text.lower() in ("and", "et") or t.pos_ == "PROPN"
                        for t in window[1:4]
                    )
                )
                rep_verb = next(
                    (t for t in window[1:6] if t.pos_ == "VERB" and t.lemma_.lower() in REPORTING_VERBS),
                    None,
                )
                if has_author_group and rep_verb is not None:
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "rule": "pos-author-led",
                            "message": f"Author-led review opener (`{toks[author_start].text} ... {rep_verb.text}`); lead with the mechanism and move authors to footnotes unless conceptual priority matters.",
                        }
                    )

            # 4b. Bloodless possessive-author-year / paper-noun subject
            abstract_work_nouns = {
                "discussion", "analysis", "proposal", "argument", "essay", "paper",
                "lecture", "review", "critique", "formulation", "account", "framework",
                "treatment", "work", "study", "model", "theory", "value",
            }
            for t in toks:
                if t.dep_ != "nsubj" or t.pos_ != "NOUN":
                    continue
                poss = next((c for c in t.children if c.dep_ == "poss" and c.pos_ == "PROPN"), None)
                if poss is None:
                    continue
                has_year = any(re.match(r"^(?:1[6-9]\d\d|20\d\d)s?$", c.text) for c in t.children)
                if has_year and t.lemma_.lower() in abstract_work_nouns:
                    findings.append(
                        {
                            "file": rel,
                            "line": line_num,
                            "rule": "dep-possessive-nominal-subject",
                            "message": f"Possessive-year nominalized subject (`{poss.text}'s ... {t.text}`); state the concrete idea or have a person act directly instead of abstract paper-summary prose.",
                        }
                    )
                    break

    full_prose = "\n".join(body_chunks)
    n_alpha = max(1, len(alpha_words))
    avg_sent_len = round(sum(sent_lens) / max(1, len(sent_lens)), 1)
    if len(sent_lens) > 1:
        var_sl = sum((x - avg_sent_len) ** 2 for x in sent_lens) / (len(sent_lens) - 1)
        sd_sent_len = round(var_sl ** 0.5, 1)
    else:
        sd_sent_len = 0.0
    cv_sent_len = round(sd_sent_len / avg_sent_len, 2) if avg_sent_len > 0 else 0.0
    noun_verb = round(noun_cnt / max(1, verb_cnt), 2)
    prep_1k = round(1000 * prep_cnt / max(1, tok_cnt), 1)
    pass_1k = round(1000 * pass_cnt / max(1, tok_cnt), 1)
    part_1k = round(1000 * participle_clause_cnt / max(1, tok_cnt), 1)
    mattr50 = round(_compute_mattr(alpha_words, 50), 3)
    mtld = round(_compute_mtld(alpha_words), 1)
    mtld_np = round(_compute_mtld(content_lemmas), 1)

    tp_hits = [m.group(1).lower() for m in TRAILING_PARTICIPLE_RE.finditer(full_prose) if m.group(1).lower() not in TRAILING_PARTICIPLE_STOP]
    tp_1k = round(1000 * len(tp_hits) / n_alpha, 1)
    cneg_cnt = len(CONTRASTIVE_NEG_RE.findall(full_prose))
    cneg_1k = round(1000 * cneg_cnt / n_alpha, 1)
    neg_1k = round(1000 * sum(1 for w in alpha_words if w in NEGATION_WORDS) / n_alpha, 1)
    colon_cnt = len(re.findall(r"[A-Za-z)\]]\s*:\s+[a-z]", full_prose))
    colon_1k = round(1000 * colon_cnt / n_alpha, 1)

    metrics = {
        "file": rel,
        "mode": "list" if is_list_mode else "prose",
        "table_cells": len(table_cells),
        "tokens": tok_cnt,
        "avg_sent_len": avg_sent_len,
        "sd_sent_len": sd_sent_len,
        "cv_sent_len": cv_sent_len,
        "mattr50": mattr50,
        "mtld": mtld,
        "mtld_np": mtld_np,
        "noun_verb_ratio": noun_verb,
        "prep_per_1k": prep_1k,
        "pass_per_1k": pass_1k,
        "participle_clause_per_1k": part_1k,
        "trailing_participle_per_1k": tp_1k,
        "contrastive_neg_per_1k": cneg_1k,
        "negation_per_1k": neg_1k,
        "rhetorical_colon_per_1k": colon_1k,
    }

    # List-mode aggregates: table cells legitimately run denser than FA prose
    # paragraphs, so prose bands would false-positive on every reference
    # table. Only gross density breaches fail here; per-cell rules above do
    # the fine work.
    if is_list_mode:
        if tok_cnt >= 250 and len(sent_lens) >= 8:
            if avg_sent_len > 25.0 or avg_sent_len < 12.0:
                findings.append(
                    {
                        "file": rel,
                        "line": 1,
                        "rule": "list-stylometry-sent-length",
                        "message": f"Mean table-cell sentence length is {avg_sent_len} words (List-mode band: 12.0-25.0). Shorten cell sentences or split stacked clauses.",
                    }
                )
            if prep_1k > 150.0:
                findings.append(
                    {
                        "file": rel,
                        "line": 1,
                        "rule": "list-biber-prep-density",
                        "message": f"Preposition density in table cells is {prep_1k}/1k tokens (List-mode threshold: 150.0). Convert stacked prepositional phrases into clauses.",
                    }
                )
            if pass_1k > 20.0:
                findings.append(
                    {
                        "file": rel,
                        "line": 1,
                        "rule": "list-biber-passive-density",
                        "message": f"Passive-voice density in table cells is {pass_1k}/1k tokens (List-mode threshold: 20.0). Prefer active cell sentences.",
                    }
                )
    # Quantitative stylometry gates calibrated against 8 Biology/Science Wikipedia FAs
    # and 10 Brinedew B-class articles (0 false positives on either baseline).
    elif tok_cnt >= 250 and len(sent_lens) >= 8:
        if avg_sent_len > 25.0 or avg_sent_len < 14.5:
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": "warning",
                    "rule": "stylometry-sent-length",
                    "message": f"Mean sentence length is {avg_sent_len} words (Wikipedia FA: 18.9–22.9; Brinedew B-class: 15.0–21.9; allowed band: 14.5–25.0).",
                }
            )
        if sd_sent_len < 7.5 or cv_sent_len < 0.38:
            # Burstiness is advisory so writers are never pressured into stuffing
            # choppy 3-5 word stubs to satisfy SD.
            burst_sev = "warning"
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": burst_sev,
                    "rule": "stylometry-low-burstiness",
                    "message": f"Sentence-length rhythm is {'flat' if burst_sev == 'error' else 'somewhat uniform'} (SD={sd_sent_len}, CV={cv_sent_len}; Wikipedia FA SD=9.0–11.0, Brinedew B-class SD=9.4–15.6). Mix concise statements with fuller explanations naturally; never insert chopped fragment stubs.",
                }
            )
        syn_finding = check_synonym_cycling_metric(
            rel, mattr50, mtld, mtld_np, len(content_lemmas)
        )
        if syn_finding is not None:
            findings.append(syn_finding)
        findings.extend(find_synonym_pair_findings(rel, syn_sent_records))
        findings.extend(find_spelling_drift_findings(rel, spelling_tokens))
        if (participle_clause_cnt >= 4 and part_1k > 10.0) or (len(tp_hits) >= 3 and tp_1k > 4.0):
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": "warning",
                    "rule": "stylometry-participle-density",
                    "message": f"High present-participial clause rate (VBG advcl/acl={part_1k}/1k, trailing ', verb-ing'={tp_1k}/1k; Reinhart et al. PNAS 2025 LLM marker). Convert participial clauses into finite verbs.",
                }
            )
        if (cneg_cnt >= 2 and cneg_1k > 3.0) or neg_1k > 11.5:
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": "warning",
                    "rule": "stylometry-contrastive-negation",
                    "message": f"Overuse of contrastive negation / negative framing (contrastive={cneg_1k}/1k, raw negations={neg_1k}/1k; Wikipedia FA=0.3/1k & 3.6/1k, Brinedew B-class=0.8/1k & 7.4/1k). State mechanisms affirmatively.",
                }
            )
        if colon_cnt >= 4 and colon_1k > 6.0:
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": "error" if colon_1k > 8.5 else "warning",
                    "rule": "stylometry-rhetorical-colons",
                    "message": f"High mid-sentence rhetorical colon rate ({colon_1k}/1k words, {colon_cnt} hits; Wikipedia FA=0.9/1k, Brinedew B-class<=5.9/1k). Use periods or subordinate clauses.",
                }
            )
        if prep_1k > 125.0:
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": "error" if prep_1k > 145.0 else "warning",
                    "rule": "biber-prep-density",
                    "message": f"Preposition density is {prep_1k}/1k tokens (posts baseline: 83.7; warn: 125.0, block: 145.0).",
                }
            )
        if pass_1k > 15.0:
            findings.append(
                {
                    "file": rel,
                    "line": 1,
                    "severity": "error" if pass_1k > 20.0 else "warning",
                    "rule": "biber-passive-density",
                    "message": f"Passive-voice density is {pass_1k}/1k tokens (posts baseline: 6.0; warn: 15.0, block: 20.0).",
                }
            )

    if not is_list_mode:
        cadence_metrics, cadence_findings = find_fact_cadence_findings(nlp, rel, path)
        metrics.update(cadence_metrics)
        findings.extend(cadence_findings)

    return metrics, findings


def main(argv: list[str]) -> int:
    mode = os.environ.get("BRINEDEW_LINT_MODE", "all").strip().lower()
    if mode not in ("all", "metrics", "jev"):
        print(f"Invalid BRINEDEW_LINT_MODE={mode!r}; expected all|metrics|jev", file=sys.stderr)
        return 2
    targets = [Path(a).resolve() for a in argv if Path(a).exists()]
    if not targets:
        print(json.dumps({"metrics": [], "findings": [], "warnings": []}))
        return 0

    all_metrics: list[dict] = []
    all_findings: list[dict] = []
    if mode in ("all", "metrics"):
        nlp = spacy.load("en_core_web_sm", disable=["ner"])
        for path in targets:
            m, f = analyze_file(nlp, path)
            for item in f:
                item.setdefault("stage", "metrics")
            all_metrics.append(m)
            all_findings.extend(f)
    else:
        for path in targets:
            all_metrics.append({"file": path.relative_to(REPO_ROOT).as_posix()})

    rl_warnings: list[str] = []
    run_jev = mode in ("all", "jev") and os.environ.get("BRINEDEW_LINT_SKIP_READING_LEVEL") != "1"
    if targets and run_jev:
        rl_metrics, rl_findings, rl_warnings = evaluate_reading_levels(
            targets, repo_root=REPO_ROOT
        )
        for item in rl_findings:
            item["stage"] = "jev"
        all_findings.extend(rl_findings)
        for m in all_metrics:
            extra = rl_metrics.get(m.get("file", ""))
            if extra:
                m.update(extra)

    print(
        json.dumps(
            {
                "metrics": all_metrics,
                "findings": all_findings,
                "warnings": rl_warnings,
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
