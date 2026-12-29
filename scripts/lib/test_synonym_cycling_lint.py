#!/usr/bin/env python3
"""Unit tests for the tightened synonym-cycling and spelling-drift lint rules."""

from __future__ import annotations

import importlib.util
import os
import unittest
from pathlib import Path

os.environ["BRINEDEW_LINT_WIKI_INTERNAL"] = "1"
ENGINE_PATH = Path(__file__).resolve().parent / "_wiki-style-engine.py"
SPEC = importlib.util.spec_from_file_location("wiki_style_engine", ENGINE_PATH)
assert SPEC and SPEC.loader
engine = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(engine)


class TestSynonymCyclingGate(unittest.TestCase):
    def test_old_bypass_ranges_now_fail(self):
        # Previously slipped past MATTR>0.865 and MTLD>165
        f1 = engine.check_synonym_cycling_metric("a.md", 0.860, 156.0, 118.0, 800)
        self.assertIsNotNone(f1)
        self.assertEqual(f1["rule"], "stylometry-synonym-cycling")

        # Low raw MTLD but high non-PROPN content MTLD
        f2 = engine.check_synonym_cycling_metric("b.md", 0.848, 144.0, 132.0, 800)
        self.assertIsNotNone(f2)
        self.assertEqual(f2["rule"], "stylometry-synonym-cycling")

    def test_grounded_articles_pass(self):
        self.assertIsNone(
            engine.check_synonym_cycling_metric("sr.md", 0.843, 114.4, 91.4, 1800)
        )
        self.assertIsNone(
            engine.check_synonym_cycling_metric("peto.md", 0.834, 109.4, 80.3, 2100)
        )
        # Short bio (<200 content tokens) should not fail content-MTLD gate alone
        self.assertIsNone(
            engine.check_synonym_cycling_metric("bio.md", 0.840, 140.0, 145.0, 120)
        )

    def test_adjacent_synonym_pair_detected_same_section_only(self):
        records = [
            (0, 10, {"cellular", "senescence", "arrest"}),
            (0, 11, {"permanent", "halt", "division"}),
            (1, 30, {"paradox", "body", "size"}),
            (2, 50, {"puzzle", "evolution", "cancer"}),
        ]
        findings = engine.find_synonym_pair_findings("test.md", records)
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["rule"], "stylometry-synonym-pair")
        self.assertEqual(findings[0]["line"], 10)
        self.assertIn("arrest", findings[0]["message"])
        self.assertIn("halt", findings[0]["message"])

    def test_quotes_and_glosses_are_stripped(self):
        raw = 'Peto noted "the puzzle" while fibrosis (tissue scarring) limits repair.'
        cleaned = engine.strip_quotes_and_glosses(raw)
        self.assertNotIn("puzzle", cleaned)
        self.assertNotIn("scarring", cleaned)
        self.assertIn("fibrosis", cleaned)

    def test_spelling_drift_catches_uk_us_mix_not_same_locale_inflections(self):
        mixed = [(12, "ageing"), (20, "aging"), (25, "tumour"), (40, "tumors")]
        findings = engine.find_spelling_drift_findings("mix.md", mixed)
        rules = [f["rule"] for f in findings]
        self.assertEqual(rules, ["stylometry-spelling-drift", "stylometry-spelling-drift"])

        same_locale = [(10, "modeled"), (14, "modeling"), (22, "tumour"), (30, "tumours")]
        self.assertEqual(engine.find_spelling_drift_findings("ok.md", same_locale), [])


class TestCrashBlossomAndCompoundGuards(unittest.TestCase):
    def test_garden_path_ambiguities_are_flagged_and_clean_nouns_pass(self):
        import tempfile
        import spacy

        nlp = spacy.load("en_core_web_sm", disable=["ner"])
        with tempfile.TemporaryDirectory() as tmp:
            p_bad = Path(tmp) / "bad.md"
            p_bad.write_text(
                "---\ntitle: Bad\nclass: B\n---\n# Bad\n\n"
                "Short clear introduction sentence with an unambiguous verb sits here.\n\n"
                "## Section\n\n"
                "Human–AI pairs lack any biological germ line across generations.\n"
                "Adult tissue controls suppress mutant cells inside mature organs.\n"
                "Organisms block mutant clones from dividing.\n",
                encoding="utf-8",
            )
            _, bad_findings = engine.analyze_file(nlp, p_bad)
            cb_msgs = [f["message"] for f in bad_findings if f["rule"] == "crash-blossom"]
            self.assertTrue(any("pairs" in m for m in cb_msgs), cb_msgs)
            self.assertTrue(any("controls" in m for m in cb_msgs), cb_msgs)
            self.assertTrue(any("block" in m for m in cb_msgs), cb_msgs)

            p_good = Path(tmp) / "good.md"
            p_good.write_text(
                "---\ntitle: Good\nclass: B\n---\n# Good\n\n"
                "Short clear introduction sentence with an unambiguous verb sits here.\n\n"
                "## Section\n\n"
                "Human–AI partnerships lack any biological germ line across generations.\n"
                "Adult organ barriers suppress mutant cells inside mature organs.\n"
                "Mature mammalian red blood cells eject their nuclei.\n",
                encoding="utf-8",
            )
            _, good_findings = engine.analyze_file(nlp, p_good)
            self.assertFalse(any(f["rule"] == "crash-blossom" for f in good_findings), good_findings)
            self.assertFalse(any(f["rule"] == "pos-adj-pileup" for f in good_findings), good_findings)


if __name__ == "__main__":
    unittest.main()
