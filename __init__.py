"""Token-speed for Hermes: decode speed appended to the gateway's runtime footer.

The footer is built by the gateway *after* the turn is persisted and appended at
send time, so text written there reaches the user without ever entering the
stored reply — zero tokens of context. That is why this plugin wraps
``gateway.runtime_footer.build_footer_line`` instead of rewriting the reply in
``transform_llm_output`` (a rewritten reply is persisted and replayed to the
model on every later turn).

Speed = output tokens / (end of response - first streamed chunk): the decode
window only, TTFB is not decode time. Measured per API call in
``post_api_request``; the last call of a turn is the one that produced the text
the user is reading.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from pathlib import Path
from typing import Any, Optional

log = logging.getLogger(__name__)

_DEBUG = os.environ.get("TOKEN_SPEED_DEBUG", "").strip()
_DEBUG_LOG = Path(__file__).with_name("debug.jsonl")

_MIN_OUTPUT_TOKENS = 5          # below this the ratio is noise
_MAX_PLAUSIBLE_RATE = 5000.0    # tok/s; above this the timing data is suspect
_MAX_AGE_SECONDS = 300          # a footer is built right after its turn; ignore stale rates

_lock = threading.Lock()
_last: dict[str, Any] = {"rate": None, "at": 0.0}
_patched = False


def _dump(kind: str, payload: dict, result: Any = None) -> None:
    if not _DEBUG:
        return
    try:
        with _DEBUG_LOG.open("a") as fh:
            fh.write(json.dumps({"kind": kind, "payload": payload, "result": result}, default=str) + "\n")
    except Exception:
        pass


def _rate(payload: dict) -> Optional[float]:
    usage = payload.get("usage") or {}
    out = usage.get("output_tokens") or usage.get("completion_tokens") or 0
    try:
        out = int(out)
    except (TypeError, ValueError):
        return None
    if out < _MIN_OUTPUT_TOKENS:
        return None

    def _num(key: str) -> Optional[float]:
        value = payload.get(key)
        return float(value) if isinstance(value, (int, float)) and value else None

    started, ended = _num("started_at"), _num("ended_at")
    first_chunk = _num("first_chunk_at")
    if ended is None:
        return None
    base = first_chunk if (first_chunk and started and first_chunk >= started) else None
    if base is None:          # no stream timing: the ratio would include TTFB
        return None
    seconds = ended - base
    if seconds <= 0:
        return None
    rate = out / seconds
    return rate if 0 < rate <= _MAX_PLAUSIBLE_RATE else None


def on_post_api_request(**payload: Any) -> None:
    rate = _rate(payload)
    _dump("post_api_request",
          {k: payload.get(k) for k in ("turn_id", "session_id", "model", "started_at",
                                       "first_chunk_at", "ended_at", "usage")}, rate)
    if rate is None:
        return
    with _lock:
        _last["rate"] = rate
        _last["at"] = time.monotonic()


def _fmt(rate: float) -> str:
    return f"{rate:.0f} tok/s" if rate >= 10 else f"{rate:.1f} tok/s"


def _current_rate() -> Optional[float]:
    with _lock:
        rate, at = _last["rate"], _last["at"]
    if not rate or (time.monotonic() - at) > _MAX_AGE_SECONDS:
        return None
    return rate


def _install_footer_patch() -> None:
    """Append ``· NN tok/s`` to the runtime footer the gateway builds at send time."""
    global _patched
    if _patched:
        return
    from gateway import runtime_footer as rf

    original = rf.build_footer_line

    def build_footer_line(*args: Any, **kwargs: Any) -> str:
        line = original(*args, **kwargs)
        rate = _current_rate()
        if rate is None or not line:
            # No measurement, or the footer is disabled in config: leave it alone.
            return line
        return f"{line} · {_fmt(rate)}"

    build_footer_line.__wrapped__ = original  # type: ignore[attr-defined]
    rf.build_footer_line = build_footer_line
    # gateway/run_turn imports build_footer_line lazily inside the call, so patching
    # the module attribute is enough.
    _patched = True
    log.info("token-speed: runtime footer patch installed")


def register(ctx) -> None:
    ctx.register_hook("post_api_request", on_post_api_request)
    try:
        _install_footer_patch()
    except Exception as exc:  # gateway-only surface; a failure must not break a turn
        log.warning("token-speed: footer patch failed (%s); tok/s stays hidden", exc)
