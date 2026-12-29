#!/usr/bin/env python3
"""Unit tests for `_reading_level_lint.py` (B-1336 monotonic progression + bad-attractor mind states)."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

LIB_DIR = Path(__file__).resolve().parent
if str(LIB_DIR) not in sys.path:
    sys.path.insert(0, str(LIB_DIR))

import _reading_level_lint as rll


def _sections(*specs):
    return [
        {"heading": h, "line": ln, "text": "word " * 60, "words": 60}
        for h, ln in specs
    ]


def _facts(**overrides):
    base = {
        "file_name": "example.md",
        "article_class": "B",
        "lead_line": 12,
        "lead_text": "word " * 80,
        "body_text": "word " * 300,
        "lead_words": 80,
        "body_words": 300,
        "sections": _sections(("Mechanism", 30), ("Quantitative model", 70)),
    }
    base.update(overrides)
    return base


def _judgments(
    lead=2.0,
    body=3.5,
    sections=None,
    lucid=3.4,
    overwhelmed=0.05,
    no_thread=0.1,
    condescended=0.05,
    overcompressed=0.08,
    fog=0.1,
    recheck=0.2,
    no_tl=0.08,
    and_then=0.25,
    rambly=0.12,
    lead_paras=None,
    body_paras=None,
    sec_codas=None,
    sec_flows=None,
    sec_minds=None,
):
    return {
        "lead_level": lead,
        "body_level": body,
        "section_levels": sections if sections is not None else [2.8, 3.5],
        "lead_lucid": lucid,
        "lead_overwhelmed": overwhelmed,
        "lead_no_thread": no_thread,
        "lead_condescended": condescended,
        "lead_overcompressed": overcompressed,
        "lead_fog": fog,
        "lead_recheck": recheck,
        "lead_no_throughline": no_tl,
        "lead_and_then": and_then,
        "lead_rambly": rambly,
        "lead_paragraph_judgments": lead_paras or [],
        "body_paragraph_judgments": body_paras or [],
        "section_coda_judgments": sec_codas or [],
        "section_flow_judgments": sec_flows or [],
        "section_mind_judgments": sec_minds or [],
    }


class TestDecisionTable(unittest.TestCase):
    def test_row_skip_non_prose_class(self):
        for cls in ("NA", "STUB"):
            res = rll.decide_reading_level(_facts(article_class=cls), _judgments(lead=4.0, body=4.0))
            self.assertEqual(res.exit, "skip")
            self.assertEqual(res.rule_fired, "skip_non_prose_class")
            self.assertIsNone(res.finding)

    def test_row_skip_meta_filename_and_short(self):
        self.assertEqual(
            rll.decide_reading_level(_facts(file_name="Glossary.md"), _judgments()).rule_fired,
            "skip_non_prose_class",
        )
        self.assertEqual(
            rll.decide_reading_level(_facts(lead_words=20), _judgments()).rule_fired,
            "skip_too_short",
        )
        self.assertEqual(
            rll.decide_reading_level(_facts(), None).rule_fired,
            "skip_no_judgments",
        )

    def test_smooth_monotonic_one_tier_ramp_passes(self):
        facts = _facts(
            sections=_sections(
                ("History", 25),
                ("Mechanism", 50),
                ("Pathway kinetics", 90),
                ("Quantitative model", 130),
            )
        )
        res = rll.decide_reading_level(
            facts,
            _judgments(lead=1.2, sections=[2.0, 3.0, 4.0, 4.8]),
        )
        self.assertEqual(res.exit, "pass")
        self.assertEqual(res.rule_fired, "pass")
        self.assertEqual(res.findings, ())

    def test_late_undergrad_to_early_postdoc_passes(self):
        facts = _facts(sections=_sections(("Framework", 30), ("Formal derivation", 80)))
        res = rll.decide_reading_level(
            facts,
            _judgments(lead=4.0, sections=[4.9, 5.8], overwhelmed=0.2),
        )
        self.assertEqual(res.exit, "pass")

    def test_easy_history_at_end_fails_monotonic_order_with_reorder_fix(self):
        facts = _facts(
            sections=_sections(
                ("Overview", 25),
                ("Quantitative model", 60),
                ("History", 110),
            )
        )
        res = rll.decide_reading_level(
            facts,
            _judgments(lead=2.0, sections=[3.0, 5.0, 2.5]),
            rel_path="content/wiki/sr.md",
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_section_order_drop")
        self.assertEqual(res.finding["rule"], "section-complexity-order")
        self.assertEqual(res.finding["line"], 110)
        self.assertIn("Reorder 'History' earlier", res.finding["message"])
        self.assertIn("do NOT artificially inflate", res.finding["message"])

    def test_attractor_mind_state_axes_and_flips(self):
        cases = (
            # (kw, block_val, warn_val, pass_val, expected_rule, expected_code, cls)
            ("condescended", 0.44, 0.39, 0.34, "fail_lead_condescending", "lead-condescending-tone", "B"),
            ("overwhelmed", 0.78, 0.72, 0.64, "fail_lead_infodump", "lead-infodump-overwhelm", "B"),
            ("no_thread", 0.68, 0.55, 0.45, "fail_lead_fact_recital", "lead-fact-recital", "B"),
            ("overcompressed", 0.52, 0.35, 0.25, "fail_lead_overcompressed", "lead-overcompressed", "B"),
            ("fog", 0.57, 0.50, 0.40, "fail_lead_foggy", "lead-foggy", "B"),
            ("recheck", 0.90, 0.84, 0.75, "fail_lead_ambiguous_referent", "lead-ambiguous-referent", "B"),
            ("no_tl", 0.52, 0.40, 0.30, "fail_lead_no_throughline", "lead-no-throughline", "B"),
            ("and_then", 0.92, 0.87, 0.80, "fail_lead_and_then", "lead-and-then-chain", "INTRO"),
            ("rambly", 0.78, 0.70, 0.60, "fail_lead_rambly", "lead-rambly", "B"),
        )
        for kw, hi, mid, lo, expected_rule, expected_code, cls in cases:
            res_fail = rll.decide_reading_level(_facts(article_class=cls), _judgments(**{kw: hi}), rel_path="x.md")
            self.assertEqual(res_fail.exit, "fail", kw)
            self.assertEqual(res_fail.rule_fired, expected_rule, kw)
            self.assertEqual(res_fail.finding["rule"], expected_code, kw)
            self.assertEqual(res_fail.finding["severity"], "error", kw)

            res_warn = rll.decide_reading_level(_facts(article_class=cls), _judgments(**{kw: mid}), rel_path="x.md")
            self.assertEqual(res_warn.exit, "warn", kw)
            self.assertEqual(res_warn.rule_fired, expected_rule, kw)
            self.assertEqual(res_warn.finding["rule"], expected_code, kw)
            self.assertEqual(res_warn.finding["severity"], "warning", kw)

            res_pass = rll.decide_reading_level(_facts(article_class=cls), _judgments(**{kw: lo}), rel_path="x.md")
            self.assertEqual(res_pass.exit, "pass", kw)

        # Archetype profile routing is explicit and exhaustive.
        self.assertEqual(rll.resolve_archetype(_facts(article_class="INTRO")).name, "intro_pathway")
        self.assertEqual(rll.resolve_archetype(_facts(article_class="LIST")).name, "list_reference")
        self.assertEqual(rll.resolve_archetype(_facts(article_class="B", categories=["category/researchers"])).name, "bio_or_fiction")
        self.assertEqual(rll.resolve_archetype(_facts(article_class="C", categories=["category/fiction"])).name, "bio_or_fiction")
        self.assertEqual(rll.resolve_archetype(_facts(article_class="B")).name, "article_prose")
        self.assertEqual(rll.resolve_archetype(_facts(article_class="FI")).name, "skip")
        self.assertEqual(rll.resolve_archetype(_facts(file_name="Glossary.md")).name, "skip")
        self.assertTrue(rll.ARCHETYPE_PROFILES["intro_pathway"].check_and_then)
        self.assertFalse(rll.ARCHETYPE_PROFILES["intro_pathway"].check_reading_ramp)
        self.assertFalse(rll.ARCHETYPE_PROFILES["article_prose"].check_and_then)
        self.assertTrue(rll.ARCHETYPE_PROFILES["article_prose"].check_reading_ramp)
        self.assertFalse(rll.ARCHETYPE_PROFILES["bio_or_fiction"].check_mechanism_thread)

        # General wiki articles skip `and_then`, and INTRO articles skip B-1336 reading-level gaps.
        gen_and_then = rll.decide_reading_level(_facts(article_class="B"), _judgments(and_then=0.95))
        self.assertEqual(gen_and_then.exit, "pass")
        intro_gap_skip = rll.decide_reading_level(_facts(article_class="INTRO"), _judgments(lead=4.5, sections=[3.0, 2.0]))
        self.assertEqual(intro_gap_skip.exit, "pass")
        intro_no_lead = rll.decide_reading_level(
            _facts(article_class="INTRO", lead_words=0, lead_text=""),
            _judgments(
                fog=0.95,
                and_then=0.95,
                sec_flows=[{"line": 20, "heading": "Chapter 1: Setup", "no_throughline": 0.1, "and_then": 0.92, "rambly": 0.1}],
            ),
            rel_path="intro.md",
        )
        self.assertEqual(intro_no_lead.exit, "fail")
        self.assertEqual([(f["rule"], f["line"]) for f in intro_no_lead.findings], [("section-and-then-chain", 20)])

        # Whole-body mind states run on H2 sections (including lead-free INTRO) and long body paragraphs.
        intro_body_mind = rll.decide_reading_level(
            _facts(article_class="INTRO", lead_words=0, lead_text=""),
            _judgments(
                body_paras=[{"line": 55, "overwhelmed": 0.1, "overcompressed": 0.55, "fog": 0.1, "drift": 0.1, "recheck": 0.1}],
                sec_minds=[{
                    "line": 20, "heading": "Chapter 1: Setup",
                    "overwhelmed": 0.84, "condescended": 0.45,
                    "fog": 0.58, "recheck": 0.95, "no_thread": 0.68,
                }],
            ),
            rel_path="intro.md",
        )
        self.assertEqual(
            {(f["rule"], f["line"]) for f in intro_body_mind.findings},
            {
                ("paragraph-overcompressed", 55),
                ("section-infodump-overwhelm", 20),
                ("section-condescending-tone", 20),
                ("section-foggy", 20),
                ("section-ambiguous-referent", 20),
                ("section-fact-recital", 20),
            },
        )
        bio_body_mind = rll.decide_reading_level(
            _facts(categories=["category/researchers"]),
            _judgments(
                sec_minds=[{
                    "line": 20, "heading": "History",
                    "overwhelmed": 0.1, "overcompressed": 0.1, "condescended": 0.1,
                    "fog": 0.58, "recheck": 0.1, "no_thread": 0.90,
                }],
            ),
        )
        self.assertEqual([f["rule"] for f in bio_body_mind.findings], ["section-foggy"])

    def test_orthogonal_bad_attractors_can_fire_together(self):
        res = rll.decide_reading_level(_facts(), _judgments(overwhelmed=0.95, no_thread=0.92, overcompressed=0.60))
        rules = {f["rule"] for f in res.findings}
        self.assertEqual(rules, {"lead-infodump-overwhelm", "lead-fact-recital", "lead-overcompressed"})

    def test_jarring_lead_to_first_section_cliff_and_above_body_fail(self):
        res = rll.decide_reading_level(_facts(), _judgments(lead=1.2, sections=[4.2, 4.8]))
        self.assertEqual(res.rule_fired, "fail_lead_complexity_cliff")

        res2 = rll.decide_reading_level(_facts(), _judgments(lead=4.5, sections=[3.2, 3.8]))
        self.assertEqual(res2.rule_fired, "fail_lead_above_body")

    def test_easy_body_floor_skips_forced_gap_but_flags_above_body(self):
        easy_ok = rll.decide_reading_level(
            _facts(sections=_sections(("Overview", 30))),
            _judgments(lead=2.24, sections=[2.52]),
        )
        self.assertEqual(easy_ok.exit, "pass")
        self.assertEqual(easy_ok.rule_fired, "pass_accessible_body")

        easy_bad = rll.decide_reading_level(
            _facts(sections=_sections(("Overview", 30))),
            _judgments(lead=2.80, sections=[2.52]),
        )
        self.assertEqual(easy_bad.exit, "fail")
        self.assertEqual(easy_bad.rule_fired, "fail_lead_above_body")

    def test_list_mode_passes_and_catches_infodump(self):
        list_facts = _facts(article_class="List", sections=[])
        res_ok = rll.decide_reading_level(
            list_facts, _judgments(lead=3.2, body=4.1, sections=[], overwhelmed=0.2)
        )
        self.assertEqual(res_ok.exit, "pass")

        res_bad = rll.decide_reading_level(
            list_facts, _judgments(lead=3.2, body=4.1, sections=[], overwhelmed=0.88)
        )
        self.assertEqual(res_bad.exit, "fail")
        self.assertEqual(res_bad.rule_fired, "fail_lead_infodump")

    def test_paragraph_mind_states_and_non_mechanism_skip(self):
        res_lp = rll.decide_reading_level(
            _facts(),
            _judgments(
                lead_paras=[{"line": 21, "overwhelmed": 0.90, "overcompressed": 0.55, "fog": 0.84, "drift": 0.88, "recheck": 0.82}],
                sec_codas=[{"line": 94, "heading": "Summary", "drift": 0.81}],
            ),
            rel_path="y.md",
        )
        self.assertEqual(res_lp.exit, "fail")
        rules = {(f["rule"], f["line"]) for f in res_lp.findings}
        self.assertIn(("paragraph-infodump-overwhelm", 21), rules)
        self.assertIn(("paragraph-overcompressed", 21), rules)
        self.assertIn(("paragraph-lose-referent", 21), rules)
        self.assertIn(("paragraph-ambiguous-referent", 21), rules)
        self.assertIn(("paragraph-low-value-coda", 21), rules)
        self.assertIn(("paragraph-low-value-coda", 94), rules)

        res_sf_gen = rll.decide_reading_level(
            _facts(article_class="B"),
            _judgments(
                sec_flows=[
                    {"line": 70, "heading": "Mechanism", "no_throughline": 0.58, "and_then": 0.92, "rambly": 0.78},
                    {"line": 12, "heading": "History", "no_throughline": 0.90, "and_then": 0.95, "rambly": 0.90},
                ]
            ),
            rel_path="y.md",
        )
        self.assertEqual(
            {(f["rule"], f["line"]) for f in res_sf_gen.findings},
            {("section-no-throughline", 70), ("section-rambly", 70)},
        )

        res_sf_intro = rll.decide_reading_level(
            _facts(article_class="INTRO"),
            _judgments(
                sec_flows=[
                    {"line": 70, "heading": "Mechanism", "no_throughline": 0.58, "and_then": 0.92, "rambly": 0.78},
                ]
            ),
            rel_path="y.md",
        )
        self.assertEqual(
            {(f["rule"], f["line"]) for f in res_sf_intro.findings},
            {("section-no-throughline", 70), ("section-and-then-chain", 70), ("section-rambly", 70)},
        )

        # Bios/fiction skip no_thread & drift while keeping fog/overwhelmed/overcompressed/condescended live.
        bio_ok = rll.decide_reading_level(
            _facts(categories=["category/researchers"]),
            _judgments(
                no_thread=0.90,
                lead_paras=[{"line": 12, "overwhelmed": 0.1, "fog": 0.1, "drift": 0.90, "recheck": 0.1}],
                sec_codas=[{"line": 40, "heading": "Bio", "drift": 0.90}],
            ),
        )
        self.assertEqual(bio_ok.exit, "pass")

        bio_fog = rll.decide_reading_level(
            _facts(categories=["category/researchers"]),
            _judgments(fog=0.85),
        )
        self.assertEqual(bio_fog.exit, "fail")
        self.assertEqual(bio_fog.rule_fired, "fail_lead_foggy")

    def test_minor_lead_gap_grace_warns_without_failing(self):
        # span = 3.06 - 2.67 = 0.39 (within 0.15 jitter grace below MIN_SPAN=0.50) -> warn
        res_warn = rll.decide_reading_level(
            _facts(),
            _judgments(lead=2.67, sections=[2.70, 3.06]),
            rel_path="x.md",
        )
        self.assertEqual(res_warn.exit, "warn")
        self.assertEqual(res_warn.finding["severity"], "warning")
        # span = 3.06 - 2.85 = 0.21 (> 0.15 past cap) -> fail
        res_fail = rll.decide_reading_level(
            _facts(),
            _judgments(lead=2.85, sections=[2.90, 3.06]),
            rel_path="x.md",
        )
        self.assertEqual(res_fail.exit, "fail")
        self.assertEqual(res_fail.finding["severity"], "error")


class TestSectionExtractionAndCache(unittest.TestCase):
    def test_extracts_sections_stops_at_related_and_caches_by_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            art = root / "content" / "wiki" / "sasp.md"
            art.parent.mkdir(parents=True)
            lead = " ".join(["Cells release signaling molecules during stress."] * 12)
            sec1 = " ".join(["Early observational studies documented secreted factors in culture."] * 10)
            sec2 = " ".join(["NF-kB and cGAS-STING drive transcriptional activation of cytokines."] * 10)
            art.write_text(
                f"---\ntitle: SASP\nclass: B\n---\n# SASP\n\n{lead}\n\n"
                f"## History\n\n{sec1}\n\n## Mechanism\n\n{sec2}\n\n"
                f"## Related\n\n" + ("Related bullet explanation line here. " * 10) + "\n",
                encoding="utf-8",
            )

            facts = rll.extract_lead_and_body(art)
            self.assertEqual([s["heading"] for s in facts["sections"]], ["History", "Mechanism"])

            calls = []

            def stub_judge(state, questions):
                calls.append((state, questions))
                ans = {}
                for qid, q in questions.items():
                    if q["type"] == "score":
                        if qid.startswith("lead_lucid_"):
                            ans[qid] = {"score": 3.5}
                        elif qid.endswith("_0"):
                            ans[qid] = {"score": 2.2}
                        elif qid.endswith("_1"):
                            ans[qid] = {"score": 3.8}
                        else:
                            ans[qid] = {"score": 1.6}
                    else:
                        ans[qid] = {"noul": 0.1}
                return {"ok": True, "answers": ans}

            cache_file = root / "cache.json"
            m1, f1, w1 = rll.evaluate_files([art], repo_root=root, judge_fn=stub_judge, cache_path=cache_file)
            self.assertEqual(w1, [])
            self.assertEqual(f1, [])
            self.assertEqual(len(calls), 3)
            self.assertIn("overwhelming dump of names or facts", calls[0][1]["lead_overwhelmed_0"]["instructions"])
            self.assertIn("overcompressed", calls[0][1]["lead_overcompressed_0"]["instructions"])
            self.assertIn("condescended to", calls[0][1]["lead_condescended_0"]["instructions"])
            self.assertIn("no thread showing why one leads to the next", calls[0][1]["lead_no_thread_0"]["instructions"])
            self.assertIn("through-line", calls[0][1]["lead_no_tl_0"]["instructions"])
            self.assertNotIn("lead_and_then_0", calls[0][1])
            self.assertIn("rambly", calls[0][1]["lead_rambly_0"]["instructions"])
            self.assertIn("overcompressed", calls[2][1]["lp_ovcmp_0_0"]["instructions"])
            self.assertNotIn("lead_cya_0", calls[0][1])
            self.assertNotIn("lead_down_0", calls[0][1])
            self.assertNotIn("lead_dry_0", calls[0][1])
            self.assertNotIn("lead_bounce_0", calls[0][1])
            self.assertEqual(m1["content/wiki/sasp.md"]["lead_lucid"], 3.5)

            m2, f2, _ = rll.evaluate_files([art], repo_root=root, judge_fn=stub_judge, cache_path=cache_file)
            self.assertEqual(len(calls), 3)
            self.assertEqual(m1, m2)
            self.assertEqual(f2, [])

    def test_table_legend_skipped_and_defined_terms_hashed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            wiki = root / "content" / "wiki"
            wiki.mkdir(parents=True)
            (wiki / "Glossary.md").write_text("**Oncogene**\nMutated growth gene.\n", encoding="utf-8")
            art = wiki / "sample.md"
            art.write_text(
                "---\ntitle: Sample\nclass: B\n---\n# Sample\n\n"
                "Cells carrying [[senolytics|senolytics]] or oncogenes respond to damage.\n\n"
                "## Results\n\n"
                + ("Experimental prose explains the measured outcome clearly. " * 8)
                + "\n\nThe typical miss is shown in the comparison table below across every mortality model tested on American men.\n\n"
                + "| A | B |\n| --- | --- |\n| 1 | 2 |\n",
                encoding="utf-8",
            )
            gloss = rll.load_glossary_terms(wiki / "Glossary.md")
            facts = rll.extract_lead_and_body(art, glossary_terms=gloss)
            self.assertEqual(facts["defined_via_link_or_glossary"], ["Oncogene", "senolytics"])
            self.assertTrue(facts["sections"][0]["last_before_table"])
            self.assertNotEqual(
                rll.content_cache_key("a", "b", [], ["Oncogene"]),
                rll.content_cache_key("a", "b", [], []),
            )


if __name__ == "__main__":
    unittest.main()
