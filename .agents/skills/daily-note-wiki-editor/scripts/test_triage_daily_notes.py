"""Unit tests for the multi-route daily-note triage scanner and ledger."""

from __future__ import annotations

import argparse
import json
import tempfile
import unittest
from pathlib import Path

import triage_daily_notes as tdn


class TriageDailyNotesTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        (self.root / "content" / "wiki").mkdir(parents=True)
        (self.root / "content" / "wiki" / "p53.md").write_text(
            "---\ntitle: TP53\nclass: C\n---\nTP53 is a tumor suppressor.\n",
            encoding="utf-8",
        )
        self.ledger = self.root / "state" / "intake_ledger.json"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_card_subheadings_group_under_parent_section(self) -> None:
        raw = (
            "## Section 1: Replication Fidelity\n\n"
            "### Card 1 — Fidelity tiers `[Masked-Column Table]`\n"
            "Prompt: Fill in {{c1::10^-5}}.\n\n"
            "### Card 2 — Hydrolytic lesions `[Masked-Column Table]`\n"
            "Prompt: Name {{c1::uracil}}.\n\n"
            "## Section 2: Excision Repair\n\n"
            "### Card 3 — BER\n"
            "Prompt: {{c1::UNG}}.\n"
        )
        secs = tdn.split_sections(raw)
        self.assertEqual(len(secs), 2)
        self.assertEqual(secs[0]["heading"], "Section 1: Replication Fidelity")
        self.assertEqual(secs[0]["card_count"], 2)
        self.assertIn("anki", secs[0]["suggested_routes"])
        self.assertEqual(secs[1]["heading"], "Section 2: Excision Repair")
        self.assertEqual(secs[1]["card_count"], 1)

    def test_range_selectors_resolve_cleanly(self) -> None:
        sections = [{"hash": f"h{i}"} for i in range(1, 7)]
        self.assertEqual(
            tdn.resolve_section_selection(sections, "2-4,6"),
            ["h2", "h3", "h4", "h6"],
        )
        with self.assertRaises(ValueError):
            tdn.resolve_section_selection(sections, "4-2")
        with self.assertRaises(ValueError):
            tdn.resolve_section_selection(sections, "1-9")

    def test_multi_route_section_and_filtered_scans(self) -> None:
        note = self.root / "content" / "2026-12-04.md"
        note.write_text(
            "new anki deck: PPI methods\n\n"
            "### Module 1: Co-IP\n**Card 1** `[Chunked Stages]`\n\n"
            "### Module 6: Evidentiary Scope\nTP53 assay comparison.\n",
            encoding="utf-8",
        )
        # Route sections 1-2 to anki:queued; section 3 to BOTH wiki:done and anki:queued
        self.assertEqual(
            tdn.apply_route(
                self.root, self.ledger, "2026-12-04", "1-3", "anki", "queued",
                "Biology::PPI Methods - Postgrad", "Queued for building+QC"
            ),
            0,
        )
        self.assertEqual(
            tdn.apply_route(
                self.root, self.ledger, "2026-12-04", "3", "wiki", "done",
                "wiki/Epistemic taxonomy.md", "Integrated scope matrix"
            ),
            0,
        )

        wiki_entries = tdn.load_wiki_index(self.root / "content" / "wiki")
        ledger = tdn.load_ledger(self.ledger)
        info = tdn.analyze_daily_note(note, wiki_entries, ledger)

        self.assertEqual(info["sections_unrouted"], 0)
        self.assertEqual(info["open_by_route"], {"anki": 3})
        self.assertEqual(info["done_by_route"], {"wiki": 1})

        # scan --route wiki should NOT surface this note (no unrouted, no open wiki)
        wiki_args = argparse.Namespace(all=False, unrouted=False, route="wiki", status="open")
        self.assertFalse(tdn.note_matches_scan_filter(info, wiki_args))

        # scan --route anki SHOULD surface this note
        anki_args = argparse.Namespace(all=False, unrouted=False, route="anki", status="open")
        self.assertTrue(tdn.note_matches_scan_filter(info, anki_args))

        # scan --unrouted should NOT surface this note
        unrouted_args = argparse.Namespace(all=False, unrouted=True, route=None, status="open")
        self.assertFalse(tdn.note_matches_scan_filter(info, unrouted_args))

    def test_v1_ledger_backward_compatibility(self) -> None:
        note = self.root / "content" / "2026-11-01.md"
        text = "TP53 note text."
        note.write_text(text, encoding="utf-8")
        h = tdn.sha256_text(text)
        self.ledger.parent.mkdir(parents=True, exist_ok=True)
        self.ledger.write_text(
            json.dumps(
                {
                    "version": 1,
                    "processed_notes": {
                        "2026-11-01": {
                            "file_hash": h,
                            "section_hashes": [h],
                            "processed_at": "2026-11-20T00:00:00+00:00",
                            "targets_touched": ["wiki/p53.md"],
                            "notes": "legacy v1",
                        }
                    },
                }
            ),
            encoding="utf-8",
        )
        wiki_entries = tdn.load_wiki_index(self.root / "content" / "wiki")
        info = tdn.analyze_daily_note(note, wiki_entries, tdn.load_ledger(self.ledger))
        self.assertEqual(info["status"], "complete")
        self.assertEqual(info["sections_unrouted"], 0)
        self.assertEqual(info["done_by_route"], {"wiki": 1})


if __name__ == "__main__":
    unittest.main()
