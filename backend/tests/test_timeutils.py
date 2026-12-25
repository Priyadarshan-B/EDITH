"""
Verification tests for the centralized EDITH time helpers (``core/timeutils.py``).

These lock in the two timestamp conventions EDITH relies on:
- naive UTC for SQLite-persisted timestamps (drop-in for the deprecated utcnow),
- timezone-aware UTC for serialization / new code.
"""

from datetime import datetime, timedelta, timezone

from edith.core.timeutils import (
    local_offset,
    naive_utc_from_aware,
    utc_now,
    utc_now_naive,
)


def test_utc_now_is_timezone_aware_utc():
    now = utc_now()
    assert now.tzinfo is not None
    assert now.utcoffset() == timedelta(0)


def test_utc_now_naive_is_naive():
    now = utc_now_naive()
    assert now.tzinfo is None


def test_utc_now_naive_matches_aware_utc():
    # The naive value should track the aware UTC value within a small margin.
    aware = utc_now()
    naive = utc_now_naive()
    assert abs((aware.replace(tzinfo=None) - naive)) < timedelta(seconds=5)


def test_local_offset_is_timedelta():
    offset = local_offset()
    assert isinstance(offset, timedelta)
    # A real machine offset is always within +/-14h of UTC.
    assert timedelta(hours=-14) <= offset <= timedelta(hours=14)


def test_naive_utc_from_aware_converts():
    aware = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
    naive = naive_utc_from_aware(aware)
    assert naive.tzinfo is None
    assert naive == datetime(2026, 1, 1, 12, 0, 0)


def test_naive_utc_from_aware_normalizes_offset():
    plus_5 = timezone(timedelta(hours=5))
    aware = datetime(2026, 1, 1, 17, 30, 0, tzinfo=plus_5)  # == 12:30 UTC
    naive = naive_utc_from_aware(aware)
    assert naive == datetime(2026, 1, 1, 12, 30, 0)


def test_naive_utc_from_aware_leaves_naive_unchanged():
    naive_in = datetime(2026, 1, 1, 12, 0, 0)
    assert naive_utc_from_aware(naive_in) is naive_in