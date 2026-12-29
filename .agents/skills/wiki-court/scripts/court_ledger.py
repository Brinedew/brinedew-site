"""Closed-loop PID Case Ledger for Brinedew Wiki Court.

Tracks persistent defect lifetimes (Integral escalation against slow surgical
non-convergence), immutable Architecture Decision Records / Law of the Case
(Derivative damping against oscillation and flip-flopping), and severity-gated
round history (Proportional state gating without hardcoded round schedules).
"""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path
from typing import Any

LEDGER_FILENAME = "case_ledger.json"
VALID_SEVERITIES = {"S0", "S1", "S2"}

CLERK_OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "open_defects": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "severity": {"type": "string", "enum": ["S0", "S1", "S2"]},
                    "summary": {"type": "string"},
                    "remedy_level": {
                        "type": "string",
                        "enum": ["structural", "section", "surgical"],
                    },
                },
                "required": ["id", "severity", "summary", "remedy_level"],
            },
        },
        "resolved_defect_ids": {"type": "array", "items": {"type": "string"}},
        "new_settled_decisions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "topic": {"type": "string"},
                    "decision": {"type": "string"},
                    "rejected_alternative": {"type": "string"},
                    "rationale": {"type": "string"},
                },
                "required": ["id", "topic", "decision", "rejected_alternative", "rationale"],
            },
        },
        "superseded_decisions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "new_evidence_or_contradiction": {"type": "string"},
                },
                "required": ["id", "new_evidence_or_contradiction"],
            },
        },
        "adr_conflicts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "adr_id": {"type": "string"},
                    "judge_proposal": {"type": "string"},
                    "conflict_note": {"type": "string"},
                },
                "required": ["adr_id", "judge_proposal", "conflict_note"],
            },
        },
        "suppressed_s2_notes": {"type": "array", "items": {"type": "string"}},
        "deadband_note": {"type": "string"},
        "skill_feedback_items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "archetype": {"type": "string"},
                    "source_critic": {"type": "string", "enum": ["alex", "judge", "both"]},
                    "defect_pattern": {"type": "string"},
                    "target_skill_file": {
                        "type": "string",
                        "enum": ["macro.md", "meso.md", "micro.md", "intro.md"],
                    },
                    "proposed_rule": {"type": "string"},
                },
                "required": [
                    "archetype",
                    "source_critic",
                    "defect_pattern",
                    "target_skill_file",
                    "proposed_rule",
                ],
            },
        },
        "it_admin_actions": {"type": "array", "items": {"type": "string"}},
    },
    "required": [
        "open_defects",
        "resolved_defect_ids",
        "new_settled_decisions",
        "superseded_decisions",
        "adr_conflicts",
        "suppressed_s2_notes",
        "deadband_note",
        "skill_feedback_items",
        "it_admin_actions",
    ],
}


def new_ledger(article: str, slug: str, target_class: str) -> dict[str, Any]:
    return {
        "article": article,
        "slug": slug,
        "target_class": target_class,
        "round_count": 0,
        "open_defects": [],
        "settled_decisions": [],
        "round_history": [],
        "skill_feedback_history": [],
    }


def load_ledger(rulings_dir: Path, article: str, slug: str, target_class: str) -> dict[str, Any]:
    ledger_path = rulings_dir / LEDGER_FILENAME
    if not ledger_path.is_file():
        return new_ledger(article, slug, target_class)
    try:
        data = json.loads(ledger_path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return new_ledger(article, slug, target_class)
    except (OSError, json.JSONDecodeError):
        return new_ledger(article, slug, target_class)

    base = new_ledger(article, slug, target_class)
    base["round_count"] = int(data.get("round_count") or 0)
    if isinstance(data.get("open_defects"), list):
        base["open_defects"] = data["open_defects"]
    if isinstance(data.get("settled_decisions"), list):
        base["settled_decisions"] = data["settled_decisions"]
    if isinstance(data.get("round_history"), list):
        base["round_history"] = data["round_history"]
    if isinstance(data.get("skill_feedback_history"), list):
        base["skill_feedback_history"] = data["skill_feedback_history"]
    return base


def save_ledger(rulings_dir: Path, ledger: dict[str, Any]) -> Path:
    rulings_dir.mkdir(parents=True, exist_ok=True)
    ledger_path = rulings_dir / LEDGER_FILENAME
    ledger_path.write_text(json.dumps(ledger, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return ledger_path


def extract_ledger_update(ruling_text: str) -> dict[str, Any] | None:
    """Parse the final ```court-ledger-update JSON block from a Judge ruling."""
    matches = re.findall(
        r"```court-ledger-update\s*\r?\n([\s\S]*?)\r?\n```",
        ruling_text,
        flags=re.IGNORECASE,
    )
    if not matches:
        return None
    raw_block = matches[-1].strip()
    if not raw_block:
        return None
    try:
        parsed = json.loads(raw_block)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _normalize_severity(raw: Any) -> str:
    val = str(raw or "S1").strip().upper()
    return val if val in VALID_SEVERITIES else "S1"


def _default_remedy(severity: str) -> str:
    if severity == "S0":
        return "structural"
    if severity == "S1":
        return "section"
    return "surgical"


def apply_ledger_update(
    ledger: dict[str, Any],
    update: dict[str, Any] | None,
    *,
    verdict: str,
    mode: str,
    ruling_date: str,
    article_sha256: str,
    ruling_rel_path: str,
) -> dict[str, Any]:
    """Advance the closed-loop PID state by one ruling round."""
    next_ledger = copy.deepcopy(ledger)
    current_round = int(next_ledger.get("round_count") or 0) + 1
    next_ledger["round_count"] = current_round

    prior_defects: list[dict[str, Any]] = [
        d for d in next_ledger.get("open_defects", []) if isinstance(d, dict) and d.get("id")
    ]
    prior_by_id = {str(d["id"]).strip(): d for d in prior_defects}

    resolved_ids: set[str] = set()
    reported_open: list[dict[str, Any]] = []
    new_adrs: list[dict[str, Any]] = []
    superseded: list[dict[str, Any]] = []
    raw_conflicts: list[dict[str, Any]] = []
    raw_skill_feedback: list[dict[str, Any]] = []

    if isinstance(update, dict):
        resolved_ids = {
            str(x).strip() for x in (update.get("resolved_defect_ids") or []) if str(x).strip()
        }
        if isinstance(update.get("open_defects"), list):
            reported_open = [d for d in update["open_defects"] if isinstance(d, dict)]
        if isinstance(update.get("new_settled_decisions"), list):
            new_adrs = [a for a in update["new_settled_decisions"] if isinstance(a, dict)]
        if isinstance(update.get("superseded_decisions"), list):
            superseded = [s for s in update["superseded_decisions"] if isinstance(s, dict)]
        if isinstance(update.get("adr_conflicts"), list):
            raw_conflicts = [c for c in update["adr_conflicts"] if isinstance(c, dict)]
        if isinstance(update.get("skill_feedback_items"), list):
            raw_skill_feedback = [
                f for f in update["skill_feedback_items"] if isinstance(f, dict)
            ]

    next_open: list[dict[str, Any]] = []
    seen_open_ids: set[str] = set()

    if verdict != "PROMOTE":
        # 1. Process explicitly reported open defects
        for raw_def in reported_open:
            did = str(raw_def.get("id") or "").strip()
            if not did or did in resolved_ids or did in seen_open_ids:
                continue
            seen_open_ids.add(did)
            severity = _normalize_severity(raw_def.get("severity"))
            summary = str(raw_def.get("summary") or "").strip()
            remedy_level = str(
                raw_def.get("remedy_level") or _default_remedy(severity)
            ).strip()
            if did in prior_by_id:
                prev = prior_by_id[did]
                first_round = int(prev.get("first_round") or current_round)
                rounds_open = int(prev.get("rounds_open") or 1) + 1
                if not summary:
                    summary = str(prev.get("summary") or "").strip()
            else:
                first_round = current_round
                rounds_open = 1

            # Integral escalation: persistent unresolved defects force structural remediation
            escalated = rounds_open >= 2
            circuit_breaker = rounds_open >= 3 and severity == "S0"
            if escalated and remedy_level == "surgical":
                remedy_level = "structural"

            next_open.append(
                {
                    "id": did,
                    "severity": severity,
                    "summary": summary,
                    "remedy_level": remedy_level,
                    "first_round": first_round,
                    "last_round": current_round,
                    "rounds_open": rounds_open,
                    "escalated": escalated,
                    "circuit_breaker": circuit_breaker,
                }
            )

        # 2. Closed-loop W3C invariant: unmentioned prior defects cannot vanish without resolution
        for prev in prior_defects:
            did = str(prev["id"]).strip()
            if did in resolved_ids or did in seen_open_ids:
                continue
            seen_open_ids.add(did)
            severity = _normalize_severity(prev.get("severity"))
            rounds_open = int(prev.get("rounds_open") or 1) + 1
            escalated = rounds_open >= 2
            circuit_breaker = rounds_open >= 3 and severity == "S0"
            remedy_level = str(prev.get("remedy_level") or _default_remedy(severity)).strip()
            if escalated and remedy_level == "surgical":
                remedy_level = "structural"
            next_open.append(
                {
                    "id": did,
                    "severity": severity,
                    "summary": str(prev.get("summary") or "").strip(),
                    "remedy_level": remedy_level,
                    "first_round": int(prev.get("first_round") or current_round),
                    "last_round": current_round,
                    "rounds_open": rounds_open,
                    "escalated": escalated,
                    "circuit_breaker": circuit_breaker,
                }
            )

    next_ledger["open_defects"] = next_open

    # 3. Law of the Case / ADRs: append new settled decisions, enforce evidence bar for superseding
    decisions: list[dict[str, Any]] = [
        a for a in next_ledger.get("settled_decisions", []) if isinstance(a, dict) and a.get("id")
    ]
    decision_by_id = {str(a["id"]).strip(): a for a in decisions}

    for sup in superseded:
        aid = str(sup.get("id") or "").strip()
        evidence = str(sup.get("new_evidence_or_contradiction") or "").strip()
        if not aid or not evidence:
            continue
        target_adr = decision_by_id.get(aid)
        if target_adr and target_adr.get("status") == "active":
            target_adr["status"] = "superseded"
            target_adr["superseded_in_round"] = current_round
            target_adr["superseded_reason"] = evidence

    for raw_adr in new_adrs:
        aid = str(raw_adr.get("id") or "").strip()
        topic = str(raw_adr.get("topic") or "").strip()
        decision = str(raw_adr.get("decision") or "").strip()
        if not aid or not decision or aid in decision_by_id:
            continue
        entry = {
            "id": aid,
            "round": current_round,
            "topic": topic or aid,
            "decision": decision,
            "rejected_alternative": str(raw_adr.get("rejected_alternative") or "").strip(),
            "rationale": str(raw_adr.get("rationale") or "").strip(),
            "status": "active",
            "superseded_in_round": None,
            "superseded_reason": None,
        }
        decisions.append(entry)
        decision_by_id[aid] = entry

    next_ledger["settled_decisions"] = decisions

    # 4. Record severity trajectory & Law-of-the-Case conflicts in round_history
    s0_count = sum(1 for d in next_open if d["severity"] == "S0")
    s1_count = sum(1 for d in next_open if d["severity"] == "S1")
    s2_count = sum(1 for d in next_open if d["severity"] == "S2")
    escalated_ids = [d["id"] for d in next_open if d["escalated"]]
    circuit_breaker_ids = [d["id"] for d in next_open if d["circuit_breaker"]]
    adr_conflict_ids = [
        str(c.get("adr_id") or "").strip()
        for c in raw_conflicts
        if str(c.get("adr_id") or "").strip()
    ]

    history = list(next_ledger.get("round_history", []))
    history.append(
        {
            "round": current_round,
            "date": ruling_date,
            "mode": mode,
            "article_sha256": article_sha256,
            "verdict": verdict,
            "s0_count": s0_count,
            "s1_count": s1_count,
            "s2_count": s2_count,
            "escalated_ids": escalated_ids,
            "circuit_breaker_ids": circuit_breaker_ids,
            "adr_conflict_ids": adr_conflict_ids,
            "ruling_file": ruling_rel_path,
        }
    )
    next_ledger["round_history"] = history

    skill_history = list(next_ledger.get("skill_feedback_history", []))
    for item in raw_skill_feedback:
        pattern = str(item.get("defect_pattern") or "").strip()
        rule = str(item.get("proposed_rule") or "").strip()
        if not pattern or not rule:
            continue
        skill_history.append(
            {
                "round": current_round,
                "date": ruling_date,
                "archetype": str(item.get("archetype") or "All").strip(),
                "source_critic": str(item.get("source_critic") or "judge").strip(),
                "target_skill_file": str(item.get("target_skill_file") or "macro.md").strip(),
                "defect_pattern": pattern,
                "proposed_rule": rule,
            }
        )
    next_ledger["skill_feedback_history"] = skill_history
    return next_ledger


def format_advocate_settled_digest(ledger: dict[str, Any]) -> str:
    """Digest active ADRs ONLY for Advocate defense counsel (never sent to Alex)."""
    active = [
        a
        for a in ledger.get("settled_decisions", [])
        if isinstance(a, dict) and a.get("status", "active") == "active"
    ]
    if not active:
        return "- *(None recorded yet — Round 1 review or no prior settled architectural decisions.)*"

    lines = [
        "These choices were settled by prior Judge rulings. When Devil's Advocate attacks one of these choices using already-weighed arguments, cite the ADR ID and recorded trade-off explicitly under Law of the Case (unless live Search or Code Execution reveals a genuinely new primary error or factual contradiction that invalidates the ADR):",
    ]
    for adr in active:
        alt = f" | Rejected alternative: {adr['rejected_alternative']}" if adr.get("rejected_alternative") else ""
        rat = f" | Rationale: {adr['rationale']}" if adr.get("rationale") else ""
        lines.append(
            f"- **{adr['id']} ({adr.get('topic', adr['id'])}, settled Round {adr.get('round', '?')}):** "
            f"{adr['decision']}{alt}{rat}"
        )
    return "\n".join(lines)


def format_judge_ledger_digest(ledger: dict[str, Any]) -> str:
    """Format full PID convergence history, open defects, and active ADRs for Judge Phase B."""
    round_count = int(ledger.get("round_count") or 0)
    history = ledger.get("round_history", [])
    open_defects = [d for d in ledger.get("open_defects", []) if isinstance(d, dict)]
    decisions = [a for a in ledger.get("settled_decisions", []) if isinstance(a, dict)]
    active_adrs = [a for a in decisions if a.get("status", "active") == "active"]

    if round_count == 0 and not history and not open_defects and not decisions:
        return (
            "- **Prior Court Rounds:** `0` (first recorded Court session on this target).\n"
            "- **Open Defects (`rounds_open`):** *(none yet)*\n"
            "- **Settled Decisions (ADRs):** *(none yet — record key scope/structure/trade-off choices settled today so future rounds do not flip-flop.)*"
        )

    lines: list[str] = [f"- **Completed Prior Rounds:** `{round_count}`"]
    if history:
        lines.append("- **Round Trajectory:**")
        for h in history[-6:]:
            lines.append(
                f"  - Round {h.get('round', '?')} (`{h.get('date', '?')}`, `{h.get('mode', 'judge')}`): "
                f"`{h.get('verdict', '?')}` | residual defects `S0={h.get('s0_count', 0)}, S1={h.get('s1_count', 0)}, S2={h.get('s2_count', 0)}`"
                + (f" | escalated `{', '.join(h['escalated_ids'])}`" if h.get("escalated_ids") else "")
                + (
                    f" | CIRCUIT BREAKER `{', '.join(h['circuit_breaker_ids'])}`"
                    if h.get("circuit_breaker_ids")
                    else ""
                )
            )

    lines.append("\n### Open Defects Carried Into This Round (Close or Escalate)")
    if not open_defects:
        lines.append("- *(None open.)*")
    else:
        for d in open_defects:
            flags: list[str] = []
            rounds_open = int(d.get("rounds_open") or 1)
            if d.get("circuit_breaker") or (rounds_open >= 3 and d.get("severity") == "S0"):
                flags.append(
                    "CIRCUIT BREAKER (`rounds_open >= 3` on `S0` — escalate architectural impasse to the owner instead of looping)"
                )
            elif d.get("escalated") or rounds_open >= 2:
                flags.append(
                    "INTEGRAL ESCALATION (`rounds_open >= 2` — prior surgical edit failed to close this; prescribe structural overhaul or resolve explicitly)"
                )
            flag_text = f" **[{'; '.join(flags)}]**" if flags else ""
            lines.append(
                f"- **`{d.get('id')}` (`{d.get('severity')}`, `rounds_open={rounds_open}`, first raised Round {d.get('first_round', '?')}`, remedy=`{d.get('remedy_level', '?')}`):** "
                f"{d.get('summary', '(no summary)')}{flag_text}"
            )

    lines.append("\n### Settled Architectural Decisions (Active ADRs — Law of the Case)")
    if not active_adrs:
        lines.append("- *(None active.)*")
    else:
        lines.append(
            "An active ADR stays binding unless the Judge cited concrete new primary evidence, a math/factual error, or a downstream contradiction."
        )
        for adr in active_adrs:
            alt = (
                f" | Rejected: {adr['rejected_alternative']}"
                if adr.get("rejected_alternative")
                else ""
            )
            rat = f" | Rationale: {adr['rationale']}" if adr.get("rationale") else ""
            lines.append(
                f"- **`{adr['id']}` ({adr.get('topic', adr['id'])}, Round {adr.get('round', '?')}):** "
                f"{adr['decision']}{alt}{rat}"
            )

    return "\n".join(lines)


def format_clerk_docket_markdown(
    updated_ledger: dict[str, Any],
    clerk_output: dict[str, Any] | None,
    judge_verdict: str,
) -> str:
    """Render an administrative PID docket appended beneath the Judge's cold opinion."""
    round_num = int(updated_ledger.get("round_count") or 0)
    history = updated_ledger.get("round_history", [])
    latest = history[-1] if history else {}
    open_defects = [d for d in updated_ledger.get("open_defects", []) if isinstance(d, dict)]
    active_adrs = [
        a
        for a in updated_ledger.get("settled_decisions", [])
        if isinstance(a, dict) and a.get("status", "active") == "active"
    ]

    lines: list[str] = [
        "## Clerk's Docket & PID Mandate",
        "",
        f"- **Round:** `{round_num}` | **Judge Verdict:** `{judge_verdict}` | **Residual Defects:** `S0={latest.get('s0_count', 0)}`, `S1={latest.get('s1_count', 0)}`, `S2={latest.get('s2_count', 0)}`",
    ]

    cb_ids = latest.get("circuit_breaker_ids") or []
    esc_ids = latest.get("escalated_ids") or []
    if cb_ids:
        lines.append(
            f"- **CIRCUIT BREAKER (`{', '.join(cb_ids)}`):** `S0` defect remained open for `>= 3` rounds. Pause blind rewrite cycles and escalate this architectural trade-off to the owner."
        )
    if esc_ids:
        lines.append(
            f"- **INTEGRAL ESCALATION (`{', '.join(esc_ids)}`):** Defect remained open for `>= 2` rounds. Surgical patching failed; mandate a full structural rewrite on the offending mechanism or section."
        )

    conflicts = (
        [c for c in clerk_output.get("adr_conflicts", []) if isinstance(c, dict)]
        if isinstance(clerk_output, dict) and isinstance(clerk_output.get("adr_conflicts"), list)
        else []
    )
    if conflicts:
        lines.append("- **LAW OF THE CASE HOLD (ADR Conflict Detected):**")
        for c in conflicts:
            lines.append(
                f"  - **`{c.get('adr_id', '?')}`:** Judge proposed `{c.get('judge_proposal', '')}` without new contradicting evidence ({c.get('conflict_note', '')}). Keep the prior settled ADR intact unless the owner explicitly overrides it."
            )

    deadband_note = (
        str(clerk_output.get("deadband_note") or "").strip()
        if isinstance(clerk_output, dict)
        else ""
    )
    if deadband_note:
        lines.append(f"- **DEADBAND NOTICE:** {deadband_note}")

    lines.append("\n### Open Defects (`case_ledger.json`)")
    if not open_defects:
        lines.append("- *(None — zero open defects.)*")
    else:
        for d in open_defects:
            tags: list[str] = []
            if d.get("circuit_breaker"):
                tags.append("CIRCUIT_BREAKER")
            elif d.get("escalated"):
                tags.append("INTEGRAL_ESCALATION")
            tag_str = f" `[{', '.join(tags)}]`" if tags else ""
            lines.append(
                f"- **`{d.get('id')}` (`{d.get('severity')}`, `rounds_open={d.get('rounds_open', 1)}`, remedy=`{d.get('remedy_level', '?')}`):** {d.get('summary', '')}{tag_str}"
            )

    resolved_ids = (
        [str(x).strip() for x in (clerk_output.get("resolved_defect_ids") or []) if str(x).strip()]
        if isinstance(clerk_output, dict)
        else []
    )
    if resolved_ids:
        lines.append(f"\n- **Closed This Round:** `{', '.join(resolved_ids)}`")

    suppressed_s2 = (
        [str(x).strip() for x in (clerk_output.get("suppressed_s2_notes") or []) if str(x).strip()]
        if isinstance(clerk_output, dict)
        else []
    )
    if suppressed_s2:
        lines.append("\n### Non-Blocking `S2` Nits Parked Until `S0` Clears")
        for note in suppressed_s2:
            lines.append(f"- {note}")

    lines.append("\n### Active Settled Decisions (Law of the Case ADRs)")
    if not active_adrs:
        lines.append("- *(None active.)*")
    else:
        for adr in active_adrs:
            lines.append(
                f"- **`{adr['id']}` ({adr.get('topic', adr['id'])}, Round {adr.get('round', '?')}):** {adr['decision']}"
            )

    skill_items = (
        [f for f in (clerk_output.get("skill_feedback_items") or []) if isinstance(f, dict)]
        if isinstance(clerk_output, dict)
        else []
    )
    if skill_items:
        lines.append("\n### Writing-Skill Feedback (For Phase 5)")
        for item in skill_items:
            lines.append(
                f"- **`[{item.get('archetype', 'All')}]`** "
                f"(`{item.get('source_critic', 'judge')}` → `{item.get('target_skill_file', 'macro.md')}`): "
                f"**{item.get('defect_pattern', '')}** — {item.get('proposed_rule', '')}"
            )

    it_actions = (
        [str(x).strip() for x in (clerk_output.get("it_admin_actions") or []) if str(x).strip()]
        if isinstance(clerk_output, dict)
        else []
    )
    if it_actions:
        lines.append("\n### IT Admin Maintenance (Clerk)")
        for action in it_actions:
            lines.append(f"- {action}")

    return "\n".join(lines)
