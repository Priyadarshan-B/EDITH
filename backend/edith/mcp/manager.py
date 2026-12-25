"""
EDITH MCP Hub Manager.
Connects to configured stdio MCP servers using the official mcp Python SDK (v2.x),
discovers tools dynamically, and executes MCP tool calls.
"""

from __future__ import annotations
import asyncio
import json
import os
import re
import shutil
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional
from loguru import logger

from edith.config import find_project_root

_ENV_VAR_PATTERN = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")
_DOTENV_PATH = find_project_root() / ".env"


class MCPManager:
    """Manages configured MCP servers, tool discovery, and tool execution."""

    def __init__(self, config_path: Optional[str] = None):
        # Resolve against the project root so MCP works no matter what the
        # current working directory is (service installs, alternate launchers).
        self.config_path = (
            Path(config_path)
            if config_path
            else find_project_root() / "config" / "mcp_servers.json"
        )
        self._servers: Dict[str, Dict[str, Any]] = {}
        self._discovered_tools: Dict[str, List[Dict[str, Any]]] = {}
        self._server_status: Dict[str, str] = {}
        self._server_errors: Dict[str, Optional[str]] = {}
        self._load_config()

    def _load_config(self):
        if not self.config_path.exists():
            self._servers = {}
            return
        try:
            data = json.loads(self.config_path.read_text(encoding="utf-8"))
            self._servers = {s["id"]: s for s in data.get("servers", [])}
            for sid, srv in self._servers.items():
                self._server_status.setdefault(sid, "ready" if not srv.get("enabled") else "connecting")
                self._server_errors.setdefault(sid, None)
        except Exception as e:
            logger.error(f"Failed to load MCP config: {e}")

    def _save_config(self):
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"servers": list(self._servers.values())}
        self.config_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    @staticmethod
    def _resolve_command(cmd: str) -> str:
        if cmd == "__VENV_PYTHON__":
            return sys.executable
        if os.name == "nt" and cmd in ("npx", "npm", "uvx", "node"):
            found = shutil.which(f"{cmd}.cmd") or shutil.which(cmd)
            return found or cmd
        return shutil.which(cmd) or cmd

    @staticmethod
    def _expand_env_vars(value: Any) -> str:
        """Expands ${VAR} placeholders from os.environ."""
        text = str(value) if value is not None else ""
        return _ENV_VAR_PATTERN.sub(lambda m: os.environ.get(m.group(1), "").strip(), text)

    @classmethod
    def _missing_env_vars(cls, srv: Dict[str, Any]) -> List[str]:
        """Returns env variable names required by server env or args that are unset/empty."""
        missing: List[str] = []
        for k, v in (srv.get("env") or {}).items():
            raw = str(v).strip() if v is not None else ""
            refs = _ENV_VAR_PATTERN.findall(raw)
            if refs:
                for var_name in refs:
                    if not os.environ.get(var_name, "").strip() and var_name not in missing:
                        missing.append(var_name)
            elif not raw and not os.environ.get(k, "").strip():
                if k not in missing:
                    missing.append(k)

        for arg in srv.get("args") or []:
            for var_name in _ENV_VAR_PATTERN.findall(str(arg)):
                if not os.environ.get(var_name, "").strip() and var_name not in missing:
                    missing.append(var_name)
        return missing

    @classmethod
    def _resolve_args(cls, srv: Dict[str, Any]) -> List[str]:
        return [cls._expand_env_vars(a) for a in (srv.get("args") or [])]

    def _build_env(self, srv: Dict[str, Any]) -> Dict[str, str]:
        env = os.environ.copy()
        for k, v in (srv.get("env") or {}).items():
            expanded = self._expand_env_vars(v).strip()
            if expanded:
                env[k] = expanded
        return env

    @staticmethod
    def _tool_to_dict(t: Any) -> Dict[str, Any]:
        """Maps an SDK Tool object to a plain dict, tolerating both the
        pythonic ``input_schema`` attribute and the wire alias ``inputSchema``.

        Reading the wrong attribute silently yields an empty schema, which
        starves the chat MCP router (and argument validation) of parameter
        information — the root cause of bogus "Invalid arguments" calls.
        """
        schema = getattr(t, "input_schema", None)
        if not schema:
            schema = getattr(t, "inputSchema", None)
        return {
            "name": getattr(t, "name", "") or "",
            "description": getattr(t, "description", "") or "",
            "input_schema": schema or {},
        }

    async def discover_server_tools(self, server_id: str) -> List[Dict[str, Any]]:
        """Connects briefly to an MCP stdio server to verify health & list its tools."""
        srv = self._servers.get(server_id)
        if not srv:
            raise ValueError(f"Unknown MCP server: {server_id}")

        # Check for empty or unset required env vars
        missing_env = self._missing_env_vars(srv)
        if missing_env:
            self._server_status[server_id] = "needs_config"
            self._server_errors[server_id] = f"Missing .env variables: {', '.join(missing_env)}"
            return []

        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        cmd = self._resolve_command(srv["command"])
        params = StdioServerParameters(
            command=cmd,
            args=self._resolve_args(srv),
            env=self._build_env(srv),
        )

        try:
            async def _probe() -> List[Dict[str, Any]]:
                async with stdio_client(params) as (read_stream, write_stream):
                    async with ClientSession(read_stream, write_stream) as session:
                        await session.initialize()
                        tools_res = await session.list_tools()
                        return [self._tool_to_dict(t) for t in tools_res.tools]

            tools_list = await asyncio.wait_for(_probe(), timeout=60.0)
            self._discovered_tools[server_id] = tools_list
            self._server_status[server_id] = "connected"
            self._server_errors[server_id] = None
            logger.info(f"MCP '{server_id}' connected ({len(tools_list)} tools).")
            return tools_list
        except asyncio.TimeoutError:
            self._server_status[server_id] = "error"
            self._server_errors[server_id] = "Timed out after 60s during MCP handshake"
            logger.warning(f"MCP '{server_id}' discovery timed out after 60s.")
            return []
        except Exception as e:
            detail = self._describe_exception(e)
            self._server_status[server_id] = "error"
            self._server_errors[server_id] = detail
            logger.warning(f"MCP '{server_id}' discovery error: {detail}")
            return []

    async def initialize_enabled_servers(self):
        """Connects to all enabled MCP servers on backend startup."""
        for sid, srv in list(self._servers.items()):
            if srv.get("enabled"):
                await self.discover_server_tools(sid)

    async def toggle_server(self, server_id: str, enabled: bool) -> Dict[str, Any]:
        srv = self._servers.get(server_id)
        if not srv:
            raise ValueError(f"Unknown MCP server: {server_id}")
        srv["enabled"] = enabled
        self._save_config()
        if enabled:
            await self.discover_server_tools(server_id)
        else:
            self._server_status[server_id] = "disabled"
            self._server_errors[server_id] = None
        return self.get_server_info(server_id)

    @staticmethod
    def _write_dotenv_vars(updates: Dict[str, str]) -> None:
        """Persists env updates to .env and os.environ without writing secrets to mcp_servers.json."""
        _DOTENV_PATH.touch(exist_ok=True)
        try:
            from dotenv import set_key
            for k, v in updates.items():
                clean_val = str(v).strip()
                os.environ[k] = clean_val
                set_key(str(_DOTENV_PATH), k, clean_val, quote_mode="never")
        except Exception as e:
            logger.warning(f"dotenv.set_key fallback triggered: {e}")
            lines = _DOTENV_PATH.read_text(encoding="utf-8").splitlines() if _DOTENV_PATH.exists() else []
            remaining = dict((k, str(v).strip()) for k, v in updates.items())
            new_lines = []
            for line in lines:
                stripped = line.strip()
                if stripped and not stripped.startswith("#") and "=" in stripped:
                    key = stripped.split("=", 1)[0].strip()
                    if key in remaining:
                        os.environ[key] = remaining[key]
                        new_lines.append(f"{key}={remaining.pop(key)}")
                        continue
                new_lines.append(line)
            for k, v in remaining.items():
                os.environ[k] = v
                new_lines.append(f"{k}={v}")
            _DOTENV_PATH.write_text("\n".join(new_lines) + "\n", encoding="utf-8")

    async def update_server_env(self, server_id: str, env_updates: Dict[str, str]) -> Dict[str, Any]:
        srv = self._servers.get(server_id)
        if not srv:
            raise ValueError(f"Unknown MCP server: {server_id}")
        cur_env = srv.get("env") or {}
        dotenv_updates: Dict[str, str] = {}
        config_changed = False
        for k, v in env_updates.items():
            raw_placeholder = str(cur_env.get(k, "")).strip()
            refs = _ENV_VAR_PATTERN.findall(raw_placeholder)
            target_var = refs[0] if refs else k
            dotenv_updates[target_var] = str(v).strip()
            if k not in cur_env:
                cur_env[k] = f"${{{target_var}}}"
                config_changed = True
        self._write_dotenv_vars(dotenv_updates)
        if config_changed:
            srv["env"] = cur_env
            self._save_config()
        if srv.get("enabled"):
            await self.discover_server_tools(server_id)
        else:
            self._server_status[server_id] = "ready"
            self._server_errors[server_id] = None
        return self.get_server_info(server_id)

    async def add_custom_server(
        self,
        server_id: str,
        name: str,
        command: str,
        args: List[str],
        category: str = "developer",
        description: str = "",
        env: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        clean_id = "".join(c for c in server_id.lower().strip() if c.isalnum() or c in ("-", "_"))
        if not clean_id:
            raise ValueError("Invalid MCP server id.")
        self._servers[clean_id] = {
            "id": clean_id,
            "name": name.strip() or clean_id,
            "category": category,
            "description": description.strip() or "Custom stdio MCP server",
            "transport": "stdio",
            "command": command.strip(),
            "args": args,
            "env": env or {},
            "enabled": True,
            "setup_hint": "Custom user-configured MCP server.",
        }
        self._save_config()
        await self.discover_server_tools(clean_id)
        return self.get_server_info(clean_id)

    # ---- argument hygiene ---------------------------------------------------

    @staticmethod
    def _coerce_value(value: Any, jschema: Dict[str, Any]) -> Any:
        """Best-effort coercion of a value towards the schema's declared type.

        Router models and UI forms frequently send numbers as strings ("20"
        instead of 20) or booleans as "true"; strict MCP servers then reject the
        whole call with a bare "Invalid arguments" error. Coercing here keeps
        those calls working.
        """
        t = (jschema or {}).get("type")
        if t == "string" and value is not None and not isinstance(value, str):
            return str(value)
        if t in ("integer", "number") and isinstance(value, str):
            try:
                return int(value.strip()) if t == "integer" else float(value.strip())
            except ValueError:
                return value
        if t == "boolean" and isinstance(value, str):
            low = value.strip().lower()
            if low in ("true", "1", "yes"):
                return True
            if low in ("false", "0", "no"):
                return False
        if t in ("array", "object") and isinstance(value, str):
            try:
                parsed = json.loads(value)
            except Exception:
                return value
            if t == "array" and isinstance(parsed, list):
                return parsed
            if t == "object" and isinstance(parsed, dict):
                return parsed
        return value

    def _sanitize_arguments(
        self, server_id: str, tool_name: str, arguments: Dict[str, Any]
    ) -> "tuple[Dict[str, Any], List[str]]":
        """Aligns arguments with the discovered tool schema.

        Returns ``(clean_args, missing_required)``. Unknown keys are dropped
        (schema-strict servers reject them) and values are coerced to the
        declared JSON-schema types. Required keys with no usable value are
        reported so the caller can fail with a helpful message instead of a
        server-side "Invalid arguments".
        """
        tool = next(
            (t for t in self._discovered_tools.get(server_id, []) if t["name"] == tool_name),
            None,
        )
        if not tool:
            return arguments, []
        schema = tool.get("input_schema") or {}
        props = schema.get("properties") or {}
        if not props:
            return arguments, []
        required = schema.get("required") or []

        clean: Dict[str, Any] = {}
        for key, value in arguments.items():
            if key not in props:
                logger.debug(f"MCP {server_id}.{tool_name}: dropping unknown argument '{key}'")
                continue
            clean[key] = self._coerce_value(value, props[key] or {})

        missing: List[str] = []
        for key in required:
            value = clean.get(key)
            if value is None or value == "":
                if isinstance(props.get(key), dict) and "default" in props[key]:
                    clean[key] = props[key]["default"]
                else:
                    missing.append(key)
        return clean, missing

    # ---- error reporting ----------------------------------------------------

    @staticmethod
    def _describe_exception(exc: BaseException) -> str:
        """Flattens ExceptionGroup / TaskGroup wrappers into a readable message.

        The MCP SDK reports child-process failures as "unhandled errors in a
        TaskGroup (1 sub-exception)", which hides the real cause (e.g. a Node
        module error). This walks the group and the cause chain and keeps the
        distinct messages.
        """
        parts: List[str] = []

        def walk(e: BaseException, depth: int = 0) -> None:
            if depth > 6 or len(parts) >= 4:
                return
            subs = getattr(e, "exceptions", None)
            if subs:
                for sub in subs:
                    walk(sub, depth + 1)
                return
            msg = str(e).strip()
            if msg and msg not in parts:
                parts.append(msg)
            cause = e.__cause__ or e.__context__
            if cause is not None and cause is not e:
                walk(cause, depth + 1)

        walk(exc)
        joined = " | ".join(parts) if parts else repr(exc)
        return joined[:600]

    async def call_tool(self, server_id: str, tool_name: str, arguments: Dict[str, Any]) -> Dict[str, Any]:
        """Executes a tool on the specified MCP server via ClientSession."""
        srv = self._servers.get(server_id)
        if not srv:
            raise ValueError(f"Unknown MCP server: {server_id}")

        clean_args, missing = self._sanitize_arguments(server_id, tool_name, arguments)
        if missing:
            raise ValueError(
                f"Tool '{tool_name}' on '{server_id}' is missing required "
                f"argument(s): {', '.join(missing)}"
            )

        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        cmd = self._resolve_command(srv["command"])
        params = StdioServerParameters(
            command=cmd,
            args=self._resolve_args(srv),
            env=self._build_env(srv),
        )
        try:
            async with stdio_client(params) as (read_stream, write_stream):
                async with ClientSession(read_stream, write_stream) as session:
                    await session.initialize()
                    result = await session.call_tool(tool_name, arguments=clean_args)
        except ValueError:
            raise
        except Exception as e:
            raise ValueError(self._describe_exception(e)) from e
        texts = []
        for item in getattr(result, "content", []) or []:
            if hasattr(item, "text") and item.text:
                texts.append(item.text)
            else:
                texts.append(str(item))
        return {
            "server_id": server_id,
            "tool_name": tool_name,
            "is_error": bool(getattr(result, "isError", False)),
            "output": "\n".join(texts) if texts else "Completed.",
        }

    def get_server_info(self, server_id: str) -> Dict[str, Any]:
        srv = self._servers[server_id]
        return {
            "id": srv["id"],
            "name": srv["name"],
            "category": srv.get("category", "developer"),
            "description": srv.get("description", ""),
            "command": srv["command"],
            "args": srv.get("args", []),
            "env_keys": list((srv.get("env") or {}).keys()),
            "enabled": bool(srv.get("enabled", False)),
            "status": self._server_status.get(server_id, "ready"),
            "error": self._server_errors.get(server_id),
            "setup_hint": srv.get("setup_hint", ""),
            "tools": self._discovered_tools.get(server_id, []),
        }

    def list_servers(self) -> List[Dict[str, Any]]:
        return [self.get_server_info(sid) for sid in self._servers]

    def get_connected_tools_catalog(self) -> List[Dict[str, Any]]:
        """Returns compact tool schemas for all currently connected MCP servers."""
        catalog: List[Dict[str, Any]] = []
        for sid, srv in self._servers.items():
            if not srv.get("enabled") or self._server_status.get(sid) != "connected":
                continue
            tools = self._discovered_tools.get(sid, [])
            if not tools:
                continue
            compact_tools = []
            for t in tools:
                schema = t.get("input_schema") or {}
                props = schema.get("properties") or {}
                required = schema.get("required") or []
                compact_tools.append({
                    "name": t["name"],
                    "description": (t.get("description") or "")[:160],
                    "params": {
                        k: {
                            "type": v.get("type", "string"),
                            "required": k in required,
                        }
                        for k, v in props.items()
                    },
                })
            catalog.append({
                "server_id": sid,
                "name": srv.get("name", sid),
                "description": (srv.get("description") or "")[:140],
                "tools": compact_tools,
            })
        return catalog


mcp_manager = MCPManager()
