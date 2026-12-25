"""
Neural Text-to-Speech (Edge-TTS) and Female English Voice Pack API for EDITH.
"""

from __future__ import annotations
import asyncio
from collections import OrderedDict
import io
import json
import os
import re
import sys
import wave
from pathlib import Path
from typing import List, Optional, Tuple
import httpx
import numpy as np
from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from loguru import logger

from edith.config import find_project_root, settings
from edith.providers.manager import model_manager

router = APIRouter(prefix="/voice", tags=["Voice"])


class VoicePackInfo(BaseModel):
    id: str
    name: str
    locale: str
    accent: str
    description: str


FEMALE_ENGLISH_VOICE_PACKS: List[VoicePackInfo] = [
    VoicePackInfo(
        id="en-GB-SoniaNeural",
        name="Sonia (UK)",
        locale="en-GB",
        accent="British English",
        description="Warm, composed British female assistant voice",
    ),
    VoicePackInfo(
        id="en-GB-LibbyNeural",
        name="Libby (UK)",
        locale="en-GB",
        accent="British English",
        description="Bright, friendly British female voice",
    ),
    VoicePackInfo(
        id="en-US-JennyNeural",
        name="Jenny (US)",
        locale="en-US",
        accent="American English",
        description="Natural, conversational American female voice",
    ),
    VoicePackInfo(
        id="en-US-AriaNeural",
        name="Aria (US)",
        locale="en-US",
        accent="American English",
        description="Expressive, crisp American female voice",
    ),
    VoicePackInfo(
        id="en-AU-NatashaNeural",
        name="Natasha (AU)",
        locale="en-AU",
        accent="Australian English",
        description="Smooth, articulate Australian female voice",
    ),
    VoicePackInfo(
        id="en-IN-NeerjaNeural",
        name="Neerja (IN)",
        locale="en-IN",
        accent="Indian English",
        description="Clear, expressive Indian English female voice",
    ),
]

_VALID_VOICE_IDS = {v.id for v in FEMALE_ENGLISH_VOICE_PACKS}
_VALID_STT_PROVIDERS = {"auto", "groq", "local"}
_VALID_LOCAL_STT_MODELS = {"tiny.en", "base.en", "small.en"}
_VALID_TTS_ENGINES = {"device", "neural"}
GROQ_WHISPER_MODEL = "whisper-large-v3-turbo"
_TTS_CACHE_MAX = 40
_TTS_CACHE_MAX_CHARS = 180
DEFAULT_VOICE_ID = "en-AU-NatashaNeural"
DEFAULT_STT_PROVIDER = "auto"
DEFAULT_LOCAL_STT_MODEL = "base.en"
DEFAULT_TTS_ENGINE = "device"
_VOICE_SETTINGS_PATH = find_project_root() / "data" / "voice_settings.json"


def _load_voice_settings() -> dict:
    """Loads persisted voice settings from disk, falling back to fast defaults."""
    state = {
        "active_voice": DEFAULT_VOICE_ID,
        "rate": 1.0,
        "stt_provider": DEFAULT_STT_PROVIDER,
        "local_stt_model": DEFAULT_LOCAL_STT_MODEL,
        "tts_engine": DEFAULT_TTS_ENGINE,
    }
    try:
        if _VOICE_SETTINGS_PATH.exists():
            saved = json.loads(_VOICE_SETTINGS_PATH.read_text(encoding="utf-8"))
            v_id = saved.get("active_voice")
            if isinstance(v_id, str) and v_id in _VALID_VOICE_IDS:
                state["active_voice"] = v_id
            rate = saved.get("rate")
            if isinstance(rate, (int, float)) and 0.5 <= float(rate) <= 1.5:
                state["rate"] = round(float(rate), 2)
            stt_p = saved.get("stt_provider")
            if isinstance(stt_p, str) and stt_p in _VALID_STT_PROVIDERS:
                state["stt_provider"] = stt_p
            local_m = saved.get("local_stt_model")
            if isinstance(local_m, str) and local_m in _VALID_LOCAL_STT_MODELS:
                state["local_stt_model"] = local_m
            tts_e = saved.get("tts_engine")
            if isinstance(tts_e, str) and tts_e in _VALID_TTS_ENGINES:
                state["tts_engine"] = tts_e
    except Exception as e:
        logger.warning(f"Could not load saved voice settings: {e}")
    return state


def _save_voice_settings(state: dict) -> None:
    """Persists active voice pack, rate, STT, and TTS settings to disk."""
    try:
        _VOICE_SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
        _VOICE_SETTINGS_PATH.write_text(json.dumps(state, indent=2), encoding="utf-8")
    except Exception as e:
        logger.warning(f"Could not persist voice settings: {e}")


# Active voice configuration (loaded from disk on startup)
_voice_state = _load_voice_settings()
_tts_cache: "OrderedDict[Tuple[str, float, str], bytes]" = OrderedDict()


class VoiceSettingsUpdate(BaseModel):
    active_voice: Optional[str] = None
    rate: Optional[float] = Field(default=None, ge=0.5, le=1.5)
    stt_provider: Optional[str] = None
    local_stt_model: Optional[str] = None
    tts_engine: Optional[str] = None


class SynthesizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=4000)
    voice: Optional[str] = None
    rate: Optional[float] = Field(default=None, ge=0.5, le=1.5)


class SummarizeSpeechRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=12000)


def _fallback_spoken_summary(raw: str) -> str:
    """Clean, natural fallback summary when LLM summarization is unavailable."""
    text = re.sub(r"```[\s\S]*?```", " ", raw or "")
    text = re.sub(r"https?://\S+", " ", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"[`*_#|>{}\[\]]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if len(s.strip()) > 2]
    summary = " ".join(sentences[:2]) if sentences else text[:220]
    if len(summary) > 260:
        summary = summary[:257].rsplit(" ", 1)[0].rstrip(",;:") + "."
    return summary


def _format_edge_rate(rate: float) -> str:
    """Converts a 0.5-1.5 multiplier into Edge-TTS percentage string (e.g. +0%, -20%)."""
    pct = int(round((rate - 1.0) * 100))
    return f"{pct:+d}%"


def _voice_settings_payload() -> dict:
    return {
        "active_voice": _voice_state["active_voice"],
        "rate": _voice_state["rate"],
        "stt_provider": _voice_state["stt_provider"],
        "local_stt_model": _voice_state["local_stt_model"],
        "tts_engine": _voice_state["tts_engine"],
        "groq_stt_available": bool(os.environ.get("GROQ_API_KEY", "").strip()),
        "groq_stt_model": GROQ_WHISPER_MODEL,
    }


@router.get("/packs")
async def get_voice_packs():
    """Returns curated female English voice packs and current STT/TTS settings."""
    return {
        **_voice_settings_payload(),
        "packs": [p.model_dump() for p in FEMALE_ENGLISH_VOICE_PACKS],
    }


@router.post("/settings")
async def update_voice_settings(payload: VoiceSettingsUpdate):
    """Updates and persists voice pack, speaking rate, STT provider/model, and TTS engine."""
    global _backend_stt_model, _backend_stt_model_name

    if payload.active_voice is not None:
        if payload.active_voice not in _VALID_VOICE_IDS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported voice pack '{payload.active_voice}'.",
            )
        _voice_state["active_voice"] = payload.active_voice

    if payload.rate is not None:
        _voice_state["rate"] = round(payload.rate, 2)

    if payload.stt_provider is not None:
        if payload.stt_provider not in _VALID_STT_PROVIDERS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported STT provider '{payload.stt_provider}'. Use auto, groq, or local.",
            )
        _voice_state["stt_provider"] = payload.stt_provider

    if payload.local_stt_model is not None:
        if payload.local_stt_model not in _VALID_LOCAL_STT_MODELS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported local STT model '{payload.local_stt_model}'. Use tiny.en, base.en, or small.en.",
            )
        if payload.local_stt_model != _voice_state["local_stt_model"]:
            _backend_stt_model = None
            _backend_stt_model_name = None
        _voice_state["local_stt_model"] = payload.local_stt_model

    if payload.tts_engine is not None:
        if payload.tts_engine not in _VALID_TTS_ENGINES:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported TTS engine '{payload.tts_engine}'. Use device or neural.",
            )
        _voice_state["tts_engine"] = payload.tts_engine

    _save_voice_settings(_voice_state)
    return _voice_settings_payload()


@router.post("/summarize")
async def summarize_for_speech(payload: SummarizeSpeechRequest):
    """Summarizes an assistant response via the LLM into clear, friendly human speech."""
    u_name = settings.user.name or "Priyan"
    u_title = settings.user.title or "Boss"
    prompt_messages = [
        {
            "role": "system",
            "content": (
                "You are EDITH speaking out loud to your user.\n"
                f"Rewrite the given assistant response into 1 or 2 short, warm, friendly human sentences that are super easy to understand when heard.\n"
                f"Naturally address the user as '{u_title}' or '{u_name}' when fitting (never 'Sir').\n"
                "Rules:\n"
                "- Do NOT read markdown, code, file paths, URLs, symbols, or bullet lists verbatim.\n"
                "- Summarize the real takeaway plainly like a helpful human friend.\n"
                "- Output ONLY the spoken sentences (no quotes, no labels)."
            ),
        },
        {
            "role": "user",
            "content": f"Summarize this response for spoken voice output:\n\n{payload.text[:6000]}",
        },
    ]
    try:
        spoken = await model_manager.generate_with_fallback(
            prompt_messages,
            temperature=0.4,
            max_tokens=160,
        )
        cleaned = _fallback_spoken_summary(spoken)
        if cleaned:
            return {"spoken_text": cleaned, "summarized": True}
    except Exception as e:
        logger.warning(f"LLM voice summarization fell back to local cleaner: {e}")

    return {"spoken_text": _fallback_spoken_summary(payload.text), "summarized": False}


async def _synthesize_edge_mp3(text: str, voice: Optional[str], rate: Optional[float]) -> bytes:
    selected_voice = voice if (voice and voice in _VALID_VOICE_IDS) else _voice_state["active_voice"]
    selected_rate = round(float(rate if rate is not None else _voice_state["rate"]), 2)
    cacheable = len(text) <= _TTS_CACHE_MAX_CHARS
    cache_key = (selected_voice, selected_rate, text)
    if cacheable and cache_key in _tts_cache:
        _tts_cache.move_to_end(cache_key)
        return _tts_cache[cache_key]

    rate_str = _format_edge_rate(selected_rate)

    import edge_tts

    communicate = edge_tts.Communicate(text, selected_voice, rate=rate_str)
    audio_buffer = io.BytesIO()
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio_buffer.write(chunk["data"])

    audio_bytes = audio_buffer.getvalue()
    if not audio_bytes:
        raise RuntimeError("Edge-TTS returned empty audio stream.")

    if cacheable:
        _tts_cache[cache_key] = audio_bytes
        _tts_cache.move_to_end(cache_key)
        while len(_tts_cache) > _TTS_CACHE_MAX:
            _tts_cache.popitem(last=False)
    return audio_bytes


@router.get("/synthesize")
async def synthesize_speech_get(
    text: str = Query(..., min_length=1, max_length=4000),
    voice: Optional[str] = Query(default=None),
    rate: Optional[float] = Query(default=None, ge=0.5, le=1.5),
):
    """GET endpoint for streaming Edge-TTS MP3 directly in native MediaPlayer."""
    try:
        audio_bytes = await _synthesize_edge_mp3(text, voice, rate)
        return Response(
            content=audio_bytes,
            media_type="audio/mpeg",
            headers={"Cache-Control": "no-store"},
        )
    except Exception as e:
        logger.warning(f"Edge-TTS GET synthesis failed: {e}")
        raise HTTPException(status_code=503, detail=f"TTS synthesis unavailable: {e}")


@router.post("/synthesize")
async def synthesize_speech(payload: SynthesizeRequest):
    """Synthesizes speech using Edge-TTS neural voices and returns MP3 audio bytes."""
    try:
        audio_bytes = await _synthesize_edge_mp3(payload.text, payload.voice, payload.rate)
        return Response(
            content=audio_bytes,
            media_type="audio/mpeg",
            headers={"Cache-Control": "no-store"},
        )
    except Exception as e:
        logger.warning(f"Edge-TTS synthesis failed: {e}")
        raise HTTPException(status_code=503, detail=f"TTS synthesis unavailable: {e}")


_backend_stt_model = None
_backend_stt_model_name: Optional[str] = None


def _ensure_project_root_on_path() -> None:
    root_str = str(find_project_root())
    if root_str not in sys.path:
        sys.path.insert(0, root_str)


def _active_local_stt_model_name() -> str:
    return _voice_state.get("local_stt_model") or settings.voice.stt.model_size or DEFAULT_LOCAL_STT_MODEL


def _get_backend_stt():
    global _backend_stt_model, _backend_stt_model_name
    target_model = _active_local_stt_model_name()
    if _backend_stt_model is None or _backend_stt_model_name != target_model:
        _ensure_project_root_on_path()
        from voice_worker.stt import SpeechTranscriber
        from voice_worker.config import STTWorkerConfig

        cfg = STTWorkerConfig(model_size=target_model)
        _backend_stt_model = SpeechTranscriber(cfg)
        _backend_stt_model_name = target_model
    return _backend_stt_model


def _transcribe_groq_whisper_sync(raw_bytes: bytes, api_key: str) -> str:
    """Fast cloud STT using Groq Whisper Turbo with EDITH domain normalization."""
    _ensure_project_root_on_path()
    from voice_worker.stt import normalize_edith_transcript

    with httpx.Client(timeout=15.0) as client:
        res = client.post(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {api_key}"},
            data={
                "model": GROQ_WHISPER_MODEL,
                "language": "en",
                "response_format": "json",
            },
            files={"file": ("audio.wav", raw_bytes, "audio/wav")},
        )
    if res.status_code != 200:
        raise RuntimeError(f"Groq Whisper HTTP {res.status_code}: {res.text[:200]}")
    text = (res.json().get("text") or "").strip()
    return normalize_edith_transcript(text)


def _transcribe_wav_bytes_sync(raw_bytes: bytes) -> str:
    _ensure_project_root_on_path()
    from voice_worker.stt import normalize_edith_transcript

    with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
        sample_rate = wf.getframerate()
        n_frames = wf.getnframes()
        pcm = wf.readframes(n_frames)

    audio_i16 = np.frombuffer(pcm, dtype=np.int16)
    if audio_i16.size == 0:
        return ""

    stt = _get_backend_stt()
    if stt.model is None:
        return ""
    return normalize_edith_transcript(stt.transcribe(audio_i16, sample_rate=sample_rate))


@router.post("/transcribe")
async def transcribe_audio(file: UploadFile = File(...)):
    """Transcribes uploaded 16kHz mono PCM WAV audio using Groq Whisper (default) or local faster-whisper."""
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty audio payload.")

    pref = _voice_state.get("stt_provider", DEFAULT_STT_PROVIDER)
    groq_key = os.environ.get("GROQ_API_KEY", "").strip()
    use_groq = pref in ("auto", "groq") and bool(groq_key)

    provider_used = "local"
    model_used = _active_local_stt_model_name()
    try:
        if use_groq:
            try:
                text = await asyncio.to_thread(_transcribe_groq_whisper_sync, raw, groq_key)
                provider_used = "groq"
                model_used = GROQ_WHISPER_MODEL
            except Exception as groq_err:
                logger.warning(f"Groq Whisper STT failed; falling back to local faster-whisper: {groq_err}")
                text = await asyncio.to_thread(_transcribe_wav_bytes_sync, raw)
                provider_used = "local"
                model_used = _active_local_stt_model_name()
        else:
            text = await asyncio.to_thread(_transcribe_wav_bytes_sync, raw)

        wake = _wake_match(text)
        return {
            "text": text,
            "provider": provider_used,
            "model": model_used,
            "wake": wake,
            # What to send to chat: the words after the wake phrase, or everything.
            "command": wake["command"] if wake else text,
        }
    except wave.Error as e:
        raise HTTPException(status_code=400, detail=f"Invalid WAV audio: {e}")
    except Exception as e:
        logger.warning(f"Backend Whisper transcribe error: {e}")
        raise HTTPException(status_code=500, detail=f"Transcription failed: {e}")


# ── Wake words ("Hey EDITH", "Hi EDITH", "Hey Bulbasaur", "Hi Bulbasaur", or your own) ──

_WAKE_FILE = find_project_root() / "data" / "wake_words.json"


def _wake_settings() -> dict:
    _ensure_project_root_on_path()
    from voice_worker.wake_phrases import load_settings
    return load_settings(_WAKE_FILE)


def _wake_match(text: str) -> Optional[dict]:
    _ensure_project_root_on_path()
    from voice_worker.wake_phrases import match_wake
    ws = _wake_settings()
    if not text or not ws.get("enabled", True):
        return None
    return match_wake(text, ws["phrases"], ws["sensitivity"], ws.get("allow_name_only", True))


class WakeWordsUpdate(BaseModel):
    enabled: Optional[bool] = None
    phrases: Optional[List[str]] = Field(default=None, max_length=12)
    sensitivity: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    allow_name_only: Optional[bool] = None


class WakeCheckRequest(BaseModel):
    text: str = Field(..., max_length=2000)


@router.get("/wake-words")
async def get_wake_words():
    """Current wake phrases and how strictly they are matched."""
    return _wake_settings()


@router.put("/wake-words")
async def update_wake_words(payload: WakeWordsUpdate):
    """Changes the wake phrases. The desktop voice worker picks them up at once."""
    _ensure_project_root_on_path()
    from voice_worker.wake_phrases import save_settings
    from edith.api.websocket import manager as ws_manager

    current = _wake_settings()
    changes = payload.model_dump(exclude_none=True)
    if "phrases" in changes and not [p for p in changes["phrases"] if str(p).strip()]:
        raise HTTPException(status_code=400, detail="Keep at least one wake phrase.")
    saved = save_settings(_WAKE_FILE, {**current, **changes})
    await ws_manager.broadcast("SET_WAKE_WORDS", saved)
    return saved


@router.post("/wake-check")
async def wake_check(payload: WakeCheckRequest):
    """Checks a transcript (phone / browser speech) for a wake phrase and returns the command part."""
    wake = _wake_match(payload.text)
    return {"wake": wake, "command": wake["command"] if wake else payload.text.strip()}
