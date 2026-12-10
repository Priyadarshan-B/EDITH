"""
Speech-to-Text (STT) Subsystem using faster-whisper (CTranslate2).
Transcribes audio buffers locally and offline with EDITH domain biasing.
"""

from __future__ import annotations
import re
from typing import Optional
import numpy as np
from loguru import logger

from voice_worker.config import STTWorkerConfig

EDITH_INITIAL_PROMPT = (
    "Hey EDITH, Hi EDITH, Bulbasaur, Hey Bulbasaur, EDITH, Boss, workspace, database, SQLite, Ollama, "
    "MCP, Antigravity, git status, tasks, reminders, hardware diagnostic."
)

_PHONETIC_EDITH_PATTERNS = [
    (re.compile(r"\b(hey|hi|hello|ok|okay|yo|dear)\s+(idiot|idiots|edeth|eddie|edit|eddy|a death|eat it|e death)\b", re.IGNORECASE), r"\1 EDITH"),
    (re.compile(r"\b(e\.?\s*d\.?\s*i\.?\s*t\.?\s*h\.?|edeth|edith)\b", re.IGNORECASE), "EDITH"),
]


def normalize_edith_transcript(text: str) -> str:
    """Corrects common phonetic misrecognitions of 'EDITH' (e.g. 'Hey idiot' -> 'Hey EDITH')."""
    cleaned = (text or "").strip()
    if not cleaned:
        return ""
    for pattern, repl in _PHONETIC_EDITH_PATTERNS:
        cleaned = pattern.sub(repl, cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


class SpeechTranscriber:
    def __init__(self, config: Optional[STTWorkerConfig] = None):
        self.config = config or STTWorkerConfig()
        self.model = None
        self._init_model()

    def _init_model(self):
        """Loads faster-whisper model with appropriate quantization."""
        try:
            from faster_whisper import WhisperModel

            logger.info(
                f"Loading faster-whisper model '{self.config.model_size}' "
                f"(Device: {self.config.device}, Compute: {self.config.compute_type}, Threads: {self.config.threads})..."
            )
            self.model = WhisperModel(
                self.config.model_size,
                device=self.config.device,
                compute_type=self.config.compute_type,
                cpu_threads=self.config.threads,
                download_root="models/audio/whisper",
            )
            logger.info("faster-whisper model successfully initialized.")
        except Exception as e:
            logger.warning(f"Could not load faster-whisper model '{self.config.model_size}': {e}")
            self.model = None

    def transcribe(self, audio_data: np.ndarray, sample_rate: int = 16000, beam_size: Optional[int] = None) -> str:
        """
        Transcribes a raw audio buffer (numpy array float32 or int16) into normalized text.
        """
        if self.model is None:
            logger.warning("Whisper model not loaded. Returning empty transcription.")
            return ""

        try:
            if audio_data.dtype == np.int16:
                audio_float = audio_data.astype(np.float32) / 32768.0
            else:
                audio_float = audio_data.astype(np.float32)
            if sample_rate and sample_rate != 16000 and audio_float.size:
                # Whisper expects 16 kHz; resample other rates (e.g. 44.1/48 kHz phone audio).
                n_out = int(round(audio_float.size * 16000 / sample_rate))
                audio_float = np.interp(
                    np.linspace(0, audio_float.size - 1, n_out), np.arange(audio_float.size), audio_float
                ).astype(np.float32)

            kwargs = dict(
                beam_size=beam_size or getattr(self.config, "beam_size", 2) or 2,
                language="en",
                vad_filter=True,
                initial_prompt=EDITH_INITIAL_PROMPT,
                condition_on_previous_text=False,
            )
            try:
                segments, info = self.model.transcribe(
                    audio_float,
                    hotwords="EDITH, Bulbasaur, Boss, Ollama, SQLite, MCP",
                    **kwargs,
                )
            except TypeError:
                segments, info = self.model.transcribe(audio_float, **kwargs)

            raw_text = " ".join([seg.text.strip() for seg in segments]).strip()
            transcribed_text = normalize_edith_transcript(raw_text)
            logger.info(f"Transcription completed (Duration: {info.duration:.2f}s): '{transcribed_text}'")
            return transcribed_text

        except Exception as e:
            logger.error(f"Error during audio transcription: {e}")
            return ""
