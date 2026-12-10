"""
Audio Coordinator Engine and State Machine for EDITH.
Unifies sounddevice input, openWakeWord, Silero VAD, faster-whisper, and Piper TTS.
"""

from __future__ import annotations
import asyncio
from collections import deque
import queue
import time
from typing import Optional
import numpy as np
from loguru import logger

from voice_worker.config import worker_settings
from voice_worker.ipc_client import VoiceIPCClient
from voice_worker.wakeword import WakeWordDetector
from voice_worker.vad import VoiceActivityDetector
from voice_worker.stt import SpeechTranscriber
from voice_worker.tts import SpeechSynthesizer
from voice_worker.wake_phrases import load_settings, match_wake, sanitize, save_settings
from pathlib import Path

_PROJECT_ROOT = Path(__file__).resolve().parent.parent


class VoiceEngine:
    def __init__(self, ipc: VoiceIPCClient):
        self.ipc = ipc
        self.state: str = "idle"  # idle, listening, processing, speaking, muted
        self.audio_queue: queue.Queue = queue.Queue(maxsize=100)
        self.utterance_chunks: list[np.ndarray] = []
        # 640ms pre-roll ring buffer (8 x 80ms chunks) so first 1-2 words are never clipped
        self.pre_roll_buffer: deque[np.ndarray] = deque(maxlen=8)

        # Subsystems
        ww = worker_settings.wake_word
        self.wakeword = WakeWordDetector(
            model_name=ww.model_name,
            threshold=ww.threshold,
            allow_pretrained=ww.allow_pretrained_models,
        )
        self.vad = VoiceActivityDetector(
            sample_rate=worker_settings.audio.sample_rate,
            min_silence_duration_ms=worker_settings.vad.min_silence_duration_ms,
        )
        self.stt = SpeechTranscriber(worker_settings.stt)
        self.tts = SpeechSynthesizer(worker_settings.tts)

        # Wake phrase spotting ("Hey EDITH", "Hi Bulbasaur", ...)
        self.wake_file = ww.settings_file if ww.settings_file.is_absolute() else _PROJECT_ROOT / ww.settings_file
        self.wake_settings = load_settings(self.wake_file)
        self.spot_vad = VoiceActivityDetector(
            sample_rate=worker_settings.audio.sample_rate,
            min_silence_duration_ms=ww.spot_silence_ms,
        )
        self.spot_chunks: list[np.ndarray] = []
        self.spotter: Optional[SpeechTranscriber] = None
        if ww.spotter_model and ww.spotter_model != worker_settings.stt.model_size:
            try:
                spotter = SpeechTranscriber(worker_settings.stt.model_copy(
                    update={"model_size": ww.spotter_model, "threads": 2}))
                self.spotter = spotter if spotter.model is not None else None
            except Exception as e:
                logger.warning(f"Wake spotter model unavailable ({e}); using the main STT model.")
        self._spot_busy = False

        self._running = False
        self._input_stream = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._listen_started = 0.0
        self._state_since = time.monotonic()
        self._heard_speech = False
        self.listen_timeout_s = 7.0  # give up if nothing is said after the wake phrase

    def _audio_callback(self, indata, frames, time_info, status):
        """sounddevice real-time input stream callback."""
        if status:
            logger.debug(f"Audio stream status: {status}")
        if self._running:
            # Never block the real-time audio thread: drop the oldest chunk when full.
            try:
                self.audio_queue.put_nowait(indata.copy())
            except queue.Full:
                try:
                    self.audio_queue.get_nowait()
                    self.audio_queue.put_nowait(indata.copy())
                except (queue.Empty, queue.Full):
                    pass

    async def handle_backend_command(self, message: dict):
        """Processes commands coming from the FastAPI server."""
        msg_type = message.get("type")
        payload = message.get("payload", {})

        if msg_type == "SYNTHESIZE_AND_PLAY":
            text = payload.get("text", "")
            if text:
                await self.speak_response(text)

        elif msg_type == "CANCEL_PLAYBACK":
            self.tts.stop_playback()
            await self.set_state("idle")

        elif msg_type == "SET_WAKE_WORD_ENABLED":
            enabled = payload.get("enabled", True)
            self.wakeword.set_active(enabled)
            self.wake_settings["enabled"] = bool(enabled)
            logger.info(f"Wake-word active state set to: {enabled}")

        elif msg_type == "SET_WAKE_WORDS":
            # The backend already saved the file; payload carries the new settings.
            self.wake_settings = sanitize({**self.wake_settings, **(payload or {})})
            logger.info(f"Wake phrases updated: {self.wake_settings['phrases']}")

        elif msg_type == "START_LISTENING":
            # Push-to-talk from the app: skip the wake phrase.
            await self._begin_listening()

    async def _begin_listening(self, confidence: float = 1.0, phrase: str = "", pre_roll: bool = True):
        await self.set_state("listening")
        await self.ipc.send_event("WAKE_WORD_DETECTED", {"confidence": confidence, "phrase": phrase})
        # After a spotted phrase the wake words are already used up: start clean.
        self.utterance_chunks = list(self.pre_roll_buffer) if pre_roll else []
        self.vad.reset()
        self._listen_started = time.monotonic()
        self._heard_speech = False

    def _spot(self, audio: np.ndarray) -> Optional[dict]:
        """Transcribes a short idle burst and checks it for a wake phrase (runs in a thread)."""
        model = self.spotter or self.stt
        text = model.transcribe(audio, beam_size=1)
        if not text:
            return None
        ws = self.wake_settings
        hit = match_wake(text, ws["phrases"], ws["sensitivity"], ws.get("allow_name_only", True))
        if hit:
            hit["text"] = text
            if hit["command"] and model is not self.stt and len(hit["command"].split()) >= 7:
                # Long dictation: re-run with the more accurate main model (short commands are
                # fine from the small model and this saves ~2 s).
                full = self.stt.transcribe(audio)
                again = match_wake(full, ws["phrases"], ws["sensitivity"], ws.get("allow_name_only", True))
                if again and again["command"]:
                    hit["command"] = again["command"]
        return hit

    async def _handle_idle_chunk(self, audio_mono: np.ndarray):
        """Idle: watch for a wake phrase, either with a custom openWakeWord model or by spotting."""
        if not self.wake_settings.get("enabled", True) or not self.wakeword.is_active:
            return
        if self.wakeword.has_model:
            scores = self.wakeword.predict(audio_mono)
            if self.wakeword.is_triggered(scores):
                await self._begin_listening(max(scores.values()) if scores else 0.85)
            return
        if self._spot_busy:
            return
        res = self.spot_vad.process_chunk(audio_mono)
        ww = worker_settings.wake_word
        if res["speech_started"]:
            # Keep a little audio from before the voice started so the first word is whole.
            self.spot_chunks = list(self.pre_roll_buffer)[-4:]
        elif res["is_speech_active"] or res["speech_ended"]:
            self.spot_chunks.append(audio_mono)
        else:
            return
        seconds = len(self.spot_chunks) * worker_settings.audio.chunk_samples / worker_settings.audio.sample_rate
        if not res["speech_ended"] and seconds < ww.spot_max_seconds:
            return
        burst = np.concatenate(self.spot_chunks) if self.spot_chunks else np.zeros(0, dtype=np.int16)
        self.spot_chunks = []
        self.spot_vad.reset()
        if seconds < ww.spot_min_seconds:
            return
        self._spot_busy = True
        try:
            hit = await asyncio.to_thread(self._spot, burst)
        finally:
            self._spot_busy = False
        if not hit:
            return
        logger.info(f"Wake phrase '{hit['phrase']}' heard as '{hit['heard']}' (score {hit['score']}).")
        command = hit["command"]
        if command and len(command.split()) >= 2:
            # "Hey EDITH, open VS Code" in one breath: run it straight away.
            await self.ipc.send_event("WAKE_WORD_DETECTED", {"confidence": hit["score"], "phrase": hit["phrase"]})
            await self.set_state("processing")
            logger.info(f"User voice command: '{command}'")
            await self.ipc.send_event("USER_SPEECH_FINAL", {"text": command, "wake_phrase": hit["phrase"]})
        else:
            await self._begin_listening(hit["score"], hit["phrase"], pre_roll=False)

    async def set_state(self, new_state: str):
        """Updates internal state and broadcasts to UI."""
        if self.state != new_state:
            self.state = new_state
            self._state_since = time.monotonic()
            logger.info(f"Voice state transitioned to: [{new_state.upper()}]")
            await self.ipc.send_event("VOICE_STATE_CHANGED", {"state": new_state})

    async def speak_response(self, text: str):
        """Speaks AI response with acoustic feedback suppression."""
        await self.set_state("speaking")
        # Suppress wake word while speaking
        self.wakeword.set_active(False)

        def _on_start():
            pass

        loop = asyncio.get_running_loop()

        def _on_finish():
            # Restore wake word after playback finishes (called from the playback thread)
            self.wakeword.set_active(True)
            self.spot_vad.reset()
            self.spot_chunks = []
            if self.state == "speaking":
                asyncio.run_coroutine_threadsafe(self.set_state("idle"), loop)

        self.tts.play_audio(text, on_start=_on_start, on_finish=_on_finish)

    async def process_audio_loop(self):
        """Main non-blocking audio event loop."""
        self._running = True
        logger.info("Voice processing event loop started.")

        while self._running:
            try:
                # Get next 80ms chunk
                chunk = await asyncio.to_thread(self.audio_queue.get, timeout=0.1)
            except queue.Empty:
                await asyncio.sleep(0.01)
                continue

            # Flatten chunk to 1D and preserve in rolling pre-roll buffer
            audio_mono = chunk.flatten()
            self.pre_roll_buffer.append(audio_mono)

            # Skip processing if currently speaking (echo protection)
            if self.tts.is_speaking:
                # Check for high-energy barge-in
                vad_res = self.vad.process_chunk(audio_mono)
                if vad_res["rms"] > 0.08:  # User speaking loudly over TTS
                    logger.info("Barge-in detected! Stopping speech playback...")
                    self.tts.stop_playback()
                    await self.set_state("listening")
                    self.utterance_chunks = list(self.pre_roll_buffer)
                    self.vad.reset()
                    self._listen_started = time.monotonic()
                    self._heard_speech = True
                continue

            # Never stay stuck in "processing" if the backend never answers.
            if self.state == "processing" and time.monotonic() - self._state_since > 60:
                logger.warning("No reply from the backend for 60 s. Returning to idle.")
                await self.set_state("idle")

            # State 1: IDLE - Listening for a wake phrase ("Hey EDITH", "Hi Bulbasaur", ...)
            if self.state == "idle":
                await self._handle_idle_chunk(audio_mono)

            # State 2: LISTENING - Recording speech utterance until endpointing
            elif self.state == "listening":
                self.utterance_chunks.append(audio_mono)
                vad_res = self.vad.process_chunk(audio_mono)
                if vad_res["has_speech"]:
                    self._heard_speech = True

                # Send live visualizer level to UI
                await self.ipc.send_event("AUDIO_LEVEL", {"level": vad_res["visual_level"]})

                if not self._heard_speech and time.monotonic() - self._listen_started > self.listen_timeout_s:
                    logger.info("Nothing said after the wake phrase. Returning to idle.")
                    self.utterance_chunks = []
                    await self.set_state("idle")
                    continue

                # Speech finished (VAD detected trailing silence)
                if vad_res["speech_ended"]:
                    await self.set_state("processing")
                    # Concatenate accumulated audio chunks
                    full_utterance = np.concatenate(self.utterance_chunks)
                    self.utterance_chunks = []

                    # Transcribe via faster-whisper in background thread
                    transcribed_text = await asyncio.to_thread(
                        self.stt.transcribe, full_utterance
                    )
                    # Drop a repeated wake phrase ("Hey EDITH, hey EDITH, open Spotify")
                    ws = self.wake_settings
                    hit = match_wake(transcribed_text, ws["phrases"], ws["sensitivity"], False)
                    if hit:
                        transcribed_text = hit["command"]

                    if transcribed_text.strip():
                        logger.info(f"User voice command: '{transcribed_text}'")
                        await self.ipc.send_event(
                            "USER_SPEECH_FINAL", {"text": transcribed_text}
                        )
                    else:
                        logger.info("No audible speech transcribed. Returning to idle.")
                        await self.set_state("idle")

            await asyncio.sleep(0.001)

    async def start(self):
        """Initializes sounddevice microphone input stream and starts worker."""
        try:
            import sounddevice as sd
            self._input_stream = sd.InputStream(
                samplerate=worker_settings.audio.sample_rate,
                channels=worker_settings.audio.channels,
                dtype="int16",
                blocksize=worker_settings.audio.chunk_samples,
                callback=self._audio_callback,
            )
            self._input_stream.start()
            logger.info(f"Microphone input stream opened at {worker_settings.audio.sample_rate}Hz.")
        except Exception as e:
            logger.warning(f"Could not open hardware microphone: {e}. Audio will run in simulation mode.")

        # Hook IPC command handler
        self.ipc.set_command_handler(self.handle_backend_command)

        # Run both IPC connection loop and audio processing loop concurrently
        await asyncio.gather(
            self.ipc.connect_loop(),
            self.process_audio_loop(),
        )

    def stop(self):
        self._running = False
        if self._input_stream:
            self._input_stream.stop()
            self._input_stream.close()
        self.ipc.stop()

