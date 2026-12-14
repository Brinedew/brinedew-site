#!/usr/bin/env python3
"""Unit tests for `_reading_level_lint.py` (B-1336 monotonic progression, tone, pronouns)."""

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
    jargon=0.2,
    condescending=0.1,
    pronoun=0.1,
):
    return {
        "lead_level": lead,
        "body_level": body,
        "section_levels": sections if sections is not None else [2.8, 3.5],
        "lead_unexplained_jargon": jargon,
        "lead_condescending": condescending,
        "lead_ambiguous_pronoun": pronoun,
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
        # Owner B-1336 example: late high school (1.2) -> early/mid/late undergrad -> early PhD (4.8)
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
        # Owner B-1336 example 2: late undergrad lead (4.0) -> early postdoc end (5.8)
        facts = _facts(sections=_sections(("Framework", 30), ("Formal derivation", 80)))
        res = rll.decide_reading_level(
            facts,
            _judgments(lead=4.0, sections=[4.9, 5.8], jargon=0.3),
        )
        self.assertEqual(res.exit, "pass")

    def test_easy_history_at_end_fails_monotonic_order_with_reorder_fix(self):
        # B-1336 anti-Goodhart case: easy History placed AFTER dense Quantitative model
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

    def test_condescending_baby_talk_lead_fails(self):
        res = rll.decide_reading_level(
            _facts(),
            _judgments(lead=1.5, sections=[2.5, 3.5], condescending=0.82),
            rel_path="content/wiki/sasp.md",
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_lead_condescending")
        self.assertEqual(res.finding["rule"], "lead-condescending-tone")

    def test_ambiguous_pronoun_lead_fails(self):
        res = rll.decide_reading_level(
            _facts(),
            _judgments(lead=2.0, sections=[3.0, 3.8], pronoun=0.78),
            rel_path="content/wiki/sasp.md",
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_lead_ambiguous_pronoun")
        self.assertEqual(res.finding["rule"], "lead-ambiguous-pronoun")

    def test_jarring_lead_to_first_section_cliff_fails(self):
        res = rll.decide_reading_level(
            _facts(),
            _judgments(lead=1.2, sections=[4.2, 4.8]),
            rel_path="content/wiki/cliff.md",
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_lead_complexity_cliff")
        self.assertEqual(res.finding["rule"], "lead-complexity-cliff")

    def test_lead_harder_than_body_fails(self):
        res = rll.decide_reading_level(
            _facts(),
            _judgments(lead=4.5, sections=[3.2, 3.8]),
            rel_path="content/wiki/x.md",
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_lead_above_body")

    def test_list_mode_passes_and_catches_jargon(self):
        list_facts = _facts(article_class="List", sections=[])
        res_ok = rll.decide_reading_level(
            list_facts,
            _judgments(lead=3.2, body=4.1, sections=[], jargon=0.2),
        )
        self.assertEqual(res_ok.exit, "pass")

        res_bad = rll.decide_reading_level(
            list_facts,
            _judgments(lead=3.2, body=4.1, sections=[], jargon=0.80),
        )
        self.assertEqual(res_bad.exit, "fail")
        self.assertEqual(res_bad.rule_fired, "fail_lead_jargon_wall")


class TestSectionExtractionAndCache(unittest.TestCase):
    def test_extracts_sections_and_caches_by_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            art = root / "content" / "wiki" / "sasp.md"
            art.parent.mkdir(parents=True)
            lead = " ".join(["Cells release signaling molecules during stress."] * 12)
            sec1 = " ".join(["Early observational studies documented secreted factors in culture."] * 10)
            sec2 = " ".join(["NF-kB and cGAS-STING drive transcriptional activation of cytokines."] * 10)
            art.write_text(
                f"---\ntitle: SASP\nclass: B\n---\n# SASP\n\n{lead}\n\n"
                f"## History\n\n{sec1}\n\n## Mechanism\n\n{sec2}\n\n## References\n\n[^1]: Foo.\n",
                encoding="utf-8",
            )

            facts = rll.extract_lead_and_body(art)
            self.assertEqual([s["heading"] for s in facts["sections"]], ["History", "Mechanism"])

            calls = []

            def stub_judge(state, questions):
                calls.append(set(questions.keys()))
                ans = {}
                for qid, q in questions.items():
                    if q["type"] == "score":
                        if qid.endswith("_0"):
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
            self.assertEqual(len(calls), 2)
            self.assertEqual(m1["content/wiki/sasp.md"]["section_reading_levels"], [2.2, 3.8])

            # Second run hits cache (0 judge calls)
            m2, f2, _ = rll.evaluate_files([art], repo_root=root, judge_fn=stub_judge, cache_path=cache_file)
            self.assertEqual(len(calls), 2)
            self.assertEqual(m1, m2)
            self.assertEqual(f2, [])


if __name__ == "__main__":
    unittest.main()
