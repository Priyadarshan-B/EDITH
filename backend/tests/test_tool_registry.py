"""
Verification tests for the auto-discovering EDITH tool registry.

These tests guarantee that dropping the hardcoded import list did not lose any
tools: the registry must still expose every tool with a valid, collision-free
schema, and discovery must only pick up concrete BaseTool subclasses.
"""

from edith.tools.base import BaseTool
from edith.tools.registry import ToolRegistry, _discover_tool_classes, tool_registry


# A representative slice of the toolbelt that must always be present.
_CORE_TOOLS = {
    "launch_application",
    "list_running_applications",
    "get_active_window",
    "toggle_virtual_mouse",
    "read_file",
    "write_file",
    "delete_file_or_directory",
    "search_files",
    "execute_terminal_command",
    "git_status_inspect",
    "manage_tasks",
    "invoke_mcp_tool",
    "web_search",
    "get_live_weather",
    "send_email",
    "fetch_emails",
    "system_control",
    "run_routine",
}


def test_registry_is_not_empty():
    assert len(tool_registry) > 0


def test_all_core_tools_registered():
    names = {t.name for t in tool_registry.list_tools()}
    missing = _CORE_TOOLS - names
    assert not missing, f"Missing core tools: {missing}"


def test_no_duplicate_tool_names():
    names = [t.name for t in tool_registry.list_tools()]
    assert len(names) == len(set(names)), "Duplicate tool names in registry"


def test_every_tool_has_valid_openai_schema():
    for schema in tool_registry.get_tool_schemas():
        fn = schema["function"]
        assert fn["name"], "Schema missing name"
        assert fn["description"], f"Schema '{fn['name']}' missing description"
        assert fn["parameters"]["type"] == "object"
        assert "properties" in fn["parameters"]


def test_get_tool_and_membership():
    assert tool_registry.get_tool("read_file") is not None
    assert tool_registry.get_tool("does_not_exist") is None
    assert "web_search" in tool_registry
    assert "nope" not in tool_registry


def test_discovery_returns_only_concrete_tools():
    classes = _discover_tool_classes()
    assert classes, "Discovery found no tool classes"
    for cls in classes:
        assert issubclass(cls, BaseTool)
        assert cls is not BaseTool
        # Concrete classes have no leftover abstract methods.
        assert not getattr(cls, "__abstractmethods__", frozenset())


def test_discovery_is_deterministic():
    first = [c.__name__ for c in _discover_tool_classes()]
    second = [c.__name__ for c in _discover_tool_classes()]
    assert first == second, "Tool discovery order is not deterministic"


def test_registry_register_rejects_duplicate_name():
    registry = ToolRegistry()
    before = len(registry)
    existing = registry.list_tools()[0]
    # Re-registering the same name must be a no-op (first wins).
    registry.register_tool(existing)
    assert len(registry) == before