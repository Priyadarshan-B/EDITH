"""
Tests for smart offline/online routing, gentle fallback, quick PC automation intents,
routines storage and the SQLite self-heal.
"""

import asyncio
import sqlite3
from typing import AsyncGenerator, Dict, List

import pytest

from edith.automation import routines as routines_mod
from edith.core.orchestrator import orchestrator
from edith.memory.database import _heal_corrupt_database
from edith.providers.base import BaseLLMProvider, ProviderUnavailable
from edith.providers.manager import RouteDecision, classify_query, model_manager


# --------------------------------------------------------------------------- #
# classify_query
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize(
    "prompt,expected",
    [
        ("hi edith", "offline"),
        ("thanks", "offline"),
        ("how much ram am i using", "offline"),
        ("open my downloads folder", "offline"),
        ("what is the latest news on AI", "online"),
        ("write a python function that merges two sorted lists and explain it in detail", "online"),
        ("what is a noun", "offline"),
        ("", "offline"),
    ],
)
def test_classify_query(prompt, expected):
    mode, reason = classify_query(prompt)
    assert mode == expected
    assert reason


# --------------------------------------------------------------------------- #
# stream_routed fallback chain
# --------------------------------------------------------------------------- #

class _FailingProvider(BaseLLMProvider):
    async def is_available(self) -> bool:
        return False

    async def generate_stream(self, messages, temperature=0.7, max_tokens=None, **kw) -> AsyncGenerator[str, None]:
        raise ProviderUnavailable("down")
        yield ""  # pragma: no cover

    async def generate(self, messages, temperature=0.7, max_tokens=None, **kw) -> str:
        raise ProviderUnavailable("down")

    async def list_models(self) -> List[str]:
        return []


class _WorkingProvider(BaseLLMProvider):
    async def is_available(self) -> bool:
        return True

    async def generate_stream(self, messages, temperature=0.7, max_tokens=None, **kw) -> AsyncGenerator[str, None]:
        for t in ["All ", "good."]:
            yield t

    async def generate(self, messages, temperature=0.7, max_tokens=None, **kw) -> str:
        return "All good."

    async def list_models(self) -> List[str]:
        return ["ok"]


def _collect(events_gen) -> List[Dict]:
    async def run():
        return [e async for e in events_gen]
    return asyncio.run(run())


def test_stream_routed_falls_back_to_next_provider(monkeypatch):
    async def plan(_prompt):
        return [
            (_FailingProvider("x"), RouteDecision("offline_local", "ollama", "edith:latest", "test")),
            (_WorkingProvider("y"), RouteDecision("online_cloud", "groq", "gpt", "test")),
        ]

    monkeypatch.setattr(model_manager, "plan_route", plan)
    events = _collect(model_manager.stream_routed([{"role": "user", "content": "hello"}]))
    text = "".join(e["content"] for e in events if e["type"] == "token")
    assert text == "All good."
    assert any(e["type"] == "fallback" for e in events)
    routes = [e for e in events if e["type"] == "route"]
    assert routes and routes[-1]["provider"] == "groq"


def test_stream_routed_soft_message_when_everything_is_down(monkeypatch):
    async def plan(_prompt):
        return [(_FailingProvider("x"), RouteDecision("offline_local", "ollama", "edith:latest", "test"))]

    monkeypatch.setattr(model_manager, "plan_route", plan)
    events = _collect(model_manager.stream_routed([{"role": "user", "content": "hello"}]))
    text = "".join(e["content"] for e in events if e["type"] == "token")
    assert "sorry" in text.lower()
    assert "error" not in text.lower()
    assert not any(e["type"] == "error" for e in events)


# --------------------------------------------------------------------------- #
# Quick automation intents
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize(
    "phrase,tool,args_subset",
    [
        ("set volume to 30", "system_control", {"action": "volume_set", "level": 30}),
        ("mute", "system_control", {"action": "volume_mute"}),
        ("lock my pc", "system_control", {"action": "lock"}),
        ("take a screenshot", "system_control", {"action": "screenshot"}),
        ("open github.com", "system_control", {"action": "open_url"}),
        ("pc status", "system_control", {"action": "status"}),
        ("list routines", "run_routine", {"action": "list"}),
        ("run work mode", "run_routine", {"action": "run"}),
    ],
)
def test_quick_automation_intents(phrase, tool, args_subset):
    intent = orchestrator.detect_tool_intent(phrase)
    assert intent is not None, phrase
    name, args = intent
    assert name == tool
    for k, v in args_subset.items():
        assert args.get(k) == v, (phrase, args)


@pytest.mark.parametrize("phrase", ["hi edith", "explain how rainbows form"])
def test_plain_chat_is_not_an_automation(phrase):
    intent = orchestrator.detect_tool_intent(phrase)
    assert intent is None or intent[0] not in ("system_control", "run_routine")


# --------------------------------------------------------------------------- #
# Compact MCP catalog for the router prompt (free-tier TPM safety)
# --------------------------------------------------------------------------- #

def test_compact_catalog_is_small_and_informative():
    catalog = [
        {
            "server_id": "gmail",
            "tools": [
                {
                    "name": "search_emails",
                    "description": "Searches the user's mailbox for messages matching a Gmail-style query. " * 5,
                    "input_schema": {
                        "type": "object",
                        "properties": {
                            "query": {"type": "string"},
                            "maxResults": {"type": "integer"},
                        },
                        "required": ["query"],
                    },
                }
            ],
        }
    ]
    compact = orchestrator._compact_catalog(catalog)
    assert "gmail.search_emails" in compact
    assert "query:string" in compact
    assert "[req: query]" in compact
    # No full schema dump and the long description is truncated.
    assert "type" not in compact.split(": ", 1)[-1] or len(compact) < 220


def test_compact_catalog_caps_parameters():
    catalog = [
        {
            "server_id": "demo",
            "tools": [
                {
                    "name": "t",
                    "description": "",
                    "input_schema": {
                        "properties": {f"p{i}": {"type": "string"} for i in range(30)}
                    },
                }
            ],
        }
    ]
    compact = orchestrator._compact_catalog(catalog)
    assert compact.count(",") <= 8  # only the first 8 params are listed


# --------------------------------------------------------------------------- #
# Email triage workflow: "mark emails as read/unread" -> search + batch modify
# --------------------------------------------------------------------------- #

def test_extract_gmail_message_ids_is_defensive():
    assert orchestrator._extract_gmail_message_ids('{"messages":[{"id":"a"},{"id":"b"}]}') == ["a", "b"]
    assert orchestrator._extract_gmail_message_ids('[{"id":"c"}]') == ["c"]
    assert orchestrator._extract_gmail_message_ids('{"messages":[]}') == []
    assert orchestrator._extract_gmail_message_ids("not json") == []
    assert orchestrator._extract_gmail_message_ids(None) == []


@pytest.mark.parametrize(
    "phrase",
    [
        "read my emails",               # no state change
        "mark the email as read later",  # "read later" is not a state change
        "what did my emails say",        # no mark
    ],
)
def test_triage_intent_does_not_match(phrase):
    assert orchestrator._TRIAGE_INTENT_RE.search(phrase) is None


@pytest.mark.parametrize(
    "phrase",
    [
        "make us mark them read, mark as read for date 23, 24 and 25th december",
        "mark the emails from 23, 24 and 25th december as read",
        "mark all as unread",
        "mark the inbox messages as read",
    ],
)
def test_triage_intent_matches(phrase):
    assert orchestrator._TRIAGE_INTENT_RE.search(phrase)


GMAIL_CATALOG = [
    {"server_id": "gmail", "tools": [{"name": "search_emails"}, {"name": "batch_modify_emails"}]}
]


def _patch_triage_deps(monkeypatch, llm_json: str, search_output: str) -> list:
    from edith.mcp import manager as mcp_manager_mod
    from edith.providers import manager as providers_mod

    calls: list = []

    async def fake_generate(messages, temperature=0.1, max_tokens=200, **_kwargs):
        return llm_json

    async def fake_call_tool(server_id, tool_name, arguments):
        calls.append((server_id, tool_name, arguments))
        if tool_name == "search_emails":
            return {"is_error": False, "output": search_output}
        return {"is_error": False, "output": '{"success": true}'}

    monkeypatch.setattr(providers_mod.model_manager, "generate_with_fallback", fake_generate)
    monkeypatch.setattr(mcp_manager_mod.mcp_manager, "call_tool", fake_call_tool)
    return calls


async def test_email_triage_marks_read_via_batch_modify(monkeypatch):
    calls = _patch_triage_deps(
        monkeypatch,
        '{"query": "after:2026/12/22 before:2026/12/26"}',
        '{"messages":[{"id":"m1"},{"id":"m2"},{"id":"m3"}]}',
    )
    plan = await orchestrator._plan_email_triage(
        "Make the emails mark as read for 23, 24 and 25th December of emails.", GMAIL_CATALOG
    )
    assert plan["action"] == "execute"
    assert plan["server_id"] == "gmail"
    assert plan["tool_name"] == "batch_modify_emails"
    assert plan["arguments"]["messageIds"] == ["m1", "m2", "m3"]
    assert plan["arguments"]["removeLabelIds"] == ["UNREAD"]
    assert calls[0][1] == "search_emails"


async def test_email_triage_unread_adds_label(monkeypatch):
    _patch_triage_deps(monkeypatch, '{"query": "is:read newer_than:3d"}', '[{"id":"u1"}]')
    plan = await orchestrator._plan_email_triage("mark all as unread", GMAIL_CATALOG)
    assert plan["tool_name"] == "batch_modify_emails"
    assert plan["arguments"]["addLabelIds"] == ["UNREAD"]


async def test_email_triage_empty_search_returns_search_decision(monkeypatch):
    _patch_triage_deps(monkeypatch, '{"query": "after:2020/01/01 before:2020/01/02"}', '{"messages":[]}')
    plan = await orchestrator._plan_email_triage("mark the emails as read", GMAIL_CATALOG)
    assert plan["tool_name"] == "search_emails"  # user sees the (empty) result summary


async def test_email_triage_skips_without_gmail():
    assert await orchestrator._plan_email_triage("mark the emails as read", []) is None


# --------------------------------------------------------------------------- #
# Routines storage
# --------------------------------------------------------------------------- #

@pytest.fixture
def routine_manager(tmp_path, monkeypatch):
    monkeypatch.setattr(routines_mod, "ROUTINES_FILE", tmp_path / "routines.json")
    monkeypatch.setattr(routines_mod.RoutineManager, "sync_schedules", lambda self: None)
    return routines_mod.RoutineManager()


def test_routines_defaults_and_crud(routine_manager):
    names = [r["name"] for r in routine_manager.list()]
    assert "Work mode" in names

    r = routine_manager.create("Night", ["mute", "lock my pc"], schedule_time="7:05")
    assert r["schedule_time"] == "07:05"
    assert len(r["schedule_days"]) == 7
    assert routine_manager.find("night")["id"] == r["id"]

    routine_manager.update(r["id"], steps=["mute"])
    assert routine_manager.find(r["id"])["steps"] == ["mute"]

    # persisted to disk
    reloaded = routines_mod.RoutineManager()
    assert reloaded.find("Night") is not None

    assert routine_manager.delete(r["id"]) is True
    assert routine_manager.find("Night") is None


@pytest.mark.parametrize(
    "steps,time_str",
    [([], None), (["run routine work"], None), (["mute"], "25:00"), (["mute"] * 30, None)],
)
def test_routines_reject_bad_input(routine_manager, steps, time_str):
    with pytest.raises(ValueError):
        routine_manager.create("Bad", steps, schedule_time=time_str)


# --------------------------------------------------------------------------- #
# SQLite self-heal
# --------------------------------------------------------------------------- #

def test_heal_leaves_healthy_database_alone(tmp_path):
    db = tmp_path / "edith.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)")
    con.execute("INSERT INTO t (v) VALUES ('a')")
    con.commit()
    con.close()

    _heal_corrupt_database(db)

    assert not list(tmp_path.glob("corrupt-backup-*"))
    assert sqlite3.connect(db).execute("SELECT count(*) FROM t").fetchone()[0] == 1


def test_heal_backs_up_unreadable_file(tmp_path):
    db = tmp_path / "edith.db"
    db.write_bytes(b"this is definitely not a sqlite database" * 200)

    _heal_corrupt_database(db)

    backups = list(tmp_path.glob("corrupt-backup-*"))
    assert len(backups) == 1
    assert (backups[0] / "edith.db").exists()  # original kept, never deleted
    if db.exists():  # fresh file, if one was created, must be a valid database
        assert sqlite3.connect(db).execute("PRAGMA quick_check").fetchone()[0] == "ok"


# --------------------------------------------------------------------------- #
# Multi-step autonomous planning & cross-platform helpers
# --------------------------------------------------------------------------- #

def test_detect_tool_plan_single_and_multi_step():
    from edith.core.orchestrator import orchestrator

    single = orchestrator.detect_tool_plan("pc status")
    assert len(single) == 1
    assert single[0] == ("system_control", {"action": "status"})

    multi = orchestrator.detect_tool_plan("mute volume and open vs code")
    assert multi == [
        ("system_control", {"action": "volume_mute"}),
        ("launch_application", {"app_name": "vs code"}),
    ]

    chained = orchestrator.detect_tool_plan("check pc status, then take a screenshot")
    assert chained == [
        ("system_control", {"action": "status"}),
        ("system_control", {"action": "screenshot"}),
    ]

    # Non-tool conversational sentence with 'and' must not trigger partial execution
    assert orchestrator.detect_tool_plan("tell me a joke and a fun fact") == []


def test_cross_platform_app_command():
    from edith.core.platform_utils import open_app_command

    cmd = open_app_command("python")
    assert isinstance(cmd, list) and len(cmd) >= 1

