"""
Small in-memory performance counters (no dummy numbers on the dashboard).

Records how long real requests took, per kind ("chat", "chat_local", "voice", ...),
keeping the last 200 samples of each so averages stay recent and cheap.
"""

from __future__ import annotations

import time
from collections import defaultdict, deque
from typing import Deque, Dict, Optional, Tuple

_samples: Dict[str, Deque[Tuple[float, float, bool]]] = defaultdict(lambda: deque(maxlen=200))


def record(kind: str, seconds: float, ok: bool = True) -> None:
    _samples[kind].append((time.time(), max(0.0, float(seconds)), bool(ok)))


def summary(kind: str, since_seconds: Optional[float] = None) -> Dict[str, Optional[float]]:
    """Average seconds and success rate for a kind, or None values when nothing was measured."""
    now = time.time()
    rows = [s for s in _samples.get(kind, ()) if since_seconds is None or now - s[0] <= since_seconds]
    if not rows:
        return {"count": 0, "avg_sec": None, "success_rate": None}
    return {
        "count": len(rows),
        "avg_sec": round(sum(r[1] for r in rows) / len(rows), 2),
        "success_rate": round(100.0 * sum(1 for r in rows if r[2]) / len(rows), 1),
    }


def reset() -> None:
    _samples.clear()
