"""
Central Tool Registry for EDITH Orchestration.
Maintains active tools and generates LLM function calling specifications.

Tools are **discovered automatically**: every concrete :class:`BaseTool` subclass
*defined* in a module under the ``edith.tools`` package is registered under its
``name``. There is no hardcoded import list to maintain — drop a new tool module
into ``backend/edith/tools/`` and EDITH registers it on the next boot.

Design notes:
- Only classes whose ``__module__`` matches the scanned module are registered, so
  a tool re-imported by another module is never counted twice.
- Each module is imported inside its own ``try/except``: one optional/broken tool
  module can never brick the whole registry (more resilient than top-level imports).
- Registration order is deterministic (modules sorted, members alphabetical) so the
  LLM function-calling schema list is stable across restarts.
"""

from __future__ import annotations

import importlib
import inspect
import pkgutil
from typing import Dict, List, Optional, Any, Type

from loguru import logger

import edith.tools
from edith.tools.base import BaseTool

# Infrastructure modules inside the package that never define tools.
_NON_TOOL_MODULES = frozenset({"base", "registry"})


def _discover_tool_classes() -> List[Type[BaseTool]]:
    """Scan the ``edith.tools`` package and collect concrete tool classes.

    Returns one class per concrete :class:`BaseTool` subclass defined in the
    package, in a deterministic order. Abstract bases and re-imported classes are
    skipped; modules that fail to import are logged and skipped.
    """
    discovered: List[Type[BaseTool]] = []
    module_names = sorted(
        info.name
        for info in pkgutil.iter_modules(edith.tools.__path__)
        if info.name not in _NON_TOOL_MODULES
    )

    for module_name in module_names:
        full_name = f"edith.tools.{module_name}"
        try:
            module = importlib.import_module(full_name)
        except Exception as e:  # pragma: no cover - defensive, optional deps
            logger.warning(f"Tool module '{full_name}' failed to import; skipping: {e}")
            continue

        for _, obj in inspect.getmembers(module, inspect.isclass):
            if (
                issubclass(obj, BaseTool)
                and obj is not BaseTool
                and not inspect.isabstract(obj)
                and obj.__module__ == full_name
            ):
                discovered.append(obj)

    return discovered


class ToolRegistry:
    """Holds every active tool and exposes them to the orchestrator / LLM."""

    def __init__(self) -> None:
        self._tools: Dict[str, BaseTool] = {}
        self._register_default_tools()

    def _register_default_tools(self) -> None:
        for tool_cls in _discover_tool_classes():
            try:
                tool = tool_cls()
            except Exception as e:  # pragma: no cover - defensive
                logger.warning(f"Could not instantiate tool '{tool_cls.__name__}': {e}")
                continue
            self.register_tool(tool)

        if not self._tools:
            # Fail fast and loudly rather than booting with an empty toolbelt.
            raise RuntimeError(
                "Tool registry discovered zero tools. Check that the edith.tools "
                "package contains concrete BaseTool subclasses."
            )
        logger.debug(f"Tool registry auto-discovered {len(self._tools)} tools.")

    def register_tool(self, tool: BaseTool) -> None:
        """Registers a tool by name. The first registration of a name wins."""
        existing = self._tools.get(tool.name)
        if existing is not None:
            logger.debug(
                f"Duplicate tool name '{tool.name}' ignored "
                f"(keeping {type(existing).__name__}, skipping {type(tool).__name__})."
            )
            return
        self._tools[tool.name] = tool

    def get_tool(self, name: str) -> Optional[BaseTool]:
        return self._tools.get(name)

    def list_tools(self) -> List[BaseTool]:
        return list(self._tools.values())

    def get_tool_schemas(self) -> List[Dict[str, Any]]:
        """Generates OpenAI-compatible function definitions for LLM prompting."""
        return [tool.get_openai_tool_schema() for tool in self._tools.values()]

    def __len__(self) -> int:
        return len(self._tools)

    def __contains__(self, name: object) -> bool:
        return name in self._tools


# Global registry singleton
tool_registry = ToolRegistry()