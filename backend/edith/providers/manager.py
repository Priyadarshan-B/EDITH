"""
Central Model Manager & Smart Router for EDITH.

Decides, per query, whether to answer with the local (offline) Ollama model or an
online cloud model (Groq, then Gemini), and falls back gracefully between them.

Routing modes (persisted in data/llm_routing.json, changeable from the app):
  - "auto"    : pick per query (default). Private / desktop / quick chat stays local;
                news, live facts, and heavy reasoning or code go online.
  - "offline" : always local first; cloud is only an emergency fallback.
  - "online"  : always cloud first; local is the fallback when the internet is down.

Only models that are actually installed in Ollama are ever used for local answers:
nothing is downloaded automatically.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import time
from dataclasses import dataclass, asdict
from typing import Any, AsyncGenerator, Dict, List, Optional, Tuple

from loguru import logger

from edith.config import settings, find_project_root
from edith.providers.base import BaseLLMProvider, ProviderUnavailable
from edith.providers.cloud_gemini import GeminiCloudProvider
from edith.providers.groq_provider import GroqProvider
from edith.providers.hardware import HardwareProfiler
from edith.providers.ollama import OllamaProvider

ROUTING_FILE = find_project_root() / "data" / "llm_routing.json"
VALID_MODES = ("auto", "offline", "online")

GROQ_ONLINE_MODEL = "openai/gpt-oss-120b"
GEMINI_ONLINE_MODEL = "gemini-2.5-flash"

# Local models we prefer, best first. The first installed one wins.
LOCAL_PREFERENCE = ("edith:latest", "edith", "qwen2.5:3b", "llama3.2:3b", "gemma4:e2b", "qwen2.5:7b")


@dataclass
class RouteDecision:
    mode: str          # "offline_local" | "online_cloud"
    provider: str      # "ollama" | "groq" | "gemini"
    model: str
    reason: str

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


# --------------------------------------------------------------------------- #
# Query classification
# --------------------------------------------------------------------------- #

_PRIVATE_OR_DESKTOP_RE = re.compile(
    r"\b("
    r"open|launch|start|close|kill|shutdown|restart|reboot|lock|"
    r"workspace|terminal|command|process|processes|active window|current window|foreground window|"
    r"cpu|ram|memory|disk|battery|diagnostic|pc status|system status|"
    r"virtual mouse|camera mouse|my tasks?|list tasks?|tasks?|reminders?|remind me|"
    r"my name|my preference|password|private|secret|screenshot|clipboard|volume|brightness|"
    r"my pc|my computer|my laptop|this pc|offline|"
    r"local file|read file|delete file|search files?|directory tree|folder tree|file path"
    r")\b",
    re.IGNORECASE,
)

# Cloud / web / connected-account requests that need fresh data or stronger tool/reasoning models.
_ONLINE_HINTS_RE = re.compile(
    r"\b("
    r"news|headline|headlines|latest|today'?s?|tonight|this week|right now|currently|current|"
    r"weather|forecast|stock|stocks|share price|price of|crypto|bitcoin|exchange rate|"
    r"score|match|who won|election|release date|search the web|search online|web search|"
    r"google|look up|lookup|online|trending|2025|2026|2027|"
    r"gmail|e-?mails?|inbox|unread|mail|mails|newsletter|"
    r"calendar|meeting|meetings|appointment|appointments|events?|schedule|agenda|freebusy|"
    r"github|repo|repos|repository|repositories|pull requests?|prs?|commits?|issues?|branch|branches"
    r")\b",
    re.IGNORECASE,
)

_HEAVY_HINTS_RE = re.compile(
    r"\b("
    r"write a|write me|generate|build|create a|code|function|script|program|debug|refactor|"
    r"algorithm|in detail|step by step|compare|analyse|analyze|essay|report|"
    r"plan for|translate|summarize|summarise|research|proof|calculate"
    r")\b",
    re.IGNORECASE,
)

_SMALL_TALK = re.compile(
    r"^(hi|hello|hey|yo|thanks|thank you|ok|okay|good (morning|afternoon|evening|night)|"
    r"how are you|what's up|whats up|bye|goodbye)\b",
    re.IGNORECASE,
)


def classify_query(prompt: str) -> Tuple[str, str]:
    """Returns ("offline" | "online", human-readable reason) for a user prompt."""
    low = (prompt or "").lower().strip()
    if not low:
        return "offline", "empty prompt"
    if _SMALL_TALK.match(low) and len(low.split()) <= 6:
        return "offline", "quick chat stays on the local model"
    # Cloud accounts (Gmail, Calendar, GitHub) and live web/news MUST route online even if
    # words like "open", "start", "file", or "unread" appear in the sentence.
    if _ONLINE_HINTS_RE.search(low):
        return "online", "needs live / connected-account data (cloud model)"
    if _PRIVATE_OR_DESKTOP_RE.search(low):
        return "offline", "personal / desktop request kept private on this PC"
    if _HEAVY_HINTS_RE.search(low) or len(low.split()) >= 40:
        return "online", "complex task: using the stronger cloud model"
    return "offline", "general question answered locally"


# --------------------------------------------------------------------------- #
# Connectivity
# --------------------------------------------------------------------------- #

_net_cache: Dict[str, Any] = {"ok": None, "at": 0.0}


async def internet_available(ttl: float = 30.0) -> bool:
    """Cheap cached reachability check (TCP connect to public DNS resolvers)."""
    now = time.monotonic()
    if _net_cache["ok"] is not None and now - _net_cache["at"] < ttl:
        return bool(_net_cache["ok"])

    async def _probe(host: str) -> bool:
        try:
            _r, w = await asyncio.wait_for(asyncio.open_connection(host, 443), timeout=1.5)
            w.close()
            return True
        except Exception:
            return False

    results = await asyncio.gather(_probe("1.1.1.1"), _probe("8.8.8.8"))
    ok = any(results)
    _net_cache.update(ok=ok, at=now)
    return ok


def soft_fallback_message() -> str:
    """Gentle reply used when no model at all can answer right now."""
    title = settings.user.title or "Boss"
    return (
        f"I'm sorry, {title} — I can't reach any of my thinking engines at the moment. "
        "My local model isn't responding and the online models are out of reach too.\n\n"
        "Nothing is lost, and your desktop controls, tasks and reminders still work. "
        "Give me a moment and try again, or check that Ollama is running on your PC."
    )


# --------------------------------------------------------------------------- #
# Manager
# --------------------------------------------------------------------------- #

class ModelManager:
    """Holds the active model selection, routing mode and the fallback policy."""

    def __init__(self):
        self.hardware = HardwareProfiler.detect_capabilities()
        self._manual_override = False
        self._installed_cache: Dict[str, Any] = {"models": [], "at": 0.0}
        self.routing_mode: str = self._load_routing_mode()
        self.active_provider_type: str = "ollama"
        self.active_model_name: str = settings.models.local.routing_model or LOCAL_PREFERENCE[0]
        self.active_provider: BaseLLMProvider = self._create_provider("ollama", self.active_model_name)
        self.last_route: Optional[RouteDecision] = None

    # ---- persistence -------------------------------------------------------

    @staticmethod
    def _load_routing_mode() -> str:
        try:
            data = json.loads(ROUTING_FILE.read_text(encoding="utf-8"))
            mode = str(data.get("mode", "auto")).lower()
            return mode if mode in VALID_MODES else "auto"
        except Exception:
            return "auto"

    def set_routing_mode(self, mode: str) -> str:
        mode = (mode or "auto").lower()
        if mode not in VALID_MODES:
            raise ValueError(f"mode must be one of {VALID_MODES}")
        self.routing_mode = mode
        # Choosing a routing mode hands control back to the smart router.
        self._manual_override = False
        try:
            ROUTING_FILE.parent.mkdir(parents=True, exist_ok=True)
            ROUTING_FILE.write_text(json.dumps({"mode": mode}), encoding="utf-8")
        except Exception as e:
            logger.warning(f"Could not persist routing mode: {e}")
        logger.info(f"LLM routing mode set to '{mode}'")
        return mode

    # ---- local model discovery --------------------------------------------

    @staticmethod
    def _match_installed_model(target: str, installed: List[str]) -> Optional[str]:
        """Matches exact tag or base family name against installed Ollama models."""
        if not target or not installed:
            return None
        low = {m.lower(): m for m in installed}
        t = target.lower()
        if t in low:
            return low[t]
        if f"{t}:latest" in low:
            return low[f"{t}:latest"]
        base = t.split(":", 1)[0]
        for m in installed:
            if m.lower().split(":", 1)[0] == base:
                return m
        return None

    async def installed_local_models(self, ttl: float = 20.0) -> List[str]:
        now = time.monotonic()
        if self._installed_cache["models"] and now - self._installed_cache["at"] < ttl:
            return list(self._installed_cache["models"])
        prov = OllamaProvider(base_url=settings.models.local.ollama_base_url)
        models: List[str] = []
        if await prov.is_available():
            models = await prov.list_installed_models()
        self._installed_cache.update(models=models, at=now)
        return models

    async def resolve_local_model(self) -> Optional[str]:
        """Best installed local model: the manual pick, then config, then preference list."""
        installed = await self.installed_local_models()
        if not installed:
            return None
        candidates: List[str] = []
        if self._manual_override and self.active_provider_type == "ollama":
            candidates.append(self.active_model_name)
        candidates += [
            settings.models.local.routing_model or "",
            *LOCAL_PREFERENCE,
            settings.models.local.complex_model or "",
        ]
        for c in candidates:
            hit = self._match_installed_model(c, installed)
            if hit:
                return hit
        return installed[0]

    async def auto_select_local_model(self) -> str:
        """Startup hook: point the active local model at something that is installed."""
        if self._manual_override and self.active_provider_type != "ollama":
            return self.active_model_name
        chosen = await self.resolve_local_model()
        if chosen and (chosen != self.active_model_name or self.active_provider_type != "ollama"):
            logger.info(f"Local model resolved to installed '{chosen}'")
            self.active_provider_type = "ollama"
            self.active_model_name = chosen
            self.active_provider = self._create_provider("ollama", chosen)
        return self.active_model_name

    # ---- provider factory --------------------------------------------------

    def _create_provider(self, provider_type: str, model_name: str) -> BaseLLMProvider:
        if provider_type == "groq":
            return GroqProvider(model_name=model_name)
        if provider_type == "gemini":
            return GeminiCloudProvider(model_name=model_name)
        threads = 6 if not self.hardware.get("has_cuda") else 4
        return OllamaProvider(
            model_name=model_name,
            base_url=settings.models.local.ollama_base_url,
            num_threads=threads,
        )

    @staticmethod
    def _infer_provider_type(model_name: str) -> str:
        low = model_name.lower().strip()
        if low.startswith("gemini"):
            return "gemini"
        if low.startswith(("openai/", "qwen/", "meta-llama/", "moonshotai/")) or any(
            k in low for k in ("versatile", "instant", "mixtral", "gpt-oss", "allam")
        ):
            return "groq"
        return "ollama"

    async def switch_model(self, model_name: str, provider_type: Optional[str] = None) -> Dict[str, Any]:
        """User picked a specific model in the app: honour it first, keep fallbacks behind it."""
        if provider_type is None:
            installed = await self.installed_local_models(ttl=0)
            matched = self._match_installed_model(model_name, installed)
            if matched:
                provider_type, model_name = "ollama", matched
            else:
                provider_type = self._infer_provider_type(model_name)

        logger.info(f"Switching active model to '{model_name}' (Provider: {provider_type})")
        self._manual_override = True
        self.active_provider = self._create_provider(provider_type, model_name)
        self.active_model_name = model_name
        self.active_provider_type = provider_type
        return {
            "status": "success",
            "active_model": self.active_model_name,
            "provider": self.active_provider_type,
            "available": await self.active_provider.is_available(),
        }

    # ---- model catalogue for the UI ----------------------------------------

    async def get_available_models(self) -> Dict[str, Any]:
        installed = await self.installed_local_models()
        has_gemini = bool(os.environ.get("GEMINI_API_KEY", "").strip())
        has_groq = bool(os.environ.get("GROQ_API_KEY", "").strip())
        online = await internet_available()

        local_list = [
            {"name": m, "description": "Installed local model (offline, private)", "type": "local", "installed": True}
            for m in installed
        ]
        resolved_local = await self.resolve_local_model()
        return {
            "active_model": self.active_model_name if self._manual_override else (resolved_local or self.active_model_name),
            "active_provider": self.active_provider_type,
            "manual_override": self._manual_override,
            "routing_mode": self.routing_mode,
            "internet": online,
            "local_engine": bool(installed),
            "installed_local_models": installed,
            "suggested_local_models": local_list,
            "cloud_models": [
                {"name": GROQ_ONLINE_MODEL, "description": "Groq GPT-OSS 120B: strong, very fast", "provider": "groq", "available": has_groq and online},
                {"name": "openai/gpt-oss-20b", "description": "Groq GPT-OSS 20B: fastest cloud", "provider": "groq", "available": has_groq and online},
                {"name": "llama-3.3-70b-versatile", "description": "Groq Llama 3.3 70B", "provider": "groq", "available": has_groq and online},
                {"name": GEMINI_ONLINE_MODEL, "description": "Google Gemini 2.5 Flash", "provider": "gemini", "available": has_gemini and online},
            ],
            "hardware_mode": "cuda_accelerated" if self.hardware.get("has_cuda") else "cpu_efficient",
        }

    def get_provider(self) -> BaseLLMProvider:
        return self.active_provider

    # ---- routing -----------------------------------------------------------

    async def plan_route(
        self,
        prompt: str,
        prefer: Optional[str] = None,
    ) -> List[Tuple[BaseLLMProvider, RouteDecision]]:
        """Ordered list of (provider, decision) to try for this prompt."""
        local_model = await self.resolve_local_model()
        online = await internet_available()
        has_groq = bool(os.environ.get("GROQ_API_KEY", "").strip())
        has_gemini = bool(os.environ.get("GEMINI_API_KEY", "").strip())

        local: List[Tuple[BaseLLMProvider, RouteDecision]] = []
        if local_model:
            local.append((
                self._create_provider("ollama", local_model),
                RouteDecision("offline_local", "ollama", local_model, ""),
            ))
        cloud: List[Tuple[BaseLLMProvider, RouteDecision]] = []
        if online and has_groq:
            cloud.append((GroqProvider(GROQ_ONLINE_MODEL), RouteDecision("online_cloud", "groq", GROQ_ONLINE_MODEL, "")))
        if online and has_gemini:
            cloud.append((GeminiCloudProvider(GEMINI_ONLINE_MODEL), RouteDecision("online_cloud", "gemini", GEMINI_ONLINE_MODEL, "")))

        # A model picked by hand in the app always goes first.
        manual: List[Tuple[BaseLLMProvider, RouteDecision]] = []
        if self._manual_override:
            mode = "offline_local" if self.active_provider_type == "ollama" else "online_cloud"
            if mode == "offline_local" or online:
                manual.append((
                    self.active_provider,
                    RouteDecision(mode, self.active_provider_type, self.active_model_name, "model chosen in the app"),
                ))

        if self.routing_mode == "offline":
            preferred, reason = "offline", "offline mode is on"
        elif self.routing_mode == "online":
            preferred, reason = "online", "online mode is on"
        elif prefer in ("online", "offline"):
            preferred = prefer
            reason = (
                "cloud reasoning / tool task"
                if prefer == "online"
                else "kept local for speed and privacy"
            )
        else:
            preferred, reason = classify_query(prompt)

        if preferred == "online" and not cloud:
            reason = "no internet connection, answering locally" if not online else "no cloud key configured, answering locally"
            preferred = "offline"

        ordered = manual + (cloud + local if preferred == "online" else local + cloud)
        seen, plan = set(), []
        for prov, dec in ordered:
            key = (dec.provider, dec.model)
            if key in seen:
                continue
            seen.add(key)
            if not dec.reason:
                dec.reason = reason
            plan.append((prov, dec))
        return plan

    def get_provider_for_prompt(self, prompt: str) -> Tuple[BaseLLMProvider, str, str]:
        """Sync best-guess (used for logging only). Real routing happens in stream_routed."""
        mode = "offline_local" if self.active_provider_type == "ollama" else "online_cloud"
        return self.active_provider, self.active_model_name, mode

    async def stream_routed(
        self,
        messages: List[Dict[str, str]],
        temperature: float = 0.7,
        max_tokens: Optional[int] = None,
        prefer: Optional[str] = None,
    ) -> AsyncGenerator[Dict[str, Any], None]:
        """
        Yields events:
          {"type": "route", ...RouteDecision}   whenever a provider starts answering
          {"type": "token", "content": str}
          {"type": "fallback", "from": model, "reason": str}  when a provider is skipped
        Never raises: if nothing can answer, yields a gentle message as tokens.
        """
        prompt = next((m.get("content", "") for m in reversed(messages) if m.get("role") == "user"), "")
        plan = (
            await self.plan_route(prompt, prefer=prefer)
            if prefer is not None
            else await self.plan_route(prompt)
        )

        for prov, decision in plan:
            emitted = False
            try:
                async for token in prov.generate_stream(messages, temperature=temperature, max_tokens=max_tokens):
                    if not emitted:
                        emitted = True
                        self.last_route = decision
                        yield {"type": "route", **decision.to_dict()}
                    yield {"type": "token", "content": token}
                if emitted:
                    return
                logger.warning(f"{decision.provider}:{decision.model} returned nothing, falling back")
            except ProviderUnavailable as e:
                logger.warning(f"{decision.provider}:{decision.model} unavailable ({e}), falling back")
            except Exception as e:
                if emitted:
                    logger.warning(f"{decision.provider}:{decision.model} interrupted: {e}")
                    return
                logger.warning(f"{decision.provider}:{decision.model} failed ({e}), falling back")
            yield {"type": "fallback", "from": decision.model, "provider": decision.provider}

        self.last_route = RouteDecision("unavailable", "none", "none", "no engine reachable")
        yield {"type": "route", **self.last_route.to_dict()}
        for word in soft_fallback_message().split(" "):
            yield {"type": "token", "content": word + " "}

    async def generate_stream_with_fallback(
        self,
        messages: List[Dict[str, str]],
        temperature: float = 0.7,
        max_tokens: Optional[int] = None,
        prefer: Optional[str] = None,
    ) -> AsyncGenerator[str, None]:
        """Token-only wrapper around stream_routed (kept for older callers)."""
        async for ev in self.stream_routed(messages, temperature=temperature, max_tokens=max_tokens, prefer=prefer):
            if ev["type"] == "token":
                yield ev["content"]

    async def generate_with_fallback(
        self,
        messages: List[Dict[str, str]],
        temperature: float = 0.2,
        max_tokens: int = 600,
        soft_fallback: bool = False,
        prefer: Optional[str] = None,
    ) -> str:
        """Full completion. Raises RuntimeError when nothing can answer, unless soft_fallback=True."""
        chunks: List[str] = []
        unavailable = False
        async for ev in self.stream_routed(messages, temperature=temperature, max_tokens=max_tokens, prefer=prefer):
            if ev["type"] == "route" and ev.get("mode") == "unavailable":
                unavailable = True
            elif ev["type"] == "token":
                chunks.append(ev["content"])
        if unavailable and not soft_fallback:
            raise RuntimeError("No LLM provider is currently available.")
        return "".join(chunks)


# Global singleton instance
model_manager = ModelManager()
