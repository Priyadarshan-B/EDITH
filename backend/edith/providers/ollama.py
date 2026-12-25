"""
Ollama Provider Adapter for EDITH.
Communicates directly with the local Ollama daemon via async HTTP streaming.
"""

from __future__ import annotations
import asyncio
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import AsyncGenerator, List, Dict, Any, Optional
import httpx
from loguru import logger

from edith.providers.base import BaseLLMProvider, ProviderUnavailable
from edith.config import settings


def find_ollama_executable() -> Optional[str]:
    """Locates the Ollama CLI executable on PATH or default Windows install dir."""
    found = shutil.which("ollama")
    if found:
        return found
    if sys.platform == "win32":
        local_app = os.environ.get("LOCALAPPDATA", "")
        if local_app:
            candidate = Path(local_app) / "Programs" / "Ollama" / "ollama.exe"
            if candidate.is_file():
                return str(candidate)
    return None


async def ensure_ollama_running(
    base_url: str = "http://127.0.0.1:11434",
    wait_seconds: float = 25.0,
) -> bool:
    """Starts the local Ollama daemon in the background if it is not already reachable."""
    prov = OllamaProvider(base_url=base_url)
    if await prov.is_available():
        return True

    exe = find_ollama_executable()
    if not exe:
        logger.info("Ollama executable not found; local model auto-start skipped.")
        return False

    env = os.environ.copy()
    default_models_dir = Path("E:/DevTools/Ollama/models")
    if not env.get("OLLAMA_MODELS") and default_models_dir.is_dir():
        env["OLLAMA_MODELS"] = str(default_models_dir)

    kwargs: Dict[str, Any] = {
        "env": env,
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = (
            getattr(subprocess, "CREATE_NO_WINDOW", 0)
            | getattr(subprocess, "DETACHED_PROCESS", 0)
        )
    else:
        kwargs["start_new_session"] = True

    try:
        logger.info(f"Starting local Ollama daemon ({exe})...")
        subprocess.Popen([exe, "serve"], **kwargs)
    except Exception as e:
        logger.warning(f"Could not launch Ollama daemon: {e}")
        return False

    deadline = asyncio.get_running_loop().time() + max(0.0, wait_seconds)
    while asyncio.get_running_loop().time() < deadline:
        await asyncio.sleep(0.5)
        if await prov.is_available():
            logger.info("Local Ollama daemon is ready.")
            return True

    logger.warning(f"Ollama daemon did not respond within {wait_seconds:.0f}s.")
    return False


class OllamaProvider(BaseLLMProvider):
    """Integrates local Ollama models (Gemma 4, Qwen 2.5, Llama 3.2, etc.)."""

    def __init__(
        self,
        model_name: Optional[str] = None,
        base_url: str = "http://127.0.0.1:11434",
        num_threads: int = 6,
        config: Optional[Dict[str, Any]] = None,
    ):
        resolved_model = model_name or settings.models.local.routing_model or "gemma4:e2b"
        super().__init__(resolved_model, config)
        self.base_url = base_url.rstrip("/")
        self.num_threads = num_threads

    async def is_available(self) -> bool:
        """Verifies Ollama is running and responsive."""
        try:
            async with httpx.AsyncClient(timeout=2.0) as client:
                res = await client.get(f"{self.base_url}/api/tags")
                return res.status_code == 200
        except Exception:
            return False

    async def list_installed_models(self) -> List[str]:
        """Returns names of all models currently pulled into Ollama."""
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                res = await client.get(f"{self.base_url}/api/tags")
                if res.status_code == 200:
                    data = res.json()
                    return [m["name"] for m in data.get("models", [])]
        except Exception as e:
            logger.warning(f"Could not retrieve Ollama models list: {e}")
        return []

    async def generate_stream(
        self,
        messages: List[Dict[str, str]],
        temperature: float = 0.7,
        max_tokens: Optional[int] = None,
        **kwargs,
    ) -> AsyncGenerator[str, None]:
        """Streams tokens from Ollama /api/chat."""
        low_model = self.model_name.lower()
        is_thinking_model = any(
            k in low_model for k in ("gemma4", "qwen3", "deepseek-r1", "qwq")
        )

        payload: Dict[str, Any] = {
            "model": self.model_name,
            "messages": messages,
            "stream": True,
            "keep_alive": "15m",
            "options": {
                "temperature": temperature,
                "num_thread": self.num_threads,
                "num_ctx": settings.models.local.context_window,
            },
        }
        # Disable extended hidden thinking on reasoning models for snappy conversational chat
        if is_thinking_model:
            payload["think"] = False
        if max_tokens:
            payload["options"]["num_predict"] = max_tokens

        emitted = False
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=4.0)) as client:
                async with client.stream(
                    "POST",
                    f"{self.base_url}/api/chat",
                    json=payload,
                ) as response:
                    if response.status_code != 200:
                        err_text = (await response.aread()).decode("utf-8", errors="replace")
                        logger.warning(f"Ollama '{self.model_name}' returned {response.status_code}: {err_text[:200]}")
                        raise ProviderUnavailable(f"Ollama status {response.status_code}")

                    async for line in response.aiter_lines():
                        if not line:
                            continue
                        try:
                            chunk = json.loads(line)
                        except json.JSONDecodeError:
                            continue
                        if chunk.get("error"):
                            raise ProviderUnavailable(f"Ollama error: {chunk['error']}")
                        content = (chunk.get("message") or {}).get("content")
                        if content:
                            emitted = True
                            yield content
                        if chunk.get("done", False):
                            break
        except ProviderUnavailable:
            raise
        except (httpx.ConnectError, httpx.ConnectTimeout) as e:
            raise ProviderUnavailable("Local Ollama engine is not running") from e
        except Exception as e:
            if emitted:
                # Partial answer already delivered: stop quietly rather than restart on another provider.
                logger.warning(f"Ollama stream interrupted after partial output: {e}")
                return
            raise ProviderUnavailable(f"Ollama stream failed: {e}") from e

    async def generate(
        self,
        messages: List[Dict[str, str]],
        temperature: float = 0.7,
        max_tokens: Optional[int] = None,
        **kwargs,
    ) -> str:
        """Full non-streaming response."""
        chunks = []
        async for chunk in self.generate_stream(messages, temperature, max_tokens, **kwargs):
            chunks.append(chunk)
        return "".join(chunks)

