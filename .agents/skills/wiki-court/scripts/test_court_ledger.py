import tempfile
import unittest
from pathlib import Path
import sys

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import court_ledger


class TestCourtLedger(unittest.TestCase):
    def test_integral_escalation_and_circuit_breaker_on_persistent_s0(self):
        ledger = court_ledger.new_ledger("Test Page", "test-page", "GA")

        # Round 1: raises S0 defect D1 surgically + S2 defect D2
        r1 = court_ledger.apply_ledger_update(
            ledger,
            {
                "open_defects": [
                    {
                        "id": "D1",
                        "severity": "S0",
                        "summary": "Missing primary validation of threshold claim",
                        "remedy_level": "surgical",
                    },
                    {
                        "id": "D2",
                        "severity": "S2",
                        "summary": "Minor label punctuation nit",
                        "remedy_level": "surgical",
                    },
                ],
                "resolved_defect_ids": [],
                "new_settled_decisions": [],
                "superseded_decisions": [],
            },
            verdict="MAJOR_REVISION",
            mode="judge",
            ruling_date="2026-12-02",
            article_sha256="sha1",
            ruling_rel_path=".agents/wiki-court-rulings/test-page/r1.md",
        )
        self.assertEqual(r1["round_count"], 1)
        d1_r1 = next(d for d in r1["open_defects"] if d["id"] == "D1")
        self.assertEqual(d1_r1["rounds_open"], 1)
        self.assertFalse(d1_r1["escalated"])
        self.assertFalse(d1_r1["circuit_breaker"])

        # Round 2: D2 resolved; D1 remains unresolved -> Integral Escalation + remedy upgrades from surgical -> structural
        r2 = court_ledger.apply_ledger_update(
            r1,
            {
                "open_defects": [
                    {
                        "id": "D1",
                        "severity": "S0",
                        "summary": "Missing primary validation of threshold claim",
                        "remedy_level": "surgical",
                    }
                ],
                "resolved_defect_ids": ["D2"],
            },
            verdict="MAJOR_REVISION",
            mode="judge",
            ruling_date="2026-12-03",
            article_sha256="sha2",
            ruling_rel_path=".agents/wiki-court-rulings/test-page/r2.md",
        )
        self.assertEqual(len(r2["open_defects"]), 1)
        d1_r2 = r2["open_defects"][0]
        self.assertEqual(d1_r2["rounds_open"], 2)
        self.assertTrue(d1_r2["escalated"])
        self.assertFalse(d1_r2["circuit_breaker"])
        self.assertEqual(d1_r2["remedy_level"], "structural")
        self.assertEqual(r2["round_history"][-1]["escalated_ids"], ["D1"])

        # Round 3: D1 still unclosed even if omitted from open_defects (W3C invariant keeps it open) -> Circuit breaker trips!
        r3 = court_ledger.apply_ledger_update(
            r2,
            {
                "open_defects": [],
                "resolved_defect_ids": [],
            },
            verdict="MAJOR_REVISION",
            mode="judge",
            ruling_date="2026-12-04",
            article_sha256="sha3",
            ruling_rel_path=".agents/wiki-court-rulings/test-page/r3.md",
        )
        d1_r3 = r3["open_defects"][0]
        self.assertEqual(d1_r3["rounds_open"], 3)
        self.assertTrue(d1_r3["circuit_breaker"])
        self.assertEqual(r3["round_history"][-1]["circuit_breaker_ids"], ["D1"])

        judge_digest = court_ledger.format_judge_ledger_digest(r3)
        self.assertIn("CIRCUIT BREAKER", judge_digest)

    def test_law_of_the_case_adrs_ignore_unjustified_supersede_and_accept_evidence_backed_supersede(self):
        ledger = court_ledger.new_ledger("Test Page", "test-page", "GA")
        r1 = court_ledger.apply_ledger_update(
            ledger,
            {
                "new_settled_decisions": [
                    {
                        "id": "ADR1",
                        "topic": "Scope delegation",
                        "decision": "Keep kinetics derivation in parent article, summarize only here.",
                        "rejected_alternative": "Inline 600-word full ODE derivation.",
                        "rationale": "Avoids duplicating neighbor page.",
                    }
                ]
            },
            verdict="MINOR_REVISION",
            mode="judge",
            ruling_date="2026-12-02",
            article_sha256="sha1",
            ruling_rel_path="r1.md",
        )
        adv_digest = court_ledger.format_advocate_settled_digest(r1)
        self.assertIn("ADR1", adv_digest)
        self.assertIn("Keep kinetics derivation", adv_digest)

        # Unjustified supersede (empty new_evidence_or_contradiction) is rejected
        r2 = court_ledger.apply_ledger_update(
            r1,
            {
                "superseded_decisions": [
                    {"id": "ADR1", "new_evidence_or_contradiction": "   "}
                ]
            },
            verdict="MINOR_REVISION",
            mode="judge",
            ruling_date="2026-12-03",
            article_sha256="sha2",
            ruling_rel_path="r2.md",
        )
        self.assertEqual(r2["settled_decisions"][0]["status"], "active")

        # Evidence-backed supersede succeeds cleanly
        r3 = court_ledger.apply_ledger_update(
            r2,
            {
                "superseded_decisions": [
                    {
                        "id": "ADR1",
                        "new_evidence_or_contradiction": "Parent page was deleted; keeping only summary leaves equation undefined.",
                    }
                ]
            },
            verdict="MAJOR_REVISION",
            mode="judge",
            ruling_date="2026-12-04",
            article_sha256="sha3",
            ruling_rel_path="r3.md",
        )
        self.assertEqual(r3["settled_decisions"][0]["status"], "superseded")
        self.assertEqual(r3["settled_decisions"][0]["superseded_in_round"], 3)

    def test_late_s0_accepted_without_stage_lock_and_promote_clears_open_defects(self):
        ledger = court_ledger.new_ledger("Test Page", "test-page", "FA")
        # Round 1 & 2 had no S0; Round 3 uncovers a late S0 retraction -> still accepted (Basin 3 beat)
        r1 = court_ledger.apply_ledger_update(
            ledger,
            {"open_defects": [{"id": "D1", "severity": "S1", "summary": "Table label alignment"}]},
            verdict="MINOR_REVISION",
            mode="judge",
            ruling_date="2026-12-02",
            article_sha256="sha1",
            ruling_rel_path="r1.md",
        )
        r2 = court_ledger.apply_ledger_update(
            r1,
            {
                "resolved_defect_ids": ["D1"],
                "open_defects": [
                    {
                        "id": "D2",
                        "severity": "S0",
                        "summary": "Core supporting paper retracted on PubPeer",
                        "remedy_level": "structural",
                    }
                ],
            },
            verdict="MAJOR_REVISION",
            mode="judge",
            ruling_date="2026-12-03",
            article_sha256="sha2",
            ruling_rel_path="r2.md",
        )
        self.assertEqual(r2["round_history"][-1]["s0_count"], 1)

        r3 = court_ledger.apply_ledger_update(
            r2,
            {"resolved_defect_ids": ["D2"], "open_defects": []},
            verdict="PROMOTE",
            mode="judge",
            ruling_date="2026-12-04",
            article_sha256="sha3",
            ruling_rel_path="r3.md",
        )
        self.assertEqual(r3["open_defects"], [])

    def test_extract_ledger_update_and_disk_roundtrip(self):
        sample = """
## Opinion
Fixed everything.

```court-ledger-update
{"open_defects": [], "resolved_defect_ids": ["D1"], "new_settled_decisions": [], "superseded_decisions": []}
```

VERDICT: PROMOTE
"""
        parsed = court_ledger.extract_ledger_update(sample)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["resolved_defect_ids"], ["D1"])

        self.assertIsNone(court_ledger.extract_ledger_update("No ledger block here\nVERDICT: PROMOTE"))
        self.assertIsNone(
            court_ledger.extract_ledger_update("```court-ledger-update\n{not json\n```")
        )

        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            ledger = court_ledger.load_ledger(p, "Sample", "sample", "GA")
            court_ledger.save_ledger(p, ledger)
            loaded = court_ledger.load_ledger(p, "Sample", "sample", "GA")
            self.assertEqual(loaded["slug"], "sample")
            self.assertEqual(loaded["round_count"], 0)

    def test_clerk_schema_adr_conflicts_and_docket_formatting(self):
        self.assertEqual(court_ledger.CLERK_OUTPUT_SCHEMA["type"], "object")
        self.assertIn("adr_conflicts", court_ledger.CLERK_OUTPUT_SCHEMA["properties"])
        self.assertIn("suppressed_s2_notes", court_ledger.CLERK_OUTPUT_SCHEMA["properties"])
        self.assertIn("skill_feedback_items", court_ledger.CLERK_OUTPUT_SCHEMA["properties"])

        ledger = court_ledger.new_ledger("Sample", "sample", "GA")
        clerk_payload = {
            "open_defects": [
                {
                    "id": "D1",
                    "severity": "S0",
                    "summary": "Missing validation of core rate equation",
                    "remedy_level": "structural",
                }
            ],
            "resolved_defect_ids": ["D0"],
            "new_settled_decisions": [
                {
                    "id": "ADR1",
                    "topic": "Diagram scope",
                    "decision": "Keep ODE derivation delegated to parent hub.",
                    "rejected_alternative": "Duplicate full derivation here.",
                    "rationale": "Avoids sibling drift.",
                }
            ],
            "superseded_decisions": [],
            "adr_conflicts": [
                {
                    "adr_id": "ADR0",
                    "judge_proposal": "Inline full ODE derivation anyway.",
                    "conflict_note": "Pure stylistic preference; no new error found.",
                }
            ],
            "suppressed_s2_notes": ["Tighten legend font spacing on mobile."],
            "deadband_note": "",
            "skill_feedback_items": [
                {
                    "archetype": "Mechanism",
                    "source_critic": "alex",
                    "defect_pattern": "Range-restricted subgroup correlation",
                    "target_skill_file": "meso.md",
                    "proposed_rule": "Never cite threshold-truncated correlations without noting range restriction.",
                }
            ],
        }
        updated = court_ledger.apply_ledger_update(
            ledger,
            clerk_payload,
            verdict="MAJOR_REVISION",
            mode="judge",
            ruling_date="2026-12-02",
            article_sha256="sha1",
            ruling_rel_path="r1.md",
        )
        self.assertEqual(updated["round_history"][-1]["adr_conflict_ids"], ["ADR0"])
        self.assertEqual(len(updated["skill_feedback_history"]), 1)
        self.assertEqual(updated["skill_feedback_history"][0]["archetype"], "Mechanism")
        self.assertEqual(updated["skill_feedback_history"][0]["source_critic"], "alex")

        docket_md = court_ledger.format_clerk_docket_markdown(
            updated, clerk_payload, "MAJOR_REVISION"
        )
        self.assertIn("## Clerk's Docket & PID Mandate", docket_md)
        self.assertIn("LAW OF THE CASE HOLD", docket_md)
        self.assertIn("ADR0", docket_md)
        self.assertIn("Non-Blocking `S2` Nits Parked", docket_md)
        self.assertIn("Tighten legend font spacing on mobile.", docket_md)
        self.assertIn("### Writing-Skill Feedback (For Phase 5)", docket_md)
        self.assertIn("`meso.md`", docket_md)
        self.assertIn("Range-restricted subgroup correlation", docket_md)


if __name__ == "__main__":
    unittest.main()
