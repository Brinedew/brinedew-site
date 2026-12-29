#!/usr/bin/env python3
r"""
Vendor adapter seam for System One judgment calls (`judge(state, questions)`).

Routes directly to OpenCode Go's System One endpoint (`jev-1.16` by default,
overridable via `BRINEDEW_DECISION_MODEL`) reading `OPENCODE_API_KEY` fresh
from `D:\Coding\keys.txt` so domain decision logic stays vendor-agnostic.

Calibration policy: NEVER calibrate or A/B System One prompts with handwritten
or synthetic controls. Route all prompt-calibration runs through
`scripts/lib/jev_calibration.py`, which enforces real-world provenance and
SHA-256 verification before any model call.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

KEYS_FILE = Path(os.environ.get("BRINEDEW_KEYS_FILE", r"D:\Coding\keys.txt"))
OPENCODE_GO_SYSTEMONE_URL = "https://opencode.ai/inference/go/systemone/v1/systemone"
DEFAULT_DECISION_MODEL = os.environ.get("BRINEDEW_DECISION_MODEL", "jev-1.16")
RETRY_BACKOFF_SECONDS = (1.0, 2.5, 5.0)


def _read_opencode_key() -> str:
    """Read OPENCODE_API_KEY fresh from D:\\Coding\\keys.txt (env fallback only if absent)."""
    if KEYS_FILE.is_file():
        raw = KEYS_FILE.read_text(encoding="utf-8", errors="ignore")
        m = re.search(r"^\s*OPENCODE_API_KEY\s*[=:]\s*([^\r\n]+)", raw, re.M)
        if m:
            key = m.group(1).strip().strip('"').strip("'")
            if key:
                return key
    for env_name in ("OPENCODE_API_KEY", "OPENCODE_GO_API_KEY"):
        val = os.environ.get(env_name, "").strip()
        if val:
            return val
    return ""


def judge(
    state: Any,
    questions: dict[str, dict[str, Any]],
    *,
    model: str | None = None,
    timeout: int = 45,
) -> dict[str, Any]:
    """Run typed System One judgments via OpenCode Go with bounded 429 backoff."""
    api_key = _read_opencode_key()
    if not api_key:
        return {"ok": False, "error": f"auth_missing: OPENCODE_API_KEY not found in {KEYS_FILE}"}

    chosen_model = model or DEFAULT_DECISION_MODEL
    body = json.dumps({"model": chosen_model, "state": state, "questions": questions}).encode("utf-8")

    last_err = "unknown"
    for attempt in range(len(RETRY_BACKOFF_SECONDS) + 1):
        req = urllib.request.Request(
            OPENCODE_GO_SYSTEMONE_URL,
            data=body,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "User-Agent": "brinedew-lint-wiki",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.load(resp)
            if isinstance(data, dict) and isinstance(data.get("answers"), dict):
                return {"ok": True, "answers": data["answers"], "raw": data, "model": chosen_model}
            last_err = f"malformed_response: {str(data)[:240]}"
            break
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", "replace")[:240]
            last_err = f"http_{exc.code}: {err_body}"
            if exc.code == 429 and attempt < len(RETRY_BACKOFF_SECONDS):
                time.sleep(RETRY_BACKOFF_SECONDS[attempt])
                continue
            break
        except Exception as exc:
            last_err = f"transport_error: {exc}"
            break

    return {"ok": False, "error": last_err}
