"""
Native AI Orchestrator & Execution Coordinator for EDITH.
Resolves tool intents, enforces security tiers, coordinates dual-channel authorization, and verifies results.
"""

from __future__ import annotations
import json
import os
import uuid
import time
import re
from datetime import date, datetime
from typing import Dict, Any, List, Optional, Tuple
import httpx
from loguru import logger

from edith.security.permissions import (
    ActionRiskTier,
    AuthorizationMode,
    PendingAction,
)
from edith.security.audit import AuditLogger
from edith.tools.base import BaseTool, ToolExecutionResult
from edith.tools.registry import tool_registry


class NativeOrchestrator:
    def __init__(self):
        self.pending_actions: Dict[str, PendingAction] = {}
        self.pending_build_prompt: Optional[str] = None
        self.pending_mcp_action: Optional[Dict[str, Any]] = None

    @staticmethod
    def _compact_catalog(catalog: List[Dict[str, Any]]) -> str:
        """Renders the MCP tool catalog as compact one-line entries.

        Embedding the full JSON catalog (with every tool's complete input
        schema) blows the context window of small / free-tier router models.
        Observed on 2026-12-25: an 8.4k-token router request against Groq's
        8k TPM limit made every MCP tool decision fail (the assistant then
        claimed it could not, e.g., read email). One line per tool keeps the
        router prompt small while retaining what the router needs to pick a
        tool and build arguments: names, parameter types, required args and
        a short description.
        """
        lines: List[str] = []
        for srv in catalog:
            sid = srv.get("server_id", "?")
            for t in srv.get("tools", []):
                desc = " ".join((t.get("description") or "").split())
                if len(desc) > 70:
                    desc = desc[:67] + "..."
                schema = t.get("input_schema") or {}
                props = schema.get("properties") or {}
                req = schema.get("required") or []
                params = ", ".join(
                    f"{k}:{(props.get(k) or {}).get('type', 'any')}"
                    for k in list(props)[:8]
                )
                line = f"- {sid}.{t.get('name', '?')}"
                if params:
                    line += f"({params})"
                if req:
                    line += f" [req: {','.join(str(r) for r in req)}]"
                if desc:
                    line += f": {desc}"
                lines.append(line)
        return "\n".join(lines)

    def detect_tool_intent(self, user_prompt: str) -> Optional[Tuple[str, Dict[str, Any]]]:
        """
        Fast deterministic parser for common desktop commands.
        Falls back to LLM reasoning when needed.
        """
        # Strip trailing sentence punctuation added by STT (e.g. "Open VS Code.")
        cleaned_prompt = user_prompt.strip().rstrip(" .!?")
        prompt = cleaned_prompt.lower()

        # 0. If EDITH previously asked where to save a project build, treat path/folder reply as destination
        if self.pending_build_prompt:
            raw_reply = user_prompt.strip().strip('"').strip("'")
            if raw_reply.lower() in ("cancel", "nevermind", "stop", "abort"):
                self.pending_build_prompt = None
            elif (
                re.match(r"^[a-zA-Z]:[\\/]", raw_reply)
                or raw_reply.lower().startswith(("desktop\\", "desktop/", "documents\\", "documents/"))
                or re.match(r"^[a-zA-Z0-9_\-\s]{2,48}$", raw_reply)
            ):
                from edith.workspace.manager import workspace_manager
                resolved_dest = str(workspace_manager.resolve_user_path(raw_reply))
                saved_prompt = self.pending_build_prompt
                self.pending_build_prompt = None
                return "antigravity_build_project", {
                    "prompt": saved_prompt,
                    "workspace_path": resolved_dest,
                }

        # 0.5 Everyday automation (routines, volume, media, lock, screenshot, websites, clipboard, PC status)
        quick = self._detect_quick_automation(user_prompt.strip(), prompt)
        if quick:
            return quick

        # 1. Launch application intent
        launch_match = re.match(r"^(?:open|launch|start|run)\s+(?:the\s+)?([a-zA-Z0-9_\-\s]+?)(?:\s+app|\s+application)?$", prompt)
        if launch_match:
            target = launch_match.group(1).strip()
            # If target looks like a terminal command or script, route to terminal
            if target.startswith(("git", "npm", "pip", "python", "cargo")):
                return "execute_terminal_command", {"command": user_prompt}
            return "launch_application", {"app_name": target}

        # 2. Active window intent
        if any(phrase in prompt for phrase in ["active window", "current window", "foreground window"]):
            return "get_active_window", {}

        # 3. List processes intent
        if any(phrase in prompt for phrase in ["running apps", "running processes", "list processes", "list apps"]):
            return "list_running_applications", {"limit": 15}

        # 4. Search files intent
        search_match = re.search(r"(?:search|find)\s+(?:files?|for)\s+['\"]?([^'\"\s]+)['\"]?", prompt)
        if search_match:
            pattern = search_match.group(1)
            return "search_files", {"directory": ".", "pattern": f"*{pattern}*"}

        # 5. Read file intent
        read_match = re.search(r"(?:read|show|view|cat)\s+(?:file\s+)?['\"]?([^'\"\s]+\.[a-zA-Z0-9]+)['\"]?", prompt)
        if read_match:
            filepath = read_match.group(1)
            return "read_file", {"file_path": filepath}

        # 6. Delete file intent (Destructive)
        del_match = re.search(r"(?:delete|remove|rm)\s+(?:file\s+)?['\"]?([^'\"\s]+\.[a-zA-Z0-9]+)['\"]?", prompt)
        if del_match:
            filepath = del_match.group(1)
            return "delete_file_or_directory", {"target_path": filepath}

        # 7. Explicit terminal command
        if prompt.startswith(("run terminal", "exec ", "cmd ", "shell ")):
            cmd = user_prompt.split(" ", 2)[-1]
            return "execute_terminal_command", {"command": cmd}

        # 8. Git status inspection
        if any(phrase in prompt for phrase in ["git status", "git branch", "git changes", "check git"]):
            return "git_status_inspect", {"repo_path": "."}

        # 9. Directory tree inspection
        if any(phrase in prompt for phrase in ["directory tree", "folder tree", "project tree", "tree view", "show project structure"]):
            return "directory_tree_inspect", {"root_dir": ".", "max_depth": 3}

        # 10. Hardware diagnostic intent
        if any(phrase in prompt for phrase in ["diagnostic", "hardware diagnostic", "system diagnostic", "ram headroom", "cpu utilization", "compute mode"]):
            return "system_hardware_diagnostic", {"detailed": "detailed" in prompt}

        # 11. Virtual Mouse via Camera intent
        if any(phrase in prompt for phrase in ["virtual mouse", "camera mouse", "hand mouse"]):
            disable_words = ("disable", "stop", "off", "close", "deactivate")
            enabled = not any(w in prompt for w in disable_words)
            return "toggle_virtual_mouse", {"enabled": enabled}

        # 12. Workspace Management intent
        if "workspace" in prompt:
            if any(w in prompt for w in ["list", "show", "all workspaces"]):
                return "manage_workspace", {"action": "list"}
            create_ws = re.search(r"create\s+(?:new\s+)?workspace\s+([a-zA-Z0-9_\-]+)", prompt)
            if create_ws:
                return "manage_workspace", {"action": "create", "target": create_ws.group(1)}
            select_ws = re.search(r"(?:switch|select|use|change)\s+workspace\s+(?:to\s+)?([^\s]+)", prompt)
            if select_ws:
                return "manage_workspace", {"action": "select", "target": select_ws.group(1)}
            if any(w in prompt for w in ["open workspace", "open in antigravity", "open in vscode"]):
                editor = "vscode" if "vscode" in prompt else "antigravity"
                return "manage_workspace", {"action": "open", "editor": editor}

        # 13. Antigravity Project Builder intent
        agy_match = re.match(
            r"^(?:antigravity\s+)?(?:build|develop|create\s+(?:a|an)\s+(?:project|app|website|api|script))\s+(.+)$",
            prompt,
        )
        if agy_match:
            from edith.workspace.manager import workspace_manager

            # Extract optional destination path from "in <path>" / "at <path>" / "to <path>"
            loc_match = re.search(
                r"\b(?:in|at|to|inside|save\s+(?:in|to))\s+(['\"]?(?:[a-zA-Z]:[\\/][^'\"\n]+|(?:desktop|documents)[\\/][^'\"\n]+|[a-zA-Z0-9_\-]+)['\"]?)\s*$",
                user_prompt.strip(),
                re.IGNORECASE,
            )
            if loc_match:
                dest_raw = loc_match.group(1)
                resolved_dest = str(workspace_manager.resolve_user_path(dest_raw))
                return "antigravity_build_project", {
                    "prompt": user_prompt.strip(),
                    "workspace_path": resolved_dest,
                }

            active_ws = workspace_manager.active_workspace
            if active_ws is not None and active_ws.resolve() != workspace_manager.edith_root:
                return "antigravity_build_project", {
                    "prompt": user_prompt.strip(),
                    "workspace_path": str(active_ws),
                }

            # No save folder selected yet -> ask user where to save instead of writing in EDITH folder
            self.pending_build_prompt = user_prompt.strip()
            return "ask_project_save_location", {"pending_prompt": user_prompt.strip()}

        # 14. Voice & Chat Task / Reminder Management
        add_task_match = re.match(
            r"^(?:add|create|new|schedule)\s+(?:a\s+)?(?:task|plan|todo)\s+(.+)$",
            prompt,
        )
        if add_task_match:
            raw_title = user_prompt.strip().split(None, 2)[-1]
            # Strip leading 'task'/'plan'/'todo' if present
            raw_title = re.sub(r"^(?:a\s+)?(?:task|plan|todo)\s+", "", raw_title, flags=re.IGNORECASE).strip()
            prio = "medium"
            for p_kw in ("urgent", "high", "low", "medium"):
                if re.search(rf"\b{p_kw}(?:\s+priority)?\b", raw_title, re.IGNORECASE):
                    prio = p_kw
                    raw_title = re.sub(rf"\b(?:with\s+)?{p_kw}(?:\s+priority)?\b", "", raw_title, flags=re.IGNORECASE).strip()
            due_hint = None
            if re.search(r"\btomorrow\b", raw_title, re.IGNORECASE):
                due_hint = "tomorrow"
                raw_title = re.sub(r"\b(?:due\s+)?tomorrow\b", "", raw_title, flags=re.IGNORECASE).strip()
            elif re.search(r"\btoday\b", raw_title, re.IGNORECASE):
                due_hint = "today"
                raw_title = re.sub(r"\b(?:due\s+)?today\b", "", raw_title, flags=re.IGNORECASE).strip()
            return "manage_tasks", {"action": "add", "title": raw_title, "priority": prio, "due_hint": due_hint}

        update_task_match = re.match(
            r"^(?:update|mark|set|complete|finish)\s+(?:the\s+)?(?:task\s+)?(.+?)(?:\s+(?:as|to)\s+(completed|done|in[\s_]progress|pending|cancelled))?$",
            prompt,
        )
        if update_task_match and any(w in prompt for w in ("task", "complete", "finish", "in progress", "in_progress", "done", "cancelled")):
            t_title = update_task_match.group(1).strip()
            st_raw = (update_task_match.group(2) or ("completed" if prompt.startswith(("complete", "finish")) else "in_progress")).replace(" ", "_")
            if st_raw == "done":
                st_raw = "completed"
            return "manage_tasks", {"action": "update", "title": t_title, "status": st_raw}

        del_task_match = re.match(r"^(?:delete|remove|cancel)\s+(?:the\s+)?(?:task|plan)\s+(.+)$", prompt)
        if del_task_match:
            return "manage_tasks", {"action": "delete", "title": del_task_match.group(1).strip()}

        if any(phrase in prompt for phrase in ["my tasks", "my plans", "scheduled tasks", "scheduled plans", "list tasks", "what are my plans"]):
            return "manage_tasks", {"action": "list"}

        remind_match = re.match(r"^remind\s+me\s+(?:in\s+(\d+)\s+min(?:ute)?s?\s+)?(?:to\s+)?(.+)$", prompt)
        if remind_match:
            mins = int(remind_match.group(1)) if remind_match.group(1) else 15
            return "manage_tasks", {"action": "remind", "title": remind_match.group(2).strip(), "reminder_minutes": mins}

        # 15. Built-in MCP Quick Notes, Web Fetch, and Code Diff intents
        note_match = re.match(r"^(?:save|add|create)\s+(?:a\s+)?(?:quick\s+)?note\s+(.+)$", prompt)
        if note_match:
            body = user_prompt.strip().split("note", 1)[-1].strip()
            return "invoke_mcp_tool", {
                "server_id": "edith-core-mcp",
                "tool_name": "save_quick_note",
                "arguments": {"title": body[:36], "content": body},
            }

        if any(phrase in prompt for phrase in ["list notes", "my notes", "show notes", "quick notes"]):
            return "invoke_mcp_tool", {
                "server_id": "edith-core-mcp",
                "tool_name": "list_quick_notes",
                "arguments": {"limit": 10},
            }

        fetch_match = re.search(r"(https?://\S+)", user_prompt)
        if fetch_match and any(w in prompt for w in ("fetch", "read", "summarize", "open url", "check url")):
            return "invoke_mcp_tool", {
                "server_id": "edith-core-mcp",
                "tool_name": "fetch_webpage_text",
                "arguments": {"url": fetch_match.group(1)},
            }

        return None

    # Well-known sites that people say by name ("open youtube") rather than by address.
    KNOWN_SITES = {
        "youtube": "youtube.com", "gmail": "mail.google.com", "google": "google.com",
        "github": "github.com", "chatgpt": "chatgpt.com", "claude": "claude.ai",
        "whatsapp web": "web.whatsapp.com", "linkedin": "linkedin.com", "reddit": "reddit.com",
        "stackoverflow": "stackoverflow.com", "stack overflow": "stackoverflow.com",
        "netflix": "netflix.com", "amazon": "amazon.in", "twitter": "x.com", "x": "x.com",
        "instagram": "instagram.com", "google drive": "drive.google.com", "drive": "drive.google.com",
        "google calendar": "calendar.google.com", "maps": "maps.google.com", "google maps": "maps.google.com",
        "spotify web": "open.spotify.com", "notion": "notion.so", "figma": "figma.com",
    }

    def _detect_quick_automation(self, raw: str, prompt: str) -> Optional[Tuple[str, Dict[str, Any]]]:
        """Fast, deterministic parser for everyday PC automation phrases."""
        p = prompt.strip().rstrip(".!?")

        # Routines ------------------------------------------------------------
        if re.match(r"^(?:list|show)\s+(?:my\s+)?routines$|^(?:my\s+)?routines$|^what routines", p):
            return "run_routine", {"action": "list"}
        m = re.match(r"^(?:run|start|activate|begin|launch|do|enable)\s+(?:the\s+|my\s+)?(?:routine\s+)?(.+?)(?:\s+routine)?$", p)
        name = m.group(1).strip() if m else p
        try:
            from edith.automation.routines import routine_manager
            hit = routine_manager.find(name) if (m or p.endswith(" mode")) else None
            if hit and (m or hit["name"].lower() == p):
                return "run_routine", {"action": "run", "name": hit["name"]}
        except Exception:
            pass

        # Volume ----------------------------------------------------------------
        m = re.match(r"^(?:set\s+)?(?:the\s+)?(?:volume|sound)\s+(?:to\s+|at\s+)?(\d{1,3})\s*%?$", p) or \
            re.match(r"^(?:set|change|put)\s+(?:the\s+)?(?:volume|sound)\s+(?:to|at)\s+(\d{1,3})\s*%?(?:\s+percent)?$", p)
        if m:
            return "system_control", {"action": "volume_set", "level": int(m.group(1))}
        if re.match(r"^(?:turn\s+)?(?:the\s+)?(?:volume|sound)\s+up$|^(?:increase|raise)\s+(?:the\s+)?volume$|^louder$", p):
            return "system_control", {"action": "volume_up", "level": 10}
        if re.match(r"^(?:turn\s+)?(?:the\s+)?(?:volume|sound)\s+down$|^(?:decrease|lower|reduce)\s+(?:the\s+)?volume$|^(?:quieter|softer)$", p):
            return "system_control", {"action": "volume_down", "level": 10}
        if re.match(r"^(?:mute|silence)(?:\s+(?:the\s+)?(?:pc|computer|sound|audio|volume))?$", p):
            return "system_control", {"action": "volume_mute"}
        if re.match(r"^unmute(?:\s+(?:the\s+)?(?:pc|computer|sound|audio|volume))?$", p):
            return "system_control", {"action": "volume_unmute"}
        if re.match(r"^(?:what'?s|what is|check)\s+(?:the\s+)?(?:current\s+)?volume", p):
            return "system_control", {"action": "volume_get"}

        # Media -----------------------------------------------------------------
        if re.match(r"^(?:pause|stop|resume|play)\s+(?:the\s+)?(?:music|song|media|video|playback)$|^play\s*/\s*pause$", p):
            return "media_volume_control", {"action": "play_pause"}
        if re.match(r"^(?:next|skip)(?:\s+(?:the\s+)?(?:song|track))?$|^(?:next|skip)\s+(?:song|track)$", p):
            return "media_volume_control", {"action": "next_track"}
        if re.match(r"^(?:previous|prev|last)\s+(?:song|track)$", p):
            return "media_volume_control", {"action": "prev_track"}

        # Lock / screenshot -----------------------------------------------------
        if re.match(r"^lock(?:\s+(?:my|the))?(?:\s+(?:pc|computer|screen|laptop|workstation))?$", p):
            return "system_control", {"action": "lock"}
        if re.match(r"^(?:take\s+(?:a\s+)?)?(?:screenshot|screen\s*shot|screen capture)(?:\s+(?:of\s+)?(?:my\s+)?screen)?$", p):
            return "system_control", {"action": "screenshot"}

        # Websites & browser search -------------------------------------------------
        m = re.match(r"^(?:open|go to|visit|browse to|launch)\s+(?:the\s+)?(?:website\s+|site\s+|url\s+)?(https?://\S+|[a-z0-9][a-z0-9\-]*(?:\.[a-z0-9\-]+)+(?:/\S*)?)$", p)
        if m:
            return "system_control", {"action": "open_url", "url": m.group(1)}
        m = re.match(r"^(?:open|go to|visit)\s+(?:the\s+)?(.+?)(?:\s+website|\s+site)?$", p)
        if m and m.group(1).strip() in self.KNOWN_SITES:
            return "system_control", {"action": "open_url", "url": self.KNOWN_SITES[m.group(1).strip()]}
        m = re.match(r"^(?:google|search google for|search on google for|look up on google)\s+(.+)$", p)
        if m:
            return "system_control", {"action": "web_search", "query": m.group(1).strip()}

        # Clipboard ---------------------------------------------------------------
        if re.match(r"^(?:what'?s|what is|read|show)\s+(?:in\s+|on\s+)?(?:my\s+)?clipboard$", p):
            return "system_control", {"action": "clipboard_get"}
        m = re.match(r"^copy\s+(.+?)\s+to\s+(?:my\s+|the\s+)?clipboard$", raw.strip(), re.I)
        if m:
            return "system_control", {"action": "clipboard_set", "text": m.group(1).strip().strip('"\'')}

        # Live PC status ------------------------------------------------------------
        if re.search(
            r"\b(?:pc|system|computer|laptop)\s+(?:status|health)\b|how(?:'s| is)\s+my\s+(?:pc|computer|laptop)|"
            r"how much (?:ram|memory|cpu|disk)|\b(?:ram|memory|cpu)\s+usage\b|battery (?:level|status|percent)|"
            r"\bmy battery\b|what'?s using (?:my )?(?:ram|memory)",
            p,
        ):
            return "system_control", {"action": "status"}

        # Weather -------------------------------------------------------------------
        m = re.match(r"^(?:what'?s\s+the\s+|how'?s\s+the\s+)?weather(?:\s+like)?(?:\s+(?:in|at|for)\s+([a-z .\-]+?))?(?:\s+today|\s+now)?$", p)
        if m:
            city = (m.group(1) or os.environ.get("EDITH_HOME_CITY", "")).strip()
            if city:
                return "get_live_weather", {"city": city.title()}

        return None

    def detect_tool_plan(self, user_prompt: str) -> List[Tuple[str, Dict[str, Any]]]:
        """
        Resolve a single command or a compound multi-step command
        (e.g. 'mute volume and open vs code' / 'check pc status, then take a screenshot')
        into an ordered list of deterministic (tool_name, params) steps.
        """
        parts = [
            p.strip(" ,;")
            for p in re.split(
                r"\s*(?:,\s*then\s+|\s+and\s+then\s+|;\s*|\bthen\b|\band\b)\s*",
                user_prompt.strip(),
                flags=re.IGNORECASE,
            )
            if p and p.strip(" ,;")
        ]
        if 2 <= len(parts) <= 5:
            plan: List[Tuple[str, Dict[str, Any]]] = []
            for part in parts:
                step = self.detect_tool_intent(part)
                if not step:
                    plan = []
                    break
                plan.append(step)
            if plan:
                return plan

        single = self.detect_tool_intent(user_prompt)
        return [single] if single else []

    async def execute_or_request_authorization(
        self,
        tool_name: str,
        parameters: Dict[str, Any],
        source: str = "text",
    ) -> Dict[str, Any]:
        """
        Evaluates tool risk tier and either executes immediately or registers pending authorization.
        """
        tool = tool_registry.get_tool(tool_name)
        if not tool:
            return {
                "status": "error",
                "message": f"Unknown tool: '{tool_name}'.",
            }

        risk_tier = tool.risk_tier

        # Tier 1 & 2: Read-Only and Low-Risk Reversible -> Auto-execute
        if risk_tier in [ActionRiskTier.READ_ONLY, ActionRiskTier.LOW_RISK_REVERSIBLE]:
            try:
                exec_res = await tool.execute(**parameters)
            except Exception as e:
                logger.error(f"Tool '{tool_name}' crashed: {e}")
                exec_res = ToolExecutionResult(success=False, message=f"that didn't work ({e})")
            status_str = "success" if exec_res.success else "failed"

            # Record audit log
            await AuditLogger.log_action(
                action_name=tool_name,
                risk_tier=risk_tier,
                authorization_mode=AuthorizationMode.AUTO,
                parameters=parameters,
                status=status_str,
            )

            return {
                "status": "completed" if exec_res.success else "failed",
                "result": exec_res.model_dump(),
                "risk_tier": risk_tier.value,
                "verified": exec_res.verified,
                "summary": exec_res.message,
                "message": exec_res.message,
            }

        # Tier 3: Sensitive (Requires Spoken Confirmation)
        elif risk_tier == ActionRiskTier.SENSITIVE:
            action_id = str(uuid.uuid4())
            pending = PendingAction(
                action_id=action_id,
                tool_name=tool_name,
                risk_tier=risk_tier,
                parameters=parameters,
                description=f"Action '{tool_name}' requires confirmation.",
                requires_gui_modal=False,
                requires_voice_confirmation=True,
                confirmation_phrase="Confirm proceed",
                created_at=time.time(),
            )
            self.pending_actions[action_id] = pending

            return {
                "status": "requires_voice_confirmation",
                "action_id": action_id,
                "tool_name": tool_name,
                "parameters": parameters,
                "prompt": "This action mutates workspace data. Say 'Confirm proceed' or authorize in the HUD.",
                "confirmation_phrase": "Confirm proceed",
            }

        # Tier 4: Destructive / Privileged (Requires GUI Modal with parameter diff)
        elif risk_tier == ActionRiskTier.DESTRUCTIVE_PRIVILEGED:
            action_id = str(uuid.uuid4())
            pending = PendingAction(
                action_id=action_id,
                tool_name=tool_name,
                risk_tier=risk_tier,
                parameters=parameters,
                description=f"Destructive action: '{tool_name}'.",
                requires_gui_modal=True,
                requires_voice_confirmation=False,
                created_at=time.time(),
            )
            self.pending_actions[action_id] = pending

            return {
                "status": "requires_gui_authorization",
                "action_id": action_id,
                "tool_name": tool_name,
                "parameters": parameters,
                "risk_tier": "destructive_privileged",
                "prompt": f"Security boundary hold: Authorize '{tool_name}' via the GUI modal.",
            }

        return {"status": "error", "message": "Unhandled risk classification."}

    async def resolve_authorization(
        self,
        action_id: str,
        approved: bool,
        mode: AuthorizationMode = AuthorizationMode.GUI_MODAL_CONFIRMED,
    ) -> Dict[str, Any]:
        """Resolves a pending authorization challenge from the user."""
        pending = self.pending_actions.pop(action_id, None)
        if not pending:
            return {
                "status": "error",
                "message": f"Pending action '{action_id}' not found or expired.",
            }

        tool = tool_registry.get_tool(pending.tool_name)
        if not tool:
            return {"status": "error", "message": f"Tool '{pending.tool_name}' not available."}

        if not approved:
            await AuditLogger.log_action(
                action_name=pending.tool_name,
                risk_tier=pending.risk_tier,
                authorization_mode=AuthorizationMode.DENIED,
                parameters=pending.parameters,
                status="rejected",
            )
            return {
                "status": "aborted",
                "message": f"Action '{pending.tool_name}' was denied by operator.",
            }

        # User approved -> Execute tool and verify
        exec_res = await tool.execute(**pending.parameters)
        status_str = "success" if exec_res.success else "failed"

        await AuditLogger.log_action(
            action_name=pending.tool_name,
            risk_tier=pending.risk_tier,
            authorization_mode=mode,
            parameters=pending.parameters,
            status=status_str,
        )

        return {
            "status": "completed",
            "result": exec_res.model_dump(),
            "verified": exec_res.verified,
            "summary": exec_res.message,
        }

    @staticmethod
    def _is_mutating_mcp_tool(tool_name: str) -> bool:
        """Returns True for side-effecting MCP tools that should confirm before executing."""
        low = tool_name.lower()
        read_prefixes = ("get_", "list_", "search_", "read_", "fetch_", "query_", "find_", "check_", "view_", "show_", "resolve_")
        if low.startswith(read_prefixes):
            return False
        mutating_tokens = (
            "send", "create", "update", "delete", "remove", "write", "add",
            "insert", "modify", "post", "reply", "draft", "comment", "merge",
            "close", "archive", "trash", "drop", "alter", "push",
        )
        return any(tok in low for tok in mutating_tokens)

    @staticmethod
    def _extract_json_object(raw_text: str) -> Optional[Dict[str, Any]]:
        text = raw_text.strip()
        if text.startswith("```"):
            text = re.sub(r"^```(?:json)?\s*", "", text)
            text = re.sub(r"\s*```$", "", text)
        start = text.find("{")
        end = text.rfind("}")
        if start == -1 or end == -1 or end <= start:
            return None
        try:
            obj = json.loads(text[start:end + 1])
            return obj if isinstance(obj, dict) else None
        except Exception:
            return None

    # ------------------------------------------------------------------ #
    # Email state-change workflow ("mark emails as read/unread")
    #
    # Gmail has no single tool that modifies messages by search query:
    # marking requires search_emails -> batch_modify_emails. The one-shot
    # router cannot express that, so the search step runs here and a
    # ready-to-execute batch_modify decision is returned (chat.py executes
    # and summarizes it like any other MCP call).
    # ------------------------------------------------------------------ #

    _TRIAGE_INTENT_RE = re.compile(
        r"\bmark\b[^.;?!\n]{0,60}\b(read|unread)\b(?!\s+later)"
        r"|\b(read|unread)\b(?!\s+later)[^.;?!\n]{0,40}\bmark\b",
        re.IGNORECASE,
    )
    _TRIAGE_EMAIL_RE = re.compile(
        r"\b(emails?|gmail|inboxes?|mails?|messages?)\b", re.IGNORECASE
    )
    # Anaphoric commands ("mark them read") carry no email noun but are still
    # email triage when they follow an email request in the conversation.
    _TRIAGE_ANAPHORA_RE = re.compile(r"\b(them|it|all|those|these)\b", re.IGNORECASE)

    @classmethod
    def _extract_gmail_message_ids(cls, raw: Any, cap: int = 200) -> List[str]:
        """Pulls message ids out of a gmail search_emails result (JSON or plain-text 'ID: ...')."""
        if isinstance(raw, (bytes, bytearray)):
            try:
                raw = raw.decode("utf-8", "replace")
            except Exception:
                return []
        if not isinstance(raw, str):
            raw = str(raw or "")
        ids: List[str] = []
        try:
            data = json.loads(raw)
            if isinstance(data, dict):
                data = data.get("messages") or data.get("emails") or data.get("results") or []
            if isinstance(data, list):
                for item in data:
                    if isinstance(item, dict) and item.get("id"):
                        ids.append(str(item["id"]))
                    if len(ids) >= cap:
                        break
                if ids:
                    return ids
        except ValueError:
            pass
        # @gongrzhe/server-gmail-autoauth-mcp returns plain text blocks starting with "ID: <hex>"
        for match in re.finditer(r"(?m)^\s*ID:\s*([0-9a-zA-Z_-]+)\s*$", raw):
            ids.append(match.group(1))
            if len(ids) >= cap:
                break
        return ids

    @staticmethod
    def _filter_catalog_for_prompt(
        catalog: List[Dict[str, Any]], prompt: str
    ) -> List[Dict[str, Any]]:
        """Narrows the MCP tool catalog to the server(s) relevant to the query.

        With 9 servers / 79 tools the full catalog is ~3.2k tokens; filtering per
        domain keeps the router prompt small (~400-900 tokens), faster, and far
        more accurate on both cloud and local models.
        """
        low = (prompt or "").lower()
        domain_rules = [
            ("gmail", r"\b(gmail|e-?mails?|inbox|unread|mail|mails|newsletter|drafts?|send mail)\b"),
            ("google-calendar", r"\b(calendar|meetings?|appointments?|events?|agenda|schedule|freebusy)\b"),
            ("github", r"\b(github|repos?|repository|repositories|pull requests?|prs?|commits?|issues?|branch|branches|fork)\b"),
            ("duckduckgo-search", r"\b(search|web|google|duckduckgo|look up|lookup|news|headlines?|latest|online|weather|price)\b"),
            ("sqlite-db", r"\b(sqlite|database|sql|tables?|rows?|query)\b"),
            ("context7-docs", r"\b(docs?|documentation|library|api ref)\b"),
            ("knowledge-memory", r"\b(remember|memory|knowledge|recall)\b"),
            ("edith-core-mcp", r"\b(quick notes?|notes?|fetch|https?://|url)\b"),
        ]
        matched_ids = {
            sid for sid, pat in domain_rules if re.search(pat, low, re.IGNORECASE)
        }
        if not matched_ids:
            return catalog
        filtered = [srv for srv in catalog if srv.get("server_id") in matched_ids]
        return filtered or catalog

    @staticmethod
    def _detect_access_question(low: str) -> bool:
        return bool(re.search(
            r"\b(do you have|have you got|can you|are you connected|connected to)\b"
            r".{0,45}\b(access|connected|check|read|see)\b"
            r".{0,60}\b(e-?mails?|gmail|calendar|github|accounts?|mcp)\b",
            low,
        ))

    @staticmethod
    async def _fetch_github_account_summary(list_repos: bool = False) -> Optional[str]:
        """Reads the authenticated GitHub user & owned repositories via the configured token."""
        token = (
            os.environ.get("GITHUB_PERSONAL_ACCESS_TOKEN")
            or os.environ.get("GITHUB_TOKEN")
            or ""
        ).strip()
        if not token:
            return None
        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
        }
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                u_resp = await client.get("https://api.github.com/user", headers=headers)
                if u_resp.status_code != 200:
                    return None
                user = u_resp.json()
                login = user.get("login", "unknown")
                pub = user.get("public_repos")
                priv = user.get("total_private_repos")
                if priv is None:
                    priv = user.get("owned_private_repos")

                repos_resp = await client.get(
                    "https://api.github.com/user/repos",
                    headers=headers,
                    params={"per_page": 100, "sort": "updated", "affiliation": "owner"},
                )
                repo_names: List[str] = []
                repo_count_str = ""
                if repos_resp.status_code == 200 and isinstance(repos_resp.json(), list):
                    repos = repos_resp.json()
                    pub_list = [r for r in repos if not r.get("private")]
                    priv_list = [r for r in repos if r.get("private")]
                    repo_names = [r.get("name", "") for r in repos if r.get("name")][:15]
                    if priv_list:
                        repo_count_str = f"{len(repos)} owned repositories ({len(pub_list)} public, {len(priv_list)} private)"
                    elif isinstance(pub, int) and len(repos) <= pub:
                        repo_count_str = f"{pub} public repositories (private repo count isn't exposed by this token's scope)"
                    else:
                        repo_count_str = f"{len(repos)} repositories"
                else:
                    total = (pub or 0) + (priv or 0)
                    repo_count_str = f"{total} repositories" if priv is not None else f"{pub} public repositories"

                if list_repos and repo_names:
                    shown = ", ".join(repo_names[:12])
                    return (
                        f"Boss, your connected GitHub account **{login}** has **{repo_count_str}**.\n"
                        f"Recently updated: {shown}"
                    )
                return f"Boss, your connected GitHub account **{login}** has **{repo_count_str}**."
        except Exception as e:
            logger.warning(f"GitHub account lookup failed: {e}")
            return None

    async def _plan_email_triage(
        self, user_prompt: str, catalog: List[Dict[str, Any]]
    ) -> Optional[Dict[str, Any]]:
        """Plans the two-step Gmail search -> batch-modify workflow for
        "mark (emails) as read/unread" commands. Returns None when the command
        is not email triage, so the caller falls through to the normal router.
        """
        low = user_prompt.lower()
        if not self._TRIAGE_INTENT_RE.search(low):
            return None
        if not (self._TRIAGE_EMAIL_RE.search(low) or self._TRIAGE_ANAPHORA_RE.search(low)):
            return None
        gmail = next((s for s in catalog if s.get("server_id") == "gmail"), None)
        if not gmail:
            return None

        from edith.mcp.manager import mcp_manager
        from edith.providers.manager import model_manager

        target_unread = bool(re.search(r"\bunread\b", low))
        system = (
            "You convert email commands into Gmail search queries. Reply with ONLY a JSON object: "
            '{"query": "<gmail search query>"}. Use Gmail operators such as after:YYYY/MM/DD, '
            "before:YYYY/MM/DD, from:, is:unread, newer_than:Xd, has:attachment. "
            f"Today's date is {date.today().isoformat()}. For a range like '23, 24 and 25th December' "
            "use after:<the day before the range starts> before:<the day after the range ends>. "
            "Never invent senders or topics the user did not mention."
        )
        try:
            raw = await model_manager.generate_with_fallback(
                [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user_prompt},
                ],
                temperature=0.1,
                max_tokens=200,
                prefer="online",
            )
        except Exception as e:
            logger.warning(f"Email triage query generation failed: {e}")
            return None
        decision = self._extract_json_object(raw) or {}
        query = str(decision.get("query") or "").strip()
        if not query:
            return None

        # Run the search step now so the batch modify carries real message ids.
        try:
            search_res = await mcp_manager.call_tool(
                "gmail", "search_emails", {"query": query, "maxResults": 100}
            )
        except Exception as e:
            logger.warning(f"Email triage search failed: {e}")
            return None
        if search_res.get("is_error"):
            return None
        ids = self._extract_gmail_message_ids(search_res.get("output"))
        if not ids:
            # Nothing matched: hand the search itself back so the user sees the
            # (empty) result summary instead of a silent no-op.
            return {
                "action": "execute",
                "server_id": "gmail",
                "tool_name": "search_emails",
                "arguments": {"query": query},
            }
        args: Dict[str, Any] = {"messageIds": ids}
        if target_unread:
            args["addLabelIds"] = ["UNREAD"]
        else:
            args["removeLabelIds"] = ["UNREAD"]
        logger.info(
            f"Email triage: {len(ids)} message(s) matched '{query}' -> batch_modify_emails "
            f"{'add' if target_unread else 'remove'} UNREAD"
        )
        return {
            "action": "execute",
            "server_id": "gmail",
            "tool_name": "batch_modify_emails",
            "arguments": args,
        }

    async def plan_mcp_action(
        self,
        user_prompt: str,
        conversation_history: Optional[List[Dict[str, str]]] = None,
    ) -> Dict[str, Any]:
        """
        Automatically selects an appropriate connected MCP server & tool from natural-language
        input, or asks the user a clarifying/confirmation question before proceeding.
        """
        from edith.mcp.manager import mcp_manager
        from edith.providers.manager import model_manager

        low = user_prompt.strip().lower()

        # 1. Handle pending confirmation or clarification follow-up
        effective_prompt = user_prompt.strip()
        if self.pending_mcp_action:
            pending = self.pending_mcp_action
            pending_srv = str(pending.get("server_id") or "").lower()
            switched_domain = (
                len(low.split()) >= 5
                and (
                    ("github" in low and pending_srv != "github")
                    or ("calendar" in low and pending_srv != "google-calendar")
                    or (re.search(r"\b(gmail|emails?|inbox)\b", low) and pending_srv != "gmail")
                )
            )
            if switched_domain:
                self.pending_mcp_action = None
            elif low in ("cancel", "no", "nope", "stop", "abort", "nevermind", "skip", "don't", "dont"):
                self.pending_mcp_action = None
                return {"action": "cancelled"}
            elif pending.get("awaiting_confirmation") and low in (
                "yes", "yeah", "yep", "confirm", "proceed", "ok", "okay", "do it", "go ahead", "sure", "send", "run"
            ):
                self.pending_mcp_action = None
                return {
                    "action": "execute",
                    "server_id": pending["server_id"],
                    "tool_name": pending["tool_name"],
                    "arguments": pending.get("arguments") or {},
                }
            else:
                # User replied with clarifying details -> combine with original request
                orig = pending.get("original_prompt", "")
                partial = pending.get("arguments") or {}
                effective_prompt = (
                    f"Original request: {orig}\n"
                    f"Partial arguments so far: {json.dumps(partial)}\n"
                    f"User's clarification: {user_prompt.strip()}"
                )
                self.pending_mcp_action = None

        # Skip pure greetings / trivial chitchat and non-tool conversational prompts
        conversational_only = (
            "hi", "hello", "hey", "thanks", "thank you", "ok", "okay",
            "bye", "good morning", "good afternoon", "good evening", "good night",
            "how are you", "who are you", "what can you do", "help me with",
        )
        if low in conversational_only or (
            any(p in low for p in ("how are you", "what can you help", "who are you", "tell me a joke"))
            and len(low.split()) <= 16
        ):
            return {"action": "none"}

        catalog = mcp_manager.get_connected_tools_catalog()
        if not catalog:
            return {"action": "none"}

        # Answer "do you have access to my emails/calendar/github?" truthfully from live MCP state.
        if self._detect_access_question(low):
            connected_ids = [s.get("server_id", "") for s in catalog]
            nice_names = {
                "gmail": "Gmail",
                "google-calendar": "Google Calendar",
                "github": "GitHub",
                "duckduckgo-search": "Web Search",
                "sqlite-db": "SQLite DB",
                "knowledge-memory": "Knowledge Memory",
                "context7-docs": "Docs (Context7)",
                "edith-core-mcp": "EDITH Core",
            }
            active_list = ", ".join(nice_names.get(i, i) for i in connected_ids if i)
            return {
                "action": "direct_reply",
                "reply": (
                    f"Yes, Boss! I currently have live MCP access to: **{active_list}**.\n"
                    "You can ask me directly — for example:\n"
                    "- `check my unread emails`\n"
                    "- `what meetings do I have tomorrow`\n"
                    "- `how many repositories do I have on GitHub`\n"
                    "I'll still ask before sending emails or making changes."
                ),
                "label": "mcp_status",
            }

        # Direct read-only GitHub account/repo-count handler (GitHub MCP lacks get_me / list_my_repos).
        if any(s.get("server_id") == "github" for s in catalog) and re.search(
            r"\b(how many|count|list|show|what are)\b.{0,30}\b(my\s+)?(github\s+)?(repos?|repositories)\b"
            r"|\bmy github\b.{0,20}\b(repos?|repositories|account)\b",
            low,
        ):
            wants_list = bool(re.search(r"\b(list|show|what are|names?)\b", low))
            gh_summary = await self._fetch_github_account_summary(list_repos=wants_list)
            if gh_summary:
                return {"action": "direct_reply", "reply": gh_summary, "label": "github.user_repos"}

        # Email state-change commands need the two-step workflow the one-shot
        # router cannot express — plan them here (None for everything else).
        triage = await self._plan_email_triage(user_prompt, catalog)
        if triage is not None:
            return triage

        # Fast keyword pre-filter: only invoke the MCP router LLM when the prompt
        # plausibly relates to an external tool/MCP capability (avoids slow blocking LLM call on normal chat).
        mcp_trigger_keywords = (
            "search", "web", "google", "duckduckgo", "look up", "lookup", "find online",
            "news", "latest", "weather", "docs", "documentation", "library", "api",
            "github", "repo", "repository", "repositories", "issue", "pull request", "commit",
            "email", "emails", "gmail", "mail", "send", "inbox", "unread", "calendar", "meeting", "meetings", "event", "events",
            "sqlite", "database", "sql", "table", "query", "row",
            "remember", "memory", "knowledge", "save note", "recall",
            "mcp", "tool", "think step", "analyze deeply",
        )
        tool_name_tokens = {
            part
            for srv in catalog
            for t in srv.get("tools", [])
            for part in (srv.get("server_id", "").lower(), t.get("name", "").lower().replace("_", " "))
            if len(part) >= 4
        }
        if not any(kw in low for kw in mcp_trigger_keywords) and not any(tok in low for tok in tool_name_tokens):
            return {"action": "none"}

        filtered_catalog = self._filter_catalog_for_prompt(catalog, effective_prompt)
        valid_tools = {
            (srv["server_id"], t["name"])
            for srv in catalog
            for t in srv["tools"]
        }

        now_local = datetime.now().astimezone()
        tz_offset = now_local.strftime("%z")
        tz_iso = f"{tz_offset[:3]}:{tz_offset[3:]}" if len(tz_offset) == 5 else "+00:00"
        system_msg = {
            "role": "system",
            "content": (
                "You are EDITH's automatic MCP tool router. Given the user's request and the connected MCP tools, "
                "choose the best matching MCP server & tool automatically — the user will NOT name the MCP server.\n"
                f"Current local time: {now_local.strftime('%A, %Y-%m-%d %H:%M')} (UTC{tz_iso}).\n"
                "Respond with ONLY a single JSON object (no markdown, no extra text) in one of these 3 formats:\n"
                '1) {"action": "none"}  (if normal conversation / general knowledge that does NOT need any MCP tool)\n'
                '2) {"action": "ask", "question": "<clear concise question>", "server_id": "<id>", "tool_name": "<tool>", "arguments": {<known args>}}  '
                "(ONLY when a mutating/risky action is missing required info like recipient, email body, or repo name)\n"
                '3) {"action": "call", "server_id": "<id>", "tool_name": "<tool>", "arguments": {<args>}}  '
                "(whenever you have enough info to run a read-only or well-specified tool)\n"
                "Sensible defaults (ALWAYS prefer 'call' over 'ask' for read-only requests):\n"
                "- Unread emails / summary of unread emails -> gmail.search_emails with {\"query\": \"is:unread newer_than:7d\", \"maxResults\": 15}\n"
                "- Recent emails / check my inbox -> gmail.search_emails with {\"query\": \"newer_than:7d\", \"maxResults\": 15}\n"
                "- Calendar / meetings today or tomorrow -> google-calendar.list-events with {\"calendarId\": \"primary\", \"timeMin\": \"<ISO>\", \"timeMax\": \"<ISO>\"}\n"
                "- Never ask the user for usernames, passwords, folders, or date ranges on simple read-only queries.\n\n"
                f"Connected MCP Catalog:\n{self._compact_catalog(filtered_catalog)}"
            ),
        }

        # Keep only the tail of each recent message: long voice transcripts can
        # otherwise push the router request over small models' token limits.
        recent_ctx = [
            {"role": m.get("role", "user"), "content": str(m.get("content", ""))[-600:]}
            for m in (conversation_history or [])[-4:]
            if isinstance(m, dict)
        ]
        router_messages = [system_msg] + recent_ctx + [{"role": "user", "content": effective_prompt}]

        try:
            raw = await model_manager.generate_with_fallback(
                router_messages,
                temperature=0.1,
                max_tokens=450,
                prefer="online",
            )
        except Exception as e:
            logger.warning(f"MCP router LLM call failed: {e}")
            return {"action": "none"}

        decision = self._extract_json_object(raw)
        if not decision:
            return {"action": "none"}

        act = str(decision.get("action", "none")).lower()
        if act == "ask":
            question = str(decision.get("question") or "").strip()
            if not question:
                return {"action": "none"}
            self.pending_mcp_action = {
                "original_prompt": effective_prompt,
                "server_id": decision.get("server_id", ""),
                "tool_name": decision.get("tool_name", ""),
                "arguments": decision.get("arguments") or {},
                "awaiting_confirmation": False,
            }
            return {"action": "ask", "question": question}

        if act == "call":
            sid = str(decision.get("server_id") or "").strip()
            tname = str(decision.get("tool_name") or "").strip()
            args = decision.get("arguments") if isinstance(decision.get("arguments"), dict) else {}
            if (sid, tname) not in valid_tools:
                return {"action": "none"}

            # Small router models sometimes return a search call with no arguments
            # (the DuckDuckGo server then rejects it with "Invalid arguments").
            if "search" in tname.lower() and not any(
                str(args.get(k) or "").strip() for k in ("query", "q", "search", "keywords")
            ):
                args = {**args, "query": user_prompt.strip()}

            if self._is_mutating_mcp_tool(tname):
                self.pending_mcp_action = {
                    "original_prompt": effective_prompt,
                    "server_id": sid,
                    "tool_name": tname,
                    "arguments": args,
                    "awaiting_confirmation": True,
                }
                args_preview = json.dumps(args) if args else "{}"
                return {
                    "action": "ask",
                    "question": (
                        f"Boss, I'm ready to run **{tname}** on `{sid}` with:\n"
                        f"`{args_preview}`\n\nShould I proceed? (yes / cancel)"
                    ),
                }

            return {
                "action": "execute",
                "server_id": sid,
                "tool_name": tname,
                "arguments": args,
            }

        return {"action": "none"}


# Global orchestrator singleton
orchestrator = NativeOrchestrator()

