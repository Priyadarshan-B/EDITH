"""
Pytest integration test suite for EDITH Foundation & Core Endpoints.
"""

import os
import pytest
from fastapi.testclient import TestClient

from edith.server import create_app
from edith.providers.hardware import HardwareProfiler
from edith.memory.models import Conversation, Message, Task, SecurityAuditLog


@pytest.fixture(scope="module")
def client():
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


def test_hardware_profiler():
    """Verify hardware profiler correctly detects CPU cores, RAM, and profile."""
    hardware = HardwareProfiler.detect_capabilities()
    assert "cpu_cores_physical" in hardware
    assert hardware["cpu_cores_physical"] > 0
    assert "total_ram_gb" in hardware
    assert hardware["total_ram_gb"] > 0
    assert hardware["recommended_profile"] in ["cpu_efficient", "cuda_accelerated"]
    assert hardware["whisper_device"] in ["cpu", "cuda"]
    print(f"\n[Hardware Detected] Profile: {hardware['recommended_profile']} | RAM: {hardware['total_ram_gb']}GB | Device: {hardware['device_name']}")


def test_health_endpoint(client):
    """Verify health probe returns 200 with complete system and model details."""
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "healthy"
    assert data["name"] == "EDITH"
    assert "hardware" in data
    assert "models" in data
    assert data["models"]["routing_model"] == "edith:latest"
    assert data["models"]["complex_model"] == "qwen2.5:3b"


def test_system_telemetry_endpoint(client):
    """Verify real-time system telemetry produces valid CPU, RAM, and Disk metrics."""
    response = client.get("/api/v1/system/telemetry")
    assert response.status_code == 200
    data = response.json()
    assert "cpu" in data
    assert "memory" in data
    assert "disk" in data
    assert "battery" in data
    assert 0 <= data["cpu"]["total_percent"] <= 100
    assert data["memory"]["total_gb"] > 0
    assert 0 <= data["memory"]["percent"] <= 100
    print(f"\n[Telemetry Verified] CPU: {data['cpu']['total_percent']}% | RAM: {data['memory']['percent']}%")


def test_auth_token_middleware():
    """Verify endpoints enforce bearer token when EDITH_AUTH_TOKEN is configured."""
    os.environ["EDITH_AUTH_TOKEN"] = "edith-secret-test-token"
    try:
        app = create_app()
        with TestClient(app) as auth_client:
            # Health check is public
            health_res = auth_client.get("/health")
            assert health_res.status_code == 200

            # Protected endpoint without token should return 401
            unauth_res = auth_client.get("/api/v1/system/telemetry")
            assert unauth_res.status_code == 401

            # Protected endpoint with bad token should return 403
            bad_res = auth_client.get(
                "/api/v1/system/telemetry",
                headers={"Authorization": "Bearer wrong-token"},
            )
            assert bad_res.status_code == 403

            # Protected endpoint with valid token should succeed (200)
            valid_res = auth_client.get(
                "/api/v1/system/telemetry",
                headers={"Authorization": "Bearer edith-secret-test-token"},
            )
            assert valid_res.status_code == 200
    finally:
        os.environ.pop("EDITH_AUTH_TOKEN", None)


def test_voice_packs_and_summarize(client):
    """Verify default Natasha voice pack, settings update/persistence, and spoken summary."""
    packs_res = client.get("/api/v1/voice/packs")
    assert packs_res.status_code == 200
    packs_data = packs_res.json()
    assert packs_data["active_voice"] == "en-AU-NatashaNeural"

    # Change voice, verify persistence, and restore default
    try:
        upd_res = client.post(
            "/api/v1/voice/settings",
            json={"active_voice": "en-US-JennyNeural", "rate": 1.1},
        )
        assert upd_res.status_code == 200
        assert upd_res.json()["active_voice"] == "en-US-JennyNeural"
        assert upd_res.json()["rate"] == 1.1
    finally:
        client.post(
            "/api/v1/voice/settings",
            json={"active_voice": "en-AU-NatashaNeural", "rate": 1.0},
        )

    sum_res = client.post(
        "/api/v1/voice/summarize",
        json={"text": "Here is the result:\n```python\nprint('hi')\n```\nEverything worked cleanly."},
    )
    assert sum_res.status_code == 200
    assert len(sum_res.json()["spoken_text"]) > 0


def test_system_logs_table_in_db(client):
    """Verify system_logs table exists in SQLite and records API/system logs."""
    db_info = client.get("/api/v1/database/info")
    assert db_info.status_code == 200
    table_names = [t["name"] for t in db_info.json()["tables"]]
    assert "system_logs" in table_names


def test_dashboard_overview_and_trace_endpoints(client):
    """Verify aggregated dashboard overview and reasoning trace endpoints."""
    for range_val in ("today", "7d", "30d"):
        res = client.get(f"/api/v1/dashboard/overview?range={range_val}")
        assert res.status_code == 200
        body = res.json()
        assert body["range"] == range_val
        assert "active_core" in body
        assert "subsystems" in body
        assert "usage" in body and len(body["usage"]["series"]) > 0
        assert "agent_health" in body
        assert "memory_snapshot" in body

    trace_res = client.get("/api/v1/dashboard/trace?limit=10")
    assert trace_res.status_code == 200
    assert isinstance(trace_res.json(), list)


def test_stt_edith_transcript_normalization():
    """Verify phonetic misrecognitions of EDITH normalize cleanly."""
    from voice_worker.stt import normalize_edith_transcript

    assert normalize_edith_transcript("hey idiot run diagnostics") == "hey EDITH run diagnostics"
    assert normalize_edith_transcript("Hi edit open tasks") == "Hi EDITH open tasks"
    assert normalize_edith_transcript("edith status") == "EDITH status"


def test_voice_transcribe_endpoint_import_and_wav_handling(client):
    """Verify /api/v1/voice/transcribe imports voice_worker cleanly and handles WAV audio."""
    import io
    import wave

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(b"\x00\x00" * 1600)

    res = client.post(
        "/api/v1/voice/transcribe",
        files={"file": ("voice.wav", buf.getvalue(), "audio/wav")},
    )
    assert res.status_code == 200
    assert "text" in res.json()


def test_virtual_mouse_move_delta_and_status(client):
    """Verify VirtualMouseController handles toggle, config, and move_delta cleanly."""
    toggle_res = client.post("/api/v1/vision/mouse/toggle", json={"enabled": True, "sensitivity": 1.25})
    assert toggle_res.status_code == 200
    assert toggle_res.json()["enabled"] is True

    ev_res = client.post("/api/v1/vision/mouse/event", json={"action": "move_delta", "dx": 0, "dy": 0, "gesture": "trackpad"})
    assert ev_res.status_code == 200

    off_res = client.post("/api/v1/vision/mouse/toggle", json={"enabled": False})
    assert off_res.status_code == 200
    assert off_res.json()["enabled"] is False



