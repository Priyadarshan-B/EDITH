"""Wake phrase spotting: 'Hey/Hi EDITH', 'Hey/Hi Bulbasaur', custom phrases and settings."""

import json

from voice_worker.wake_phrases import load_settings, match_wake, sanitize, save_settings, strip_wake


def test_default_phrases_and_commands():
    m = match_wake("Hey EDITH, open VS Code")
    assert m and m["name"] == "edith" and m["command"] == "open VS Code"
    m = match_wake("hi bulba sore show my reminders")
    assert m and m["phrase"] == "hi bulbasaur" and m["command"] == "show my reminders"
    assert match_wake("Hi, Bulbasaurus!")["command"] == ""
    assert match_wake("Hey Eddie.")["name"] == "edith"           # common mishearing
    assert match_wake("hi idiot what is the time")["command"] == "what is the time"


def test_normal_speech_does_not_wake():
    for text in ("I need to edit this file", "Edit the document please", "hello everyone",
                 "Hey, how are you", "hey there", "What a lovely day it is today!", ""):
        assert match_wake(text) is None, text


def test_name_only_toggle_and_custom_phrase():
    assert match_wake("EDITH what time is it")["command"] == "what time is it"
    assert match_wake("EDITH what time is it", allow_name_only=False) is None
    m = match_wake("hey jarvis lights on", ["hey jarvis"])
    assert m and m["command"] == "lights on"
    assert match_wake("hey edith", ["hey jarvis"], allow_name_only=False) is None
    assert strip_wake("Hey EDITH, lock the screen") == "lock the screen"
    assert strip_wake("lock the screen") == "lock the screen"


def test_settings_roundtrip(tmp_path):
    f = tmp_path / "wake.json"
    assert load_settings(f)["phrases"] == ["hey edith", "hi edith", "hey bulbasaur", "hi bulbasaur"]
    saved = save_settings(f, {"phrases": ["Hey EDITH!", "hey edith", "  ", "Yo Bulbasaur"], "sensitivity": 5})
    assert saved["phrases"] == ["hey edith", "yo bulbasaur"]
    assert saved["sensitivity"] == 1.0
    assert json.loads(f.read_text())["phrases"] == ["hey edith", "yo bulbasaur"]
    assert sanitize({"phrases": []})["phrases"]  # never empty
