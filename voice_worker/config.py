"""
Configuration parameters for the decoupled voice subsystem worker.
"""

from pathlib import Path
from pydantic import BaseModel


class AudioDeviceConfig(BaseModel):
    sample_rate: int = 16000
    channels: int = 1
    chunk_samples: int = 1280  # 80ms at 16kHz
    input_device_index: int = None
    output_device_index: int = None


class WakeWordWorkerConfig(BaseModel):
    model_name: str = "hey_edith"
    threshold: float = 0.75
    inference_framework: str = "onnx"
    # Phrase spotting (Whisper on short speech bursts) for "Hey/Hi EDITH", "Hey/Hi Bulbasaur"...
    settings_file: Path = Path("data/wake_words.json")
    spotter_model: str = "base.en"       # small + fast; falls back to the main STT model
    spot_silence_ms: int = 400            # end of a burst while idle
    spot_max_seconds: float = 6.0         # longest burst that is checked
    spot_min_seconds: float = 0.35        # shorter bursts are clicks / noise
    allow_pretrained_models: bool = False # bundled openWakeWord models wake on other names


class VADWorkerConfig(BaseModel):
    threshold: float = 0.5
    min_speech_duration_ms: int = 250
    min_silence_duration_ms: int = 600  # End of speech threshold


class STTWorkerConfig(BaseModel):
    model_size: str = "small.en"
    compute_type: str = "int8"
    device: str = "cpu"
    threads: int = 4
    beam_size: int = 2  # 1-2 is much faster than 5 with almost the same accuracy for commands


class TTSWorkerConfig(BaseModel):
    model_name: str = "en_GB-southern_english_female-low"
    speed: float = 0.5
    volume: float = 1.0


class VoiceWorkerSettings(BaseModel):
    ipc_ws_url: str = "ws://127.0.0.1:18425/ws/events"
    audio: AudioDeviceConfig = AudioDeviceConfig()
    wake_word: WakeWordWorkerConfig = WakeWordWorkerConfig()
    vad: VADWorkerConfig = VADWorkerConfig()
    stt: STTWorkerConfig = STTWorkerConfig()
    tts: TTSWorkerConfig = TTSWorkerConfig()
    models_dir: Path = Path("models/audio")


worker_settings = VoiceWorkerSettings()

