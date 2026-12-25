"""
Centralized time helpers for EDITH.

EDITH stores timestamps in SQLite as *naive* datetimes:

- ``memory`` / ``productivity`` models use **naive UTC**.
- ``life`` models use **naive local wall-clock** time (see ``life/models.py``).

Python 3.12 deprecated :func:`datetime.datetime.utcnow`. Instead of scattering
``datetime.utcnow()`` (and the naive/aware pitfalls that come with it) across the
codebase, this module is the single source of truth for "now". Everything else
imports from here, so the pattern is never hardcoded twice.

Two helpers are exposed:

``utc_now()``
    Timezone-**aware** current UTC time. Preferred for new code, API payloads and
    anything that gets serialized with an explicit offset.

``utc_now_naive()``
    **Naive** current UTC time. A drop-in replacement for the deprecated
    ``datetime.utcnow()`` that matches exactly how timestamps are persisted in
    SQLite, so existing rows and comparisons keep working unchanged.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone


def utc_now() -> datetime:
    """Return the current time as a timezone-aware ``datetime`` in UTC."""
    return datetime.now(timezone.utc)


def utc_now_naive() -> datetime:
    """Return the current UTC time as a *naive* ``datetime``.

    Drop-in replacement for the deprecated :func:`datetime.datetime.utcnow`.
    The result carries no ``tzinfo``, mirroring how EDITH stores timestamps in
    SQLite, so it can be compared with and assigned to existing columns safely.
    """
    return datetime.now(timezone.utc).replace(tzinfo=None)


def local_offset() -> timedelta:
    """Return the offset between local wall-clock time and UTC.

    Equivalent to the legacy ``datetime.now() - datetime.utcnow()`` expression but
    expressed explicitly. Used when translating between UTC-stored values and the
    local-day boundaries the life tracker reasons about.
    """
    return datetime.now().astimezone().utcoffset() or timedelta(0)


def naive_utc_from_aware(value: datetime) -> datetime:
    """Normalize an aware (or naive) datetime to naive UTC.

    Aware values are converted to UTC and stripped of ``tzinfo``; naive values are
    assumed to already be UTC and returned unchanged. Keeps every stored timestamp
    on one consistent footing regardless of where it came from.
    """
    if value.tzinfo is not None:
        return value.astimezone(timezone.utc).replace(tzinfo=None)
    return value