"""
Tests for EDITH Smart Triggers (condition-based automations).

Covers the pure condition evaluator, CRUD + validation, the debounced firing
loop, cooldowns, and the REST API surface.
"""

import pytest

from edith.automation import triggers as triggers_mod
from edith.automation.triggers import TriggerManager


# --------------------------------------------------------------------------- #
# Fixtures
# --------------------------------------------------------------------------- #

@pytest.fixture
def mgr(tmp_path, monkeypatch):
    """An isolated TriggerManager backed by a temp file (never touches real data)."""
    monkeypatch.setattr(triggers_mod, "TRIGGERS_FILE", tmp_path / "triggers.json")
    return TriggerManager()


@pytest.fixture
def notify_spy(monkeypatch):
    """Patch the notification hub so firing a 'notify' action is observable, not real."""
    calls = []

    async def fake_notify(kind, title, body=None, payload=None, level="info", **kw):
        calls.append({"kind": kind, "title": title, "body": body, "level": level})
        return {}

    monkeypatch.setattr("edith.life.notify.notify", fake_notify)
    return calls


# --------------------------------------------------------------------------- #
# evaluate() — pure condition logic
# --------------------------------------------------------------------------- #

def test_battery_below_fires_when_low():
    cond = {"type": "battery_below", "percent": 20, "only_unplugged": False}
    met, _ = TriggerManager.evaluate(cond, {"battery_percent": 15, "battery_plugged": False})
    assert met


def test_battery_below_does_not_fire_when_high():
    cond = {"type": "battery_below", "percent": 20}
    met, _ = TriggerManager.evaluate(cond, {"battery_percent": 80, "battery_plugged": False})
    assert not met


def test_battery_below_only_unplugged_skips_when_charged():
    cond = {"type": "battery_below", "percent": 20, "only_unplugged": True}
    met, _ = TriggerManager.evaluate(cond, {"battery_percent": 10, "battery_plugged": True})
    assert not met
    met, _ = TriggerManager.evaluate(cond, {"battery_percent": 10, "battery_plugged": False})
    assert met


def test_battery_below_no_battery_is_safe():
    cond = {"type": "battery_below", "percent": 20}
    met, reason = TriggerManager.evaluate(cond, {"battery_percent": None})
    assert not met
    assert "no battery" in reason.lower()


def test_battery_above_fires_when_charged():
    cond = {"type": "battery_above", "percent": 80}
    assert TriggerManager.evaluate(cond, {"battery_percent": 95})[0]
    assert not TriggerManager.evaluate(cond, {"battery_percent": 40})[0]


def test_disk_free_below():
    cond = {"type": "disk_free_below", "percent": 10}
    assert TriggerManager.evaluate(cond, {"disk_free_percent": 5})[0]
    assert not TriggerManager.evaluate(cond, {"disk_free_percent": 30})[0]
    assert not TriggerManager.evaluate(cond, {"disk_free_percent": None})[0]


def test_ram_usage_above():
    cond = {"type": "ram_usage_above", "percent": 90}
    assert TriggerManager.evaluate(cond, {"ram_used_percent": 95})[0]
    assert not TriggerManager.evaluate(cond, {"ram_used_percent": 50})[0]
    assert not TriggerManager.evaluate(cond, {"ram_used_percent": None})[0]


def test_unknown_condition_never_fires():
    met, reason = TriggerManager.evaluate({"type": "lava_level_above", "percent": 1}, {})
    assert not met
    assert "unknown" in reason.lower()


# --------------------------------------------------------------------------- #
# CRUD + validation
# --------------------------------------------------------------------------- #

def test_create_and_list(mgr):
    t = mgr.create(
        "Low battery",
        {"type": "battery_below", "percent": 20},
        {"type": "notify", "title": "Plug me in", "body": "Battery is low"},
    )
    assert t["id"] and t["name"] == "Low battery"
    assert t["enabled"] is True
    assert t["fire_count"] == 0
    assert len(mgr.list()) == 1


def test_create_persists(mgr, tmp_path):
    mgr.create("Persist", {"type": "ram_usage_above", "percent": 90},
               {"type": "notify", "title": "RAM"})
    assert (tmp_path / "triggers.json").exists()
    # A fresh manager reads the same file back.
    again = TriggerManager()
    assert any(t["name"] == "Persist" for t in again.list())


def test_create_rejects_unknown_condition_type(mgr):
    with pytest.raises(ValueError):
        mgr.create("x", {"type": "lava", "percent": 10}, {"type": "notify", "title": "t"})


def test_create_rejects_unknown_action_type(mgr):
    with pytest.raises(ValueError):
        mgr.create("x", {"type": "battery_below", "percent": 10}, {"type": "launch_missiles"})


def test_create_rejects_percent_out_of_range(mgr):
    with pytest.raises(ValueError):
        mgr.create("x", {"type": "battery_below", "percent": 150}, {"type": "notify", "title": "t"})


def test_create_rejects_notify_without_title(mgr):
    with pytest.raises(ValueError):
        mgr.create("x", {"type": "battery_below", "percent": 10}, {"type": "notify"})


def test_create_rejects_duplicate_name(mgr):
    mgr.create("dup", {"type": "battery_below", "percent": 10}, {"type": "notify", "title": "t"})
    with pytest.raises(ValueError):
        mgr.create("dup", {"type": "battery_below", "percent": 20}, {"type": "notify", "title": "t"})


def test_update_and_delete(mgr):
    t = mgr.create("temp", {"type": "battery_below", "percent": 10}, {"type": "notify", "title": "t"})
    updated = mgr.update(t["id"], enabled=False)
    assert updated["enabled"] is False
    assert mgr.delete(t["id"]) is True
    assert mgr.list() == []
    assert mgr.delete(t["id"]) is False


def test_find_by_name_is_forgiving(mgr):
    mgr.create("Morning charge alert", {"type": "battery_below", "percent": 10},
               {"type": "notify", "title": "t"})
    assert mgr.find("morning") is not None
    assert mgr.find("does not exist") is None


# --------------------------------------------------------------------------- #
# Firing loop + cooldown
# --------------------------------------------------------------------------- #

@pytest.mark.asyncio
async def test_tick_fires_notify_when_condition_met(mgr, notify_spy):
    mgr.create("Low batt", {"type": "battery_below", "percent": 20},
               {"type": "notify", "title": "Charge me"})
    metrics = {"battery_percent": 12, "battery_plugged": False,
               "disk_free_percent": 40, "ram_used_percent": 30}
    fired = await mgr._tick(metrics)
    assert len(fired) == 1
    assert fired[0]["name"] == "Low batt"
    assert notify_spy and notify_spy[0]["title"] == "Charge me"
    assert mgr.list()[0]["fire_count"] == 1


@pytest.mark.asyncio
async def test_tick_skips_when_condition_not_met(mgr, notify_spy):
    mgr.create("Low batt", {"type": "battery_below", "percent": 20},
               {"type": "notify", "title": "Charge me"})
    metrics = {"battery_percent": 90, "battery_plugged": False,
               "disk_free_percent": 40, "ram_used_percent": 30}
    fired = await mgr._tick(metrics)
    assert fired == []
    assert notify_spy == []


@pytest.mark.asyncio
async def test_tick_skips_disabled_trigger(mgr, notify_spy):
    mgr.create("off", {"type": "battery_below", "percent": 20},
               {"type": "notify", "title": "t"}, enabled=False)
    metrics = {"battery_percent": 5, "battery_plugged": False,
               "disk_free_percent": 40, "ram_used_percent": 30}
    assert await mgr._tick(metrics) == []
    assert notify_spy == []


@pytest.mark.asyncio
async def test_cooldown_prevents_refire(mgr, notify_spy):
    mgr.create("cd", {"type": "ram_usage_above", "percent": 50},
               {"type": "notify", "title": "RAM"}, cooldown_seconds=9999)
    metrics = {"battery_percent": None, "battery_plugged": None,
               "disk_free_percent": 40, "ram_used_percent": 95}
    await mgr._tick(metrics)
    await mgr._tick(metrics)  # second tick must be suppressed by the cooldown
    assert len(notify_spy) == 1


# --------------------------------------------------------------------------- #
# Metrics reader (smoke — must never raise, even with no battery)
# --------------------------------------------------------------------------- #

def test_read_metrics_shape():
    m = TriggerManager.read_metrics()
    assert set(m) == {"battery_percent", "battery_plugged", "disk_free_percent", "ram_used_percent"}
    assert m["disk_free_percent"] is None or 0 <= m["disk_free_percent"] <= 100
    assert m["ram_used_percent"] is None or 0 <= m["ram_used_percent"] <= 100


# --------------------------------------------------------------------------- #
# REST API surface
# --------------------------------------------------------------------------- #

def test_triggers_api_endpoints(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from edith.automation.triggers import trigger_manager
    from edith.server import create_app

    # Isolate the singleton so the test never touches real trigger data.
    monkeypatch.setattr(triggers_mod, "TRIGGERS_FILE", tmp_path / "triggers.json")
    monkeypatch.setattr(trigger_manager, "_triggers", [])

    with TestClient(create_app()) as client:
        r = client.get("/api/v1/automation/triggers")
        assert r.status_code == 200
        assert "triggers" in r.json()

        r = client.get("/api/v1/automation/triggers/metrics")
        assert r.status_code == 200
        assert "ram_used_percent" in r.json()

        r = client.post("/api/v1/automation/triggers", json={
            "name": "API trigger",
            "condition": {"type": "ram_usage_above", "percent": 90},
            "action": {"type": "notify", "title": "High RAM", "body": "Close some apps"},
        })
        assert r.status_code == 200
        tid = r.json()["id"]

        r = client.post(f"/api/v1/automation/triggers/{tid}/test")
        assert r.status_code == 200
        assert r.json()["status"] in ("completed", "error")

        r = client.delete(f"/api/v1/automation/triggers/{tid}")
        assert r.status_code == 200

        r = client.delete(f"/api/v1/automation/triggers/{tid}")
        assert r.status_code == 404