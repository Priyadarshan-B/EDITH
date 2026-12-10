"""
Chat/voice entry point for Routines (multi-step automations).
Each routine step is still risk-checked individually, so this wrapper is low risk.
"""

from __future__ import annotations

from typing import Optional, Type

from pydantic import BaseModel, Field

from edith.security.permissions import ActionRiskTier
from edith.tools.base import BaseTool, ToolExecutionResult


class RoutineParams(BaseModel):
    action: str = Field("run", description="'run' or 'list'")
    name: Optional[str] = Field(None, description="Routine name for 'run', e.g. 'Work mode'.")


class RunRoutineTool(BaseTool):
    name = "run_routine"
    description = "Runs a saved multi-step routine (e.g. 'Work mode') or lists the saved routines."
    risk_tier = ActionRiskTier.LOW_RISK_REVERSIBLE
    parameters_schema: Type[BaseModel] = RoutineParams

    async def execute(self, action: str = "run", name: Optional[str] = None) -> ToolExecutionResult:
        from edith.automation.routines import routine_manager

        if action == "list":
            items = routine_manager.list()
            if not items:
                return ToolExecutionResult(success=True, message="you don't have any routines yet", verified=True)
            lines = [
                f"**{r['name']}** — {len(r['steps'])} steps"
                + (f", daily at {r['schedule_time']}" if r.get("schedule_time") else "")
                for r in items
            ]
            return ToolExecutionResult(
                success=True,
                data={"routines": items},
                message="here are your routines:\n" + "\n".join(f"- {l}" for l in lines)
                + "\n\nSay \"run <name>\" to start one.",
                verified=True,
            )

        res = await routine_manager.run(name or "")
        ok = res.get("status") in ("completed", "partial")
        detail = ""
        if res.get("results"):
            marks = {"completed": "✓", "skipped": "–"}
            detail = "\n" + "\n".join(
                f"- {marks.get(x['status'], '!')} {x['step']}: {x['summary']}" for x in res["results"]
            )
        return ToolExecutionResult(
            success=ok,
            data=res,
            message=(res.get("message") or "done") + detail,
            verified=ok,
        )

    async def verify(self, result: ToolExecutionResult, **kwargs) -> bool:
        return result.success
