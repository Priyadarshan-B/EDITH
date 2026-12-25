"""
Verification tests for the EDITH MCP hub manager's configuration handling.

Focus: the config and .env paths must resolve against the project root (not the
current working directory) so the MCP hub loads no matter where the backend is
launched from, and the bundled server catalog loads cleanly.
"""

from pathlib import Path

from edith.config import find_project_root
from edith.mcp import manager as mcp_manager_module
from edith.mcp.manager import MCPManager, mcp_manager


def test_singleton_config_path_is_project_relative_and_absolute():
    root = find_project_root()
    assert mcp_manager.config_path.is_absolute()
    assert mcp_manager.config_path == root / "config" / "mcp_servers.json"


def test_dotenv_path_is_project_root_relative():
    root = find_project_root()
    assert mcp_manager_module._DOTENV_PATH == root / ".env"


def test_default_config_file_exists():
    # The shipped catalog must be present so the hub is never empty by accident.
    assert mcp_manager.config_path.exists(), f"Missing MCP config at {mcp_manager.config_path}"


def test_servers_load_from_catalog():
    servers = mcp_manager.list_servers()
    assert servers, "No MCP servers loaded from the catalog"
    # Every server entry must at least identify itself.
    for srv in servers:
        assert srv["id"]
        assert srv["name"]


def test_explicit_config_path_override_is_respected():
    custom = MCPManager(config_path="config/mcp_servers.json")
    # An explicitly provided (relative) path is honoured as-is.
    assert custom.config_path == Path("config/mcp_servers.json")


# --------------------------------------------------------------------------- #
# Argument hygiene: coercion, unknown-key dropping, missing-required detection
# --------------------------------------------------------------------------- #

_SCHEMA = {
    "type": "object",
    "properties": {
        "query": {"type": "string"},
        "limit": {"type": "integer"},
        "ratio": {"type": "number"},
        "active": {"type": "boolean"},
        "tags": {"type": "array", "items": {"type": "string"}},
        "meta": {"type": "object"},
    },
    "required": ["query"],
}


def _mgr_with_tool():
    mgr = MCPManager(config_path="config/mcp_servers.json")
    mgr._discovered_tools["demo"] = [
        {"name": "demo_tool", "description": "", "input_schema": _SCHEMA}
    ]
    return mgr


def test_sanitize_coerces_string_numbers_and_booleans():
    mgr = _mgr_with_tool()
    clean, missing = mgr._sanitize_arguments(
        "demo", "demo_tool", {"query": "hello", "limit": "20", "ratio": "0.5", "active": "true"}
    )
    assert missing == []
    assert clean["limit"] == 20
    assert clean["ratio"] == 0.5
    assert clean["active"] is True


def test_sanitize_parses_json_arrays_and_objects_from_strings():
    mgr = _mgr_with_tool()
    clean, missing = mgr._sanitize_arguments(
        "demo", "demo_tool", {"query": "x", "tags": '["a","b"]', "meta": '{"k": 1}'}
    )
    assert missing == []
    assert clean["tags"] == ["a", "b"]
    assert clean["meta"] == {"k": 1}


def test_sanitize_drops_unknown_keys():
    mgr = _mgr_with_tool()
    clean, missing = mgr._sanitize_arguments(
        "demo", "demo_tool", {"query": "x", "surprise": 1}
    )
    assert clean == {"query": "x"}
    assert missing == []


def test_sanitize_reports_missing_required_and_uses_defaults():
    mgr = _mgr_with_tool()
    _clean, missing = mgr._sanitize_arguments("demo", "demo_tool", {"limit": "5"})
    assert missing == ["query"]

    # A required key with a schema default is filled instead of reported.
    _SCHEMA_DEFAULT = {
        "type": "object",
        "properties": {"mode": {"type": "string", "default": "fast"}},
        "required": ["mode"],
    }
    mgr._discovered_tools["demo"][0]["input_schema"] = _SCHEMA_DEFAULT
    clean, missing = mgr._sanitize_arguments("demo", "demo_tool", {})
    assert missing == []
    assert clean["mode"] == "fast"
    _SCHEMA["required"] = ["query"]  # restore for other tests


def test_sanitize_passes_through_when_schema_unknown():
    mgr = MCPManager(config_path="config/mcp_servers.json")
    clean, missing = mgr._sanitize_arguments("nope", "nope_tool", {"a": 1})
    assert clean == {"a": 1}
    assert missing == []


# --------------------------------------------------------------------------- #
# Exception flattening (TaskGroup / ExceptionGroup unwrapping)
# --------------------------------------------------------------------------- #

def test_describe_exception_unwraps_exception_group():
    inner = RuntimeError("Cannot find module 'uuid'")
    group = ExceptionGroup("unhandled errors in a TaskGroup (1 sub-exception)", [inner])
    text = MCPManager._describe_exception(group)
    assert "Cannot find module 'uuid'" in text


def test_describe_exception_keeps_plain_message():
    assert MCPManager._describe_exception(ValueError("boom")) == "boom"


def test_tool_to_dict_reads_pythonic_and_wire_schema_names():
    from mcp import types

    wire = types.Tool(
        name="t",
        description="d",
        inputSchema={
            "type": "object",
            "properties": {"q": {"type": "string"}},
            "required": ["q"],
        },
    )
    mapped = MCPManager._tool_to_dict(wire)
    assert mapped["name"] == "t"
    assert mapped["input_schema"]["properties"]["q"]["type"] == "string"
    assert mapped["input_schema"]["required"] == ["q"]

    # A tool object that only carries the wire alias must also work.
    class WireOnly:
        name = "w"
        description = None
        inputSchema = {"type": "object", "properties": {}}

    assert MCPManager._tool_to_dict(WireOnly())["input_schema"] == {
        "type": "object",
        "properties": {},
    }