#!/usr/bin/env python3
"""Unit tests for the fact-fact-fact cadence / overcompression guard."""

from __future__ import annotations

import importlib.util
import os
import tempfile
import unittest
from pathlib import Path

import spacy

os.environ["BRINEDEW_LINT_WIKI_INTERNAL"] = "1"
ENGINE_PATH = Path(__file__).resolve().parent / "_wiki-style-engine.py"
SPEC = importlib.util.spec_from_file_location("wiki_style_engine", ENGINE_PATH)
assert SPEC and SPEC.loader
engine = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(engine)


class TestFactCadenceGuard(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.nlp = spacy.load("en_core_web_sm", disable=["ner"])

    def _run(self, body: str) -> tuple[dict, list[dict]]:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "intro.md"
            p.write_text(body, encoding="utf-8")
            return engine.analyze_file(self.nlp, p)

    def test_clipped_intro_triggers_blocking_fact_cadence_and_section_warn(self):
        md = (
            "---\ntitle: Test Intro\nclass: Intro\n---\n# Test Intro\n\n"
            "## Chapter 1: Setup\n\n"
            "Liver cells burn fat during fasting. Muscle cells burn glucose after meals. "
            "Damaged cells stop dividing quickly. Repair enzymes fix broken strands. "
            "Severe breaks trigger cell death. Healthy tissue stays intact. "
            "How does the cell switch programs?\n\n"
            "## Chapter 2: Switch\n\n"
            "The switch sits in the nucleus. SIRT1 removes acetyl tags from proteins. "
            "Each cut destroys one NAD+ molecule. Active PPARGC1A builds new mitochondria. "
            "Exercise raises muscle SIRT1 activity. Deacetylated FOXO3 lowers oxidative harm. "
            "RELA drives inflammatory gene output. SIRT1 blocks RELA in fasting liver.\n"
        )
        metrics, findings = self._run(md)
        rules = {(f["rule"], f["severity"]) for f in findings}
        self.assertIn(("stylometry-fact-cadence", "error"), rules, findings)
        self.assertIn(("stylometry-staccato-section", "warning"), rules, findings)
        self.assertIn(("stylometry-staccato-run", "warning"), rules, findings)
        self.assertLess(metrics["prose_avg_sent_len"], 16.5)

    def test_connected_intro_and_bullet_summary_pass_cleanly(self):
        md = (
            "---\ntitle: Clean Intro\nclass: Intro\n---\n# Clean Intro\n\n"
            "## Chapter 1: Contact\n\n"
            "Early in development, a flat sheet of identical cells splits into a salt-and-pepper mosaic "
            "because every cell touching a new neuron stays a supporting cell instead of differentiating too. "
            "When an impermeable barrier separates two neighbors, both cells remain unchanged, which shows "
            "that the signal passes directly across touching membranes rather than diffusing through open space.\n\n"
            "Every cell carries both opposing protein groups alongside its own tissue program:\n\n"
            "- **Sending cell:** active neuronal program. Signals touching neighbors.\n"
            "- **Receiving cell:** suppresses neuronal program. Stays a supporting cell.\n"
            "- **Uncommitted cell:** carries both groups. Awaits membrane contact.\n"
            "- **Blocked cell:** lacks contact. Keeps dividing quietly.\n"
            "- **Damaged cell:** exits cycle. Triggers clearance cues.\n\n"
            "How does direct contact break symmetry between two identical neighbors?\n"
        )
        _, findings = self._run(md)
        self.assertEqual(findings, [])


if __name__ == "__main__":
    unittest.main()
