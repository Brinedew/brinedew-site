#!/usr/bin/env python3
"""Automatic provenance tests blocking synthetic Jev calibration controls."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

LIB_DIR = Path(__file__).resolve().parent
if str(LIB_DIR) not in sys.path:
    sys.path.insert(0, str(LIB_DIR))

import jev_calibration as jc


def _valid_url_entry(text: str = "Real published blog text captured verbatim from an actual article.") -> dict:
    return {
        "id": "real_url_sample",
        "text": text,
        "control_role": "good_dry",
        "expected_behavior": "low scores on failure probes",
        "source_kind": "url",
        "source_ref": "https://slatestarcodex.com/2017/03/06/antidepressant-pharmacogenomics-much-more-than-you-wanted-to-know/",
        "captured_at": "2026-12-27",
        "sha256": jc.text_sha256(text),
        "label_basis": "Published Scott Alexander essay",
    }


class TestAntiSyntheticControls(unittest.TestCase):
    def test_checked_in_corpus_passes_strict_provenance(self):
        if not jc.DEFAULT_CORPUS_PATH.is_file():
            self.fail(f"Missing real calibration corpus: {jc.DEFAULT_CORPUS_PATH}")
        entries = jc.load_verified_corpus(jc.DEFAULT_CORPUS_PATH)
        self.assertGreaterEqual(len(entries), 8)

    def test_rejects_synthetic_source_kind_and_markers(self):
        bad = _valid_url_entry()
        bad["source_kind"] = "synthetic"
        with self.assertRaisesRegex(ValueError, "invalid source_kind"):
            jc.validate_entry(bad)

        bad2 = _valid_url_entry()
        bad2["label_basis"] = "handwritten example of baby talk"
        with self.assertRaisesRegex(ValueError, "forbidden synthetic marker"):
            jc.validate_entry(bad2)

    def test_rejects_missing_provenance_fields(self):
        bad = _valid_url_entry()
        bad["source_ref"] = ""
        with self.assertRaisesRegex(ValueError, "missing required provenance field"):
            jc.validate_entry(bad)

    def test_rejects_tampered_sha256(self):
        bad = _valid_url_entry()
        bad["text"] = bad["text"] + " Edited."
        with self.assertRaisesRegex(ValueError, "sha256 mismatch"):
            jc.validate_entry(bad)

    def test_rejects_insecure_or_placeholder_urls(self):
        for url in (
            "http://slatestarcodex.com/post",
            "https://example.com/fake-post",
            "https://localhost:8080/page",
        ):
            bad = _valid_url_entry()
            bad["source_ref"] = url
            with self.assertRaises(ValueError, msg=url):
                jc.validate_entry(bad)

    def test_rejects_local_file_mismatch_and_blocks_judge_call(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            real = root / "doc.md"
            real.write_text("Actual sentence inside the local file on disk.", encoding="utf-8")
            fake_text = "Different sentence that never appeared in the file on disk."
            entry = {
                "id": "local_mismatch",
                "text": fake_text,
                "control_role": "bad_fog",
                "expected_behavior": "high fog",
                "source_kind": "local_file",
                "source_ref": "doc.md",
                "captured_at": "2026-12-27",
                "sha256": jc.text_sha256(fake_text),
                "label_basis": "Local file check",
            }
            corpus_path = root / "corpus.json"
            corpus_path.write_text('{"entries": [' + __import__("json").dumps(entry) + "]}", encoding="utf-8")

            called = []

            def fail_if_called(state, qs):
                called.append(True)
                return {"ok": True, "answers": {}}

            with self.assertRaisesRegex(ValueError, "not a verbatim substring"):
                jc.run_calibration(corpus_path, repo_root=root, judge_fn=fail_if_called)
            self.assertEqual(called, [])


if __name__ == "__main__":
    unittest.main()
