"""
Tests for the desktop features: laptop sentry (synthetic video), smart clipboard rules,
file reading (PDF / DOCX / code), one-tap modes, feature settings, wake-word API,
performance metrics and the spoken-summary helpers.

Nothing here touches the real data/ folder: files are redirected to pytest's tmp_path.
"""

import asyncio
import json
import time
import zipfile

import numpy as np
import pytest
from fastapi.testclient import TestClient


# ------------------------------------------------------------------ sentry

def _write_video(path, moving: bool, frames: int = 40):
    import cv2
    w, h = 320, 240
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10, (w, h))
    for i in range(frames):
        img = np.full((h, w, 3), 90, np.uint8)
        cv2.rectangle(img, (20, 20), (60, 60), (200, 200, 200), -1)  # still object
        if moving and i >= 15:
            x = 40 + (i - 15) * 9
            cv2.rectangle(img, (x, 100), (x + 70, 200), (250, 250, 250), -1)  # "person" walks in
        out.write(img)
    out.release()


def test_motion_detector_scores():
    from edith.desktop.sentry import MotionDetector
    det = MotionDetector(sensitivity=0.6, warmup_frames=2)
    still = np.full((240, 320, 3), 90, np.uint8)
    scores = [det.score(still) for _ in range(6)]
    assert max(scores) == 0.0
    moved = still.copy()
    moved[60:200, 100:220] = 250
    s = det.score(moved)
    assert det.is_motion(s), s
    # lower sensitivity needs a bigger change
    assert MotionDetector(sensitivity=0.1).threshold > MotionDetector(sensitivity=0.9).threshold


@pytest.mark.parametrize("moving,expect_alert", [(True, True), (False, False)])
def test_sentry_service_on_synthetic_video(tmp_path, monkeypatch, moving, expect_alert):
    from edith.desktop import sentry as sentry_mod
    monkeypatch.setattr(sentry_mod, "SENTRY_DIR", tmp_path / "sentry")
    video = tmp_path / ("walk.avi" if moving else "still.avi")
    _write_video(video, moving)

    svc = sentry_mod.SentryService()
    hits = []
    res = svc.start(source=str(video), on_motion=lambda score, snap: hits.append((score, snap)))
    assert res["status"] == "running", res
    deadline = time.time() + 20
    while svc.running and time.time() < deadline:
        time.sleep(0.2)
    svc.stop()
    assert svc.frames >= 30
    assert bool(hits) == expect_alert, hits
    if expect_alert:
        assert hits[0][1] is not None and hits[0][1].exists()  # snapshot saved in the redirected folder


def test_sentry_reports_missing_camera(monkeypatch):
    from edith.desktop import sentry as sentry_mod
    monkeypatch.setattr(sentry_mod.SentryService, "_open", staticmethod(lambda source: None))
    res = sentry_mod.SentryService().start(source=7)
    assert res["status"] == "failed" and "camera" in res["message"].lower()


# ------------------------------------------------------------------ clipboard

def test_clipboard_secret_and_kind_rules():
    from edith.desktop.knowledge import classify_clip, looks_secret
    assert looks_secret("ghp_" + "a" * 36)
    assert looks_secret("sk-" + "A1b2C3d4" * 5)
    assert looks_secret("password: hunter2hunter2")
    assert looks_secret("4111 1111 1111 1111")
    assert not looks_secret("Order 1234 5678 9012 3456 shipped")  # fails the Luhn check
    assert not looks_secret("Buy milk and eggs on the way home")
    assert classify_clip("https://example.com/page?id=1") == "link"
    assert classify_clip("def add(a, b):\n    return a + b\n") == "code"
    assert classify_clip("Meeting moved to 4 pm tomorrow") == "text"


# ------------------------------------------------------------------ files

def _minimal_pdf(text: str) -> bytes:
    stream = f"BT /F1 18 Tf 50 700 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = b"%PDF-1.4\n"
    offsets = []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{off:010d} 00000 n \n".encode() for off in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return out


def test_read_document_pdf_docx_and_code(tmp_path):
    from edith.desktop.knowledge import read_document
    pdf = tmp_path / "invoice.pdf"
    pdf.write_bytes(_minimal_pdf("Invoice total 4200 rupees"))
    d = read_document(str(pdf))
    assert d["type"] == "pdf" and d["pages"] == 1 and "Invoice total 4200" in d["text"]

    docx = tmp_path / "notes.docx"
    with zipfile.ZipFile(docx, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml",
                   '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
                   "<w:p><w:r><w:t>Project kickoff on Monday</w:t></w:r></w:p>"
                   "<w:p><w:r><w:t>Budget is approved</w:t></w:r></w:p></w:body></w:document>")
    d = read_document(str(docx))
    assert "Project kickoff on Monday" in d["text"] and "Budget is approved" in d["text"]

    code = tmp_path / "util.py"
    code.write_text("def greet(name):\n    return f'hi {name}'\n", encoding="utf-8")
    assert "def greet" in read_document(str(code))["text"]

    with pytest.raises(PermissionError):
        read_document(r"C:\Windows\System32\drivers\etc\hosts")


# ------------------------------------------------------------------ modes

def test_modes_validate_dry_run_and_safe_steps(tmp_path, monkeypatch):
    from edith.automation import modes as M
    monkeypatch.setattr(M, "MODES_FILE", tmp_path / "modes.yaml")
    mm = M.ModeManager()
    assert {m["id"] for m in mm.list()} >= {"coding", "away", "back"}
    assert (tmp_path / "modes.yaml").exists()

    with pytest.raises(M.ModeError):
        M.validate_mode({"name": "Bad", "steps": [{"action": "format_disk"}]})

    assert mm.match_phrase("Hey EDITH, coding mode")["id"] == "coding"
    assert mm.match_phrase("hi bulbasaur i'm leaving")["id"] == "away"
    assert mm.match_phrase("what is the weather") is None

    res = asyncio.run(mm.run("away", dry_run=True))
    assert res["dry_run"] and "Nothing was changed" in res["message"]
    assert [r["action"] for r in res["results"]][-1] == "lock"  # lock always last
    assert "away" not in mm.last_run  # dry runs are not recorded as real runs

    mm.upsert({"name": "Quick test", "steps": [{"action": "wait", "seconds": 1}]})
    res = asyncio.run(mm.run("quick test"))
    assert res["status"] == "completed", res
    assert mm.delete("quick-test") or mm.delete("quick_test")

    raw = mm.raw()
    with pytest.raises(M.ModeError):
        mm.set_raw("modes: [1, 2")
    assert mm.raw() == raw  # a bad save leaves the file untouched


# ------------------------------------------------------------------ settings, wake words, metrics

def test_feature_store_update_and_coercion(tmp_path, monkeypatch):
    from edith.core import features as F
    monkeypatch.setattr(F, "FEATURES_FILE", tmp_path / "features.json")
    fs = F.FeatureStore()
    assert fs.enabled("life_tracker") and not fs.enabled("clipboard")
    fs.update("sentry", {"sensitivity": "0.8", "save_snapshots": "false"})
    assert fs.get("sentry")["sensitivity"] == 0.8 and fs.get("sentry")["save_snapshots"] is False
    with pytest.raises(KeyError):
        fs.update("does_not_exist", {"enabled": True})
    saved = json.loads((tmp_path / "features.json").read_text(encoding="utf-8"))
    assert saved["sentry"]["sensitivity"] == 0.8
    assert F.FeatureStore().get("sentry")["sensitivity"] == 0.8  # survives a restart


def test_wake_words_api(tmp_path, monkeypatch):
    from edith.api.v1 import voice as V
    from edith.server import create_app
    monkeypatch.setattr(V, "_WAKE_FILE", tmp_path / "wake.json")
    client = TestClient(create_app())
    r = client.get("/api/v1/voice/wake-words")
    assert r.status_code == 200 and "hey bulbasaur" in r.json()["phrases"]
    r = client.put("/api/v1/voice/wake-words", json={"phrases": ["Hey EDITH", "Yo Jarvis"], "sensitivity": 0.4})
    assert r.status_code == 200 and r.json()["phrases"] == ["hey edith", "yo jarvis"]
    assert client.put("/api/v1/voice/wake-words", json={"phrases": [" "]}).status_code == 400
    r = client.post("/api/v1/voice/wake-check", json={"text": "yo jarvis, lock the screen"})
    assert r.json()["command"] == "lock the screen"
    r = client.post("/api/v1/voice/wake-check", json={"text": "lock the screen"})
    assert r.json()["wake"] is None and r.json()["command"] == "lock the screen"


def test_metrics_summary():
    from edith.core import metrics
    metrics.reset()
    assert metrics.summary("chat")["avg_sec"] is None
    metrics.record("chat", 1.0, True)
    metrics.record("chat", 3.0, False)
    s = metrics.summary("chat")
    assert s["count"] == 2 and s["avg_sec"] == 2.0 and s["success_rate"] == 50.0
    metrics.reset()


def test_spoken_summary_and_status_cues():
    from edith.core.conversation import desir, is_explain_more, spoken_summary, status_cue
    long = "Closures keep variables alive. " * 30
    short = spoken_summary(long, max_words=20)
    assert len(short.split()) <= 35 and "explain more" in short
    assert "explain more" not in spoken_summary(long, max_words=20, full=True)
    assert spoken_summary("**Spent ₹180** on coffee!") == "Spent 180 rupees on coffee!"
    assert ":." not in spoken_summary("Here is the news:\n- one\n- two")
    assert spoken_summary("Done!.") == "Done!"
    assert desir("Yes Sir, right away sir.").lower().count("sir") == 0
    assert is_explain_more("explain more") and is_explain_more("tell me more about that")
    assert status_cue("latest AI news today", "boss")[0].startswith("Searching")
    assert status_cue("spent 200 on lunch", "boss")[0]
