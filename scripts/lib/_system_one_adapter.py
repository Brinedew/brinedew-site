#!/usr/bin/env python3
"""
Vendor adapter seam for System One judgment calls (`judge(state, questions)`).

All vendor-specific endpoint, auth, retry, and spend-logging details live
exclusively in this module so domain decision logic stays vendor-agnostic.
"""

from __future__ import annotations

import os
import sys
import time
from pathlib import Path
from typing import Any

DEFAULT_HELPER_DIR = Path(os.environ.get("HERMES_HOME", r"D:\Coding\Hermes\state")) / "scripts"
RETRY_BACKOFF_SECONDS = (1.0, 2.5, 5.0)


def _load_backend():
    helper_dir = str(DEFAULT_HELPER_DIR)
    if helper_dir not in sys.path and DEFAULT_HELPER_DIR.is_dir():
        sys.path.insert(0, helper_dir)
    import jev  # type: ignore

    return jev


def judge(
    state: Any,
    questions: dict[str, dict[str, Any]],
    *,
    timeout: int = 45,
) -> dict[str, Any]:
    """Run typed System One judgments against `state` with bounded 429 backoff."""
    try:
        backend = _load_backend()
    except Exception as exc:
        return {"ok": False, "error": f"adapter_unavailable: {exc}"}

    last_resp: dict[str, Any] = {}
    for attempt in range(len(RETRY_BACKOFF_SECONDS) + 1):
        try:
            resp = backend.ask(state, questions, timeout=timeout)
        except SystemExit as exc:
            return {"ok": False, "error": f"auth_missing: {exc}"}
        except Exception as exc:
            return {"ok": False, "error": f"transport_error: {exc}"}

        if isinstance(resp, dict) and isinstance(resp.get("answers"), dict):
            return {"ok": True, "answers": resp["answers"], "raw": resp}

        last_resp = resp if isinstance(resp, dict) else {"error": str(resp)}
        err_code = last_resp.get("error")
        if err_code == 429 and attempt < len(RETRY_BACKOFF_SECONDS):
            time.sleep(RETRY_BACKOFF_SECONDS[attempt])
            continue
        break

    return {
        "ok": False,
        "error": f"http_{last_resp.get('error', 'unknown')}: {str(last_resp.get('body', ''))[:240]}",
    }
