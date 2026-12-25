"""Regression tests for bugs found in live chat logs (2026-12-25)."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

import pytest

from edith.core.orchestrator import NativeOrchestrator
from edith.providers.manager import classify_query, ModelManager


def test_classify_query_routes_online_and_offline_accurately():
    # Must stay offline/local
    for q in (
        "hi",
        "Open VS Code.",
        "check pc status",
        "what is my ram usage",
        "lock my pc",
        "take a screenshot",
        "read file notes.txt",
        "my tasks",
    ):
        kind, _ = classify_query(q)
        assert kind == "offline", f"Expected offline for {q!r}, got {kind}"

    # Must go online (cloud / live web / connected accounts / no false substring hits)
    for q in (
        "Give me today's news in Coimbatore.",
        "Summary is unread emails in my account.",
        "Tell me about my recent emails.",
        "how many repositories I have in my github account",
        "what meetings do I have on my calendar tomorrow",
        "Do you have access to access my emails, calendar and github accounts?",
        "Mark the emails mark as read for 23, 24 and 25th December of emails.",
        "explain diagram of auth in detail",   # must not match 'ram' inside 'diagram'
        "summarize this profile article",      # must not match 'file' inside 'profile'
    ):
        kind, _ = classify_query(q)
        assert kind == "online", f"Expected online for {q!r}, got {kind}"

    for q in ("what is my profile picture", "show diagram of auth"):
        _, reason = classify_query(q)
        assert "desktop" not in reason, f"False desktop substring hit for {q!r}: {reason}"


def test_detect_tool_plan_strips_trailing_punctuation():
    orch = NativeOrchestrator()
    assert orch.detect_tool_plan("Open VS Code.") == [("launch_application", {"app_name": "vs code"})]
    assert orch.detect_tool_plan("Check PC status!") == [("system_control", {"action": "status"})]


def test_extract_gmail_message_ids_handles_plaintext_and_json():
    orch = NativeOrchestrator()
    plain = (
        'ID: 1a2ae099cf60e5b9\n'
        'Subject: Your Streak is paused\n'
        'From: "Chess.com" <streaks@chess.com>\n\n'
        'ID: 1a2adef546a8cdd1\n'
        'Subject: Reminder\n'
    )
    assert orch._extract_gmail_message_ids(plain) == ["1a2ae099cf60e5b9", "1a2adef546a8cdd1"]
    assert orch._extract_gmail_message_ids('{"messages":[{"id":"m1"},{"id":"m2"}]}') == ["m1", "m2"]


def test_filter_catalog_narrows_by_domain():
    orch = NativeOrchestrator()
    catalog = [
        {"server_id": "gmail", "tools": [{"name": "search_emails"}]},
        {"server_id": "google-calendar", "tools": [{"name": "list-events"}]},
        {"server_id": "github", "tools": [{"name": "search_repositories"}]},
        {"server_id": "sqlite-db", "tools": [{"name": "read_query"}]},
    ]
    assert [s["server_id"] for s in orch._filter_catalog_for_prompt(catalog, "check my unread emails")] == ["gmail"]
    assert [s["server_id"] for s in orch._filter_catalog_for_prompt(catalog, "meetings on my calendar tomorrow")] == ["google-calendar"]
    assert [s["server_id"] for s in orch._filter_catalog_for_prompt(catalog, "emails and calendar tomorrow")] == ["gmail", "google-calendar"]
    assert len(orch._filter_catalog_for_prompt(catalog, "something general")) == 4


@pytest.mark.asyncio
async def test_plan_route_honors_prefer_online_in_auto_mode(monkeypatch):
    mm = ModelManager()
    mm.routing_mode = "auto"
    mm._manual_override = False
    monkeypatch.setenv("GROQ_API_KEY", "gsk-test")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with patch("edith.providers.manager.internet_available", new=AsyncMock(return_value=True)), \
         patch.object(mm, "resolve_local_model", new=AsyncMock(return_value="edith:latest")):
        # Even if raw tool output contains "file" and "command", prefer="online" keeps cloud first!
        plan = await mm.plan_route("Executed tool: file open command ram process", prefer="online")
    assert plan[0][1].mode == "online_cloud"
    assert plan[0][1].provider == "groq"


@pytest.mark.asyncio
async def test_plan_mcp_action_answers_access_question_and_clears_stale_pending():
    orch = NativeOrchestrator()
    orch.pending_mcp_action = {
        "original_prompt": "check emails",
        "server_id": "gmail",
        "tool_name": "search_emails",
        "arguments": {},
        "awaiting_confirmation": False,
    }
    fake_catalog = [
        {"server_id": "gmail", "tools": [{"name": "search_emails", "description": "Search"}]},
        {"server_id": "google-calendar", "tools": [{"name": "list-events", "description": "List"}]},
        {"server_id": "github", "tools": [{"name": "search_repositories", "description": "Search"}]},
    ]
    with patch("edith.mcp.manager.mcp_manager.get_connected_tools_catalog", return_value=fake_catalog):
        res = await orch.plan_mcp_action("Do you have access to access my emails, calendar and github accounts?")
    assert res["action"] == "direct_reply"
    assert "Gmail" in res["reply"]
    assert "Google Calendar" in res["reply"]
    assert "GitHub" in res["reply"]
    assert orch.pending_mcp_action is None
