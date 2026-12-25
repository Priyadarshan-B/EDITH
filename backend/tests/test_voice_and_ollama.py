"""Tests for Ollama auto-start guard, dynamic STT provider switching, and Edge-TTS cache."""

from __future__ import annotations

import io
import wave
from unittest.mock import AsyncMock, MagicMock, patch

import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from edith.api.v1 import voice as voice_mod
from edith.providers import ollama as ollama_mod


def _make_wav_bytes() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(np.zeros(1600, dtype=np.int16).tobytes())
    return buf.getvalue()


@pytest.mark.asyncio
async def test_ensure_ollama_running_skips_when_available():
    with patch.object(ollama_mod.OllamaProvider, "is_available", new=AsyncMock(return_value=True)), \
         patch.object(ollama_mod.subprocess, "Popen") as mock_popen:
        ok = await ollama_mod.ensure_ollama_running(wait_seconds=0.1)
    assert ok is True
    mock_popen.assert_not_called()


@pytest.mark.asyncio
async def test_ensure_ollama_running_returns_false_when_missing():
    with patch.object(ollama_mod.OllamaProvider, "is_available", new=AsyncMock(return_value=False)), \
         patch.object(ollama_mod, "find_ollama_executable", return_value=None):
        ok = await ollama_mod.ensure_ollama_running(wait_seconds=0.1)
    assert ok is False


def test_voice_settings_dynamic_switching(tmp_path, monkeypatch):
    settings_file = tmp_path / "voice_settings.json"
    monkeypatch.setattr(voice_mod, "_VOICE_SETTINGS_PATH", settings_file)
    monkeypatch.setattr(voice_mod, "_voice_state", {
        "active_voice": voice_mod.DEFAULT_VOICE_ID,
        "rate": 1.0,
        "stt_provider": "auto",
        "local_stt_model": "base.en",
        "tts_engine": "device",
    })
    monkeypatch.setenv("GROQ_API_KEY", "test-key")

    app = FastAPI()
    app.include_router(voice_mod.router, prefix="/api/v1")
    client = TestClient(app)

    res = client.get("/api/v1/voice/packs")
    assert res.status_code == 200
    body = res.json()
    assert body["stt_provider"] == "auto"
    assert body["local_stt_model"] == "base.en"
    assert body["tts_engine"] == "device"
    assert body["groq_stt_available"] is True
    assert body["groq_stt_model"] == "whisper-large-v3-turbo"

    res2 = client.post("/api/v1/voice/settings", json={
        "stt_provider": "local",
        "local_stt_model": "tiny.en",
        "tts_engine": "neural",
    })
    assert res2.status_code == 200
    assert res2.json()["stt_provider"] == "local"
    assert res2.json()["local_stt_model"] == "tiny.en"
    assert res2.json()["tts_engine"] == "neural"
    assert settings_file.exists()

    assert client.post("/api/v1/voice/settings", json={"stt_provider": "bogus"}).status_code == 400
    assert client.post("/api/v1/voice/settings", json={"local_stt_model": "huge"}).status_code == 400
    assert client.post("/api/v1/voice/settings", json={"tts_engine": "alien"}).status_code == 400


def test_transcribe_uses_groq_and_falls_back_to_local(monkeypatch):
    monkeypatch.setattr(voice_mod, "_voice_state", {
        "active_voice": voice_mod.DEFAULT_VOICE_ID,
        "rate": 1.0,
        "stt_provider": "auto",
        "local_stt_model": "base.en",
        "tts_engine": "device",
    })
    monkeypatch.setenv("GROQ_API_KEY", "gsk-test")
    monkeypatch.setattr(voice_mod, "_wake_match", lambda _t: None)

    app = FastAPI()
    app.include_router(voice_mod.router, prefix="/api/v1")
    client = TestClient(app)
    wav = _make_wav_bytes()

    with patch.object(voice_mod, "_transcribe_groq_whisper_sync", return_value="open VS Code") as mock_groq, \
         patch.object(voice_mod, "_transcribe_wav_bytes_sync", return_value="fallback text") as mock_local:
        r = client.post("/api/v1/voice/transcribe", files={"file": ("a.wav", wav, "audio/wav")})
    assert r.status_code == 200
    assert r.json()["provider"] == "groq"
    assert r.json()["model"] == "whisper-large-v3-turbo"
    assert r.json()["text"] == "open VS Code"
    mock_groq.assert_called_once()
    mock_local.assert_not_called()

    # Groq error -> automatic fallback to local faster-whisper
    with patch.object(voice_mod, "_transcribe_groq_whisper_sync", side_effect=RuntimeError("timeout")), \
         patch.object(voice_mod, "_transcribe_wav_bytes_sync", return_value="local fallback") as mock_local2:
        r2 = client.post("/api/v1/voice/transcribe", files={"file": ("a.wav", wav, "audio/wav")})
    assert r2.status_code == 200
    assert r2.json()["provider"] == "local"
    assert r2.json()["model"] == "base.en"
    assert r2.json()["text"] == "local fallback"
    mock_local2.assert_called_once()


@pytest.mark.asyncio
async def test_edge_tts_short_phrase_lru_cache(monkeypatch):
    voice_mod._tts_cache.clear()
    calls = 0

    class FakeCommunicate:
        def __init__(self, text, voice, rate):
            nonlocal calls
            calls += 1
            self.text = text

        async def stream(self):
            yield {"type": "audio", "data": b"mp3-" + self.text[:8].encode()}

    fake_edge = MagicMock(Communicate=FakeCommunicate)
    monkeypatch.setitem(__import__("sys").modules, "edge_tts", fake_edge)

    a = await voice_mod._synthesize_edge_mp3("Yes, Boss?", "en-AU-NatashaNeural", 1.0)
    b = await voice_mod._synthesize_edge_mp3("Yes, Boss?", "en-AU-NatashaNeural", 1.0)
    assert a == b
    assert calls == 1

    long_text = "x" * (voice_mod._TTS_CACHE_MAX_CHARS + 20)
    await voice_mod._synthesize_edge_mp3(long_text, "en-AU-NatashaNeural", 1.0)
    await voice_mod._synthesize_edge_mp3(long_text, "en-AU-NatashaNeural", 1.0)
    assert calls == 3
