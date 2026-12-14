#!/usr/bin/env python3
"""Unit tests for `_reading_level_lint.py` with a stubbed System One judge.

Tests every decision-table row, threshold flip sensitivity, trace completeness,
batching, and content-hash caching without making live network calls.
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

LIB_DIR = Path(__file__).resolve().parent
if str(LIB_DIR) not in sys.path:
    sys.path.insert(0, str(LIB_DIR))

import _reading_level_lint as rll


def _facts(**overrides):
    base = {
        "file_name": "example.md",
        "article_class": "B",
        "lead_line": 12,
        "lead_text": "word " * 80,
        "body_text": "word " * 300,
        "lead_words": 80,
        "body_words": 300,
    }
    base.update(overrides)
    return base


def _judgments(lead=2.0, body=4.0, jargon=0.2):
    return {
        "lead_level": lead,
        "body_level": body,
        "lead_unexplained_jargon": jargon,
    }


class TestDecisionTable(unittest.TestCase):
    def test_row_skip_non_prose_class(self):
        # List/FL are evaluated in List mode (table cells feed the body
        # passage), so only NA/STUB still skip wholesale.
        for cls in ("NA", "STUB"):
            res = rll.decide_reading_level(_facts(article_class=cls), _judgments(lead=4.0, body=4.0))
            self.assertEqual(res.exit, "skip")
            self.assertEqual(res.rule_fired, "skip_non_prose_class")
            self.assertIsNone(res.finding)

    def test_list_mode_relaxed_gap_passes(self):
        res = rll.decide_reading_level(
            _facts(article_class="List"), _judgments(lead=3.25, body=4.17, jargon=0.2)
        )
        self.assertEqual(res.exit, "pass")

    def test_list_mode_still_fails_jargon_wall(self):
        res = rll.decide_reading_level(
            _facts(article_class="List"), _judgments(lead=3.25, body=4.17, jargon=0.79)
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_lead_jargon_wall")

    def test_row_skip_meta_filename(self):
        res = rll.decide_reading_level(_facts(file_name="Glossary.md"), _judgments(lead=4.0, body=4.0))
        self.assertEqual(res.exit, "skip")
        self.assertEqual(res.rule_fired, "skip_non_prose_class")

    def test_row_skip_too_short(self):
        res = rll.decide_reading_level(_facts(lead_words=20), _judgments(lead=4.0, body=4.0))
        self.assertEqual(res.exit, "skip")
        self.assertEqual(res.rule_fired, "skip_too_short")

        res2 = rll.decide_reading_level(_facts(body_words=80), _judgments(lead=4.0, body=4.0))
        self.assertEqual(res2.exit, "skip")
        self.assertEqual(res2.rule_fired, "skip_too_short")

    def test_row_skip_no_judgments(self):
        res = rll.decide_reading_level(_facts(), None)
        self.assertEqual(res.exit, "skip")
        self.assertEqual(res.rule_fired, "skip_no_judgments")

    def test_row_pass_accessible_body(self):
        res = rll.decide_reading_level(_facts(), _judgments(lead=1.9, body=2.1, jargon=0.1))
        self.assertEqual(res.exit, "pass")
        self.assertEqual(res.rule_fired, "pass_accessible_body")
        self.assertIsNone(res.finding)

    def test_row_fail_lead_above_body(self):
        res = rll.decide_reading_level(
            _facts(), _judgments(lead=2.5, body=2.0, jargon=0.2), rel_path="content/wiki/x.md"
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_lead_above_body")
        self.assertEqual(res.finding["rule"], "lead-reading-level-gap")
        self.assertEqual(res.finding["line"], 12)

    def test_row_fail_reading_level_gap(self):
        # Postgrad body (4.2) with undergrad lead (3.1) -> gap 1.1 < MIN_GAP (1.6)
        res = rll.decide_reading_level(
            _facts(), _judgments(lead=3.1, body=4.2, jargon=0.4), rel_path="content/wiki/x.md"
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_reading_level_gap")
        self.assertEqual(res.finding["rule"], "lead-reading-level-gap")

    def test_row_fail_lead_jargon_wall(self):
        # Gap passes MIN_GAP (4.4 - 2.6 = 1.8 >= 1.6), but < TARGET_GAP (2.0), lead >= 2.3, jargon >= 0.70
        res = rll.decide_reading_level(
            _facts(), _judgments(lead=2.6, body=4.4, jargon=0.75), rel_path="content/wiki/x.md"
        )
        self.assertEqual(res.exit, "fail")
        self.assertEqual(res.rule_fired, "fail_lead_jargon_wall")
        self.assertEqual(res.finding["rule"], "lead-jargon-wall")

    def test_row_otherwise_pass(self):
        # Postgrad body (4.2) with high-school lead (2.1) -> gap 2.1 >= 2.0, low jargon
        res = rll.decide_reading_level(_facts(), _judgments(lead=2.1, body=4.2, jargon=0.2))
        self.assertEqual(res.exit, "pass")
        self.assertEqual(res.rule_fired, "pass")
        self.assertIsNone(res.finding)
        self.assertEqual(len(res.trace["judgments"]), 3)


class TestThresholdFlips(unittest.TestCase):
    def test_flip_across_min_gap(self):
        # body=4.0 -> target_lead_max = 4.0 - 1.55 = 2.45
        below = rll.decide_reading_level(_facts(), _judgments(lead=2.44, body=4.0, jargon=0.2))
        above = rll.decide_reading_level(_facts(), _judgments(lead=2.46, body=4.0, jargon=0.2))
        self.assertEqual(below.exit, "pass")
        self.assertEqual(above.exit, "fail")
        self.assertEqual(above.rule_fired, "fail_reading_level_gap")

    def test_flip_across_lead_floor(self):
        # body=3.0 -> body - MIN_GAP = 1.45 < LEAD_FLOOR (2.25) -> cap clamped at 2.25
        below = rll.decide_reading_level(_facts(), _judgments(lead=2.24, body=3.0, jargon=0.2))
        above = rll.decide_reading_level(_facts(), _judgments(lead=2.26, body=3.0, jargon=0.2))
        self.assertEqual(below.exit, "pass")
        self.assertEqual(above.exit, "fail")
        self.assertEqual(above.rule_fired, "fail_reading_level_gap")

    def test_flip_across_jargon_threshold(self):
        # body=4.4, lead=2.6 (gap=1.8: passes MIN_GAP 1.55, below TARGET_GAP 2.0)
        below = rll.decide_reading_level(_facts(), _judgments(lead=2.6, body=4.4, jargon=0.69))
        above = rll.decide_reading_level(_facts(), _judgments(lead=2.6, body=4.4, jargon=0.71))
        self.assertEqual(below.exit, "pass")
        self.assertEqual(above.exit, "fail")
        self.assertEqual(above.rule_fired, "fail_lead_jargon_wall")

    def test_flip_across_body_floor(self):
        # lead=2.3: if body=2.25 (< BODY_FLOOR 2.30), pass_accessible_body; if body=2.35, cap=2.25 -> fail
        accessible = rll.decide_reading_level(_facts(), _judgments(lead=2.3, body=2.25, jargon=0.2))
        harder_body = rll.decide_reading_level(_facts(), _judgments(lead=2.3, body=2.35, jargon=0.2))
        self.assertEqual(accessible.exit, "pass")
        self.assertEqual(accessible.rule_fired, "pass_accessible_body")
        self.assertEqual(harder_body.exit, "fail")
        self.assertEqual(harder_body.rule_fired, "fail_reading_level_gap")


class TestBatchingAndCache(unittest.TestCase):
    def test_cache_hits_and_invalidation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            wiki = root / "content" / "wiki"
            wiki.mkdir(parents=True)
            cache_file = root / "cache.json"

            art = wiki / "sample.md"
            lead = " ".join(["plain"] * 50)
            body = " ".join(["technical"] * 180)
            art.write_text(f"---\nclass: B\n---\n# Sample\n\n{lead}\n\n## Mechanism\n\n{body}\n", encoding="utf-8")

            calls = []

            def stub_judge(state, questions):
                calls.append((len(state), sorted(questions.keys())))
                answers = {}
                for qid, q in questions.items():
                    if q["type"] == "score":
                        answers[qid] = {"score": 2.0 if "lead_" in qid else 4.2}
                    else:
                        answers[qid] = {"noul": 0.15}
                return {"ok": True, "answers": answers}

            # First call invokes judge twice (lead batch + body batch)
            m1, f1, w1 = rll.evaluate_files([art], repo_root=root, judge_fn=stub_judge, cache_path=cache_file)
            self.assertEqual(len(calls), 2)
            self.assertEqual(f1, [])
            self.assertEqual(w1, [])
            self.assertAlmostEqual(m1["content/wiki/sample.md"]["reading_level_gap"], 2.2)

            # Second call hits content-hash cache -> 0 new judge calls
            m2, f2, _ = rll.evaluate_files([art], repo_root=root, judge_fn=stub_judge, cache_path=cache_file)
            self.assertEqual(len(calls), 2)
            self.assertEqual(f2, [])
            self.assertEqual(m2["content/wiki/sample.md"]["reading_level_rule"], "pass")

            # Editing lead invalidates cache -> 2 new judge calls
            art.write_text(f"---\nclass: B\n---\n# Sample\n\n{lead} extra\n\n## Mechanism\n\n{body}\n", encoding="utf-8")
            rll.evaluate_files([art], repo_root=root, judge_fn=stub_judge, cache_path=cache_file)
            self.assertEqual(len(calls), 4)


class TestListModeTableExtraction(unittest.TestCase):
    def test_table_cells_feed_body_not_lead(self):
        with tempfile.TemporaryDirectory() as tmp:
            art = Path(tmp) / "Sample list.md"
            lead = " ".join(["plainleadword"] * 50)
            cell = " ".join(["celltechnicalword"] * 20)
            art.write_text(
                "---\nclass: List\n---\n# Sample list\n\n"
                f"{lead}\n\n"
                "| Name | Observation | Which models are ruled out |\n"
                "| --- | --- | --- |\n"
                f"| Row one | {cell} | Excludes models that assume a constant annual rate everywhere |\n\n"
                "## References\n\n[^1]: Some reference with many words here now.\n",
                encoding="utf-8",
            )
            facts = rll.extract_lead_and_body(art)
            self.assertEqual(facts["article_class"], "LIST")
            self.assertNotIn("celltechnicalword", facts["lead_text"])
            self.assertIn("celltechnicalword", facts["body_text"])
            self.assertGreaterEqual(facts["body_words"], 20)


if __name__ == "__main__":
    unittest.main()
