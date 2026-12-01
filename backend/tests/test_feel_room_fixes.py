import asyncio
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi import HTTPException

from app.models.feel import FeelConversationRequest, SaveFingerprintRequest
from app.models.song import MelodySketch
from app.routers import feel as feel_router
from app.routers import intake as intake_router
from app.services.generation import fingerprint as fp_utils
from app.services.generation import texture
from app.services.intake import hints as hints_svc
from app.services.intake import merge as merge_svc
from app.services.team import identity


def test_plain_direction_words_become_render_changes():
    fp = {
        "key": "A minor", "tempo_bpm": 90, "brightness": 0.6, "warmth": 0.4,
        "density": 0.6, "energy_level": 0.5, "instrumentation_hints": [],
    }
    out = texture.apply_direction_change(fp, "darker, warmer, more strings, less busy")
    assert out["brightness"] < fp["brightness"]
    assert out["warmth"] > fp["warmth"]
    assert out["density"] < fp["density"]
    strings = next(i for i, p in enumerate(texture.PALETTES) if p[0] == "strings")
    assert out["texture_palette"] == strings
    assert "strings" in out["instrumentation_hints"]
    assert texture.wants_different("yes, that's it", {"wants_new_direction": False}) is False
    assert texture.wants_different("keep it", {"wants_new_direction": "false"}) is False
    assert texture.wants_different("keep it", {"wants_new_direction": "no"}) is False


def test_fractional_tempo_density_and_summaries_survive():
    fp = {"tempo_bpm": 69.4, "density": 0.8, "key": "A minor"}
    assert fp_utils.normalize(fp)["tempo_bpm"] == 69.4
    assert texture.texture_seed(fp)["fingerprint"]["density"] == 0.8
    assert fp_utils.meaningful_update({"wants_new_direction": False}) is False
    assert fp_utils.meaningful_update({"direction_change": "darker"}) is True
    summary = fp_utils.conversation_summary(
        "earlier", {"brightness": 0.2, "density": 0.3}, kept="Direction tex-1",
    )
    assert "earlier" in summary and "kept Direction tex-1" in summary
    assert "darker" in summary and "simpler" in summary
    assert fp_utils.conversation_summary(summary, {"brightness": 0.2}) == summary


def test_a_named_sound_family_is_not_replaced_by_contrast():
    fp = {"texture_palette": 0, "energy_level": 0.9, "tempo_feel": "steady"}
    nxt = {**fp, **texture.contrast(fp, {"texture_palette": 5})}
    assert texture.palette_for(nxt) == 5
    assert fp_utils.texture_cache_key(fp) != fp_utils.texture_cache_key(nxt)


def test_warmth_and_brightness_change_the_sound_without_changing_loudness():
    x = np.random.default_rng(3).normal(0, 9000, 22050).astype(np.int16)
    dark = texture.shape_tone(x, 1.0, 0.0)
    bright = texture.shape_tone(x, 0.0, 1.0)
    assert not np.array_equal(dark, bright)
    assert int(np.abs(dark).max()) == int(np.abs(x).max())
    assert int(np.abs(bright).max()) == int(np.abs(x).max())


def test_a_different_key_is_a_question_not_a_silent_rewrite():
    settled = {"key": "A minor"}
    hints = {"key": "D major", "mode": "major", "tempo_bpm": 69.4}
    _, filled, conflicts = merge_svc.merge_fingerprint(settled, hints)
    assert [c.field for c in conflicts] == ["key"]
    assert "tempo_bpm" in filled and "mode" in filled and "key" not in filled
    question = merge_svc.conflict_question(conflicts, "tune")
    assert "tune feels different" in question and "which should lead" in question.lower()
    assert merge_svc.without_conflicts(settled, hints) == {"mode": "major", "tempo_bpm": 69.4}


def test_a_confirmed_tune_marks_its_key_as_measured_and_drops_conflicts():
    sketch = MelodySketch(
        notes=[], tempo_bpm=69.4, tempo_confidence=0.9, key="D major", mode="major",
        key_confidence=0.9, source_audio="/hum.wav",
    )
    raw = hints_svc.fingerprint_hints(sketch)
    assert raw["key_from_hum"] is True and raw["key"] == "D major"
    safe = hints_svc.fingerprint_hints(sketch, "/hum.wav", settled={"key": "A minor"})
    assert "key" not in safe and "key_from_hum" not in safe
    assert safe["hum_reference_file"] == "/hum.wav"


def test_named_artist_does_not_force_a_new_direction(monkeypatch):
    async def no_facet(*args, **kwargs):
        return None

    async def no_write(*args, **kwargs):
        return None

    async def no_history(*args, **kwargs):
        return []

    from app.services.song import record as song_record
    from app.services.song import store as song_store
    from app.services.team import conversation_store as convo

    monkeypatch.setattr(song_record, "active_facet", no_facet)
    monkeypatch.setattr(song_store, "write_facet", no_write)
    monkeypatch.setattr(convo, "history", no_history)
    result = {
        "message": "I'd make it bigger.",
        "actions": [{"type": "generate_texture", "params": {}}],
        "fingerprint_update": {"energy_level": 0.9},
        "wants_new_direction": True,
        "direction_change": "make it bigger",
        "named_reference": "Coldplay",
    }
    asyncio.run(identity.handle_reply("p", result, "a bit like Coldplay", "feel"))
    assert result["wants_new_direction"] is False
    assert result["actions"] == []
    assert "fingerprint_update" not in result
    assert "direction_change" not in result


def _patch_conversation(monkeypatch, reply):
    calls = {"saved": [], "approved": [], "state": [], "recorded": []}
    stored = {
        "fingerprint": {
            "key": "A minor", "mode": "minor", "key_from_hum": True,
            "brightness": 0.6, "density": 0.6, "tempo_bpm": 90,
        },
        "conversation_summary": "earlier",
    }

    async def brief(project_id, system, role):
        return system

    async def with_earlier(project_id, room, system):
        return system

    async def passthrough(project_id, room, message):
        return message

    async def no_identity(*args, **kwargs):
        return None

    async def latest(project_id):
        return stored

    async def save(project_id, fingerprint, summary):
        calls["saved"].append((dict(fingerprint), summary))
        return {"id": f"fp-{len(calls['saved'])}"}

    async def approve(texture_id):
        calls["approved"].append(texture_id)

    async def state(project_id, update):
        calls["state"].append(update)

    async def record(project_id, room, message, reply_text, actions=None):
        calls["recorded"].append((message, reply_text, actions))

    monkeypatch.setattr(feel_router, "system_with_brief", brief)
    monkeypatch.setattr(feel_router.convo, "with_earlier", with_earlier)
    monkeypatch.setattr(feel_router.convo, "enforce_reply", passthrough)
    monkeypatch.setattr(feel_router.convo, "record", record)
    monkeypatch.setattr(identity, "handle_reply", no_identity)
    monkeypatch.setattr(feel_router, "chat_structured", lambda system, messages: reply)
    monkeypatch.setattr(feel_router.feel_db, "get_latest_fingerprint", latest)
    monkeypatch.setattr(feel_router.feel_db, "save_fingerprint", save)
    monkeypatch.setattr(feel_router.feel_db, "mark_texture_approved", approve)
    monkeypatch.setattr(feel_router.projects_db, "update_project_active_state", state)
    return calls


def _conversation_body(message, texture_id=None):
    return FeelConversationRequest(
        message=message,
        fingerprint={
            "key": "A minor", "mode": "minor", "key_from_hum": True,
            "brightness": 0.6, "density": 0.6, "tempo_bpm": 90,
        },
        texture_id=texture_id,
    )


def test_a_plain_shift_makes_a_new_sound_and_keeps_the_measured_key(monkeypatch):
    reply = {
        "message": "I'll make it darker and simpler.",
        "actions": [],
        "fingerprint_update": {"key": "F major", "mode": "major"},
        "direction_change": "darker and less busy",
    }
    calls = _patch_conversation(monkeypatch, reply)
    res = asyncio.run(feel_router.feel_conversation("p", _conversation_body("make it darker and less busy")))
    assert res.new_variation is True
    assert any(a.type == "generate_texture" for a in res.actions)
    assert "key" not in res.fingerprint_update and "mode" not in res.fingerprint_update
    assert res.fingerprint_update["brightness"] < 0.6
    assert res.fingerprint_update["density"] < 0.6
    assert res.fingerprint_id and calls["saved"]
    assert "darker" in calls["saved"][0][1]
    assert "simpler" in calls["saved"][0][1]


def test_plain_words_still_map_when_the_model_omits_direction_change(monkeypatch):
    reply = {
        "message": "I'll make it darker.",
        "actions": [],
        "fingerprint_update": {},
        "wants_new_direction": True,
    }
    _patch_conversation(monkeypatch, reply)
    res = asyncio.run(feel_router.feel_conversation("p", _conversation_body("make it darker")))
    assert res.direction_change == "make it darker"
    assert res.fingerprint_update["brightness"] < 0.6
    assert any(a.type == "generate_texture" for a in res.actions)


def test_approval_is_a_fingerprint_revision_and_marks_the_sound(monkeypatch):
    reply = {"message": "Locked in.", "actions": [{"type": "approve_direction", "params": {}}], "fingerprint_update": {}}
    calls = _patch_conversation(monkeypatch, reply)
    res = asyncio.run(feel_router.feel_conversation("p", _conversation_body("yes, keep this one", "tex-1")))
    assert res.approved_texture_id == "tex-1"
    assert calls["approved"] == ["tex-1"]
    assert calls["saved"] and "kept Direction tex-1" in calls["saved"][0][1]
    assert calls["state"] and calls["state"][0]["active_fingerprint_id"] == "fp-1"


def test_a_broken_shape_does_not_hide_the_saved_sound(monkeypatch):
    from app.services.audio import shape

    async def row(project_id, texture_id):
        return {"id": texture_id, "audio_url": "/t.wav"}

    def broken(*args, **kwargs):
        raise RuntimeError("cannot read")

    monkeypatch.setattr(feel_router.feel_db, "get_texture", row)
    monkeypatch.setattr(shape, "shape_of_texture", broken)
    with pytest.raises(HTTPException) as error:
        asyncio.run(feel_router.texture_waveform("p", "tex-1"))
    assert error.value.status_code == 502
    assert "still play it" in error.value.detail


def test_saving_a_kept_direction_records_the_taste_signal(monkeypatch):
    from app.services.taste import signals

    calls = {"recorded": []}

    async def save(project_id, fingerprint, summary):
        return {
            "id": "fp-1", "project_id": project_id, "fingerprint": fingerprint,
            "conversation_summary": summary, "created_at": "2026-01-01T00:00:00Z",
        }

    async def state(project_id, update):
        return None

    async def record(project_id, fingerprint, approved):
        calls["recorded"].append((project_id, approved))

    monkeypatch.setattr(feel_router.feel_db, "save_fingerprint", save)
    monkeypatch.setattr(feel_router.projects_db, "update_project_active_state", state)
    monkeypatch.setattr(signals, "record_texture", record)
    asyncio.run(feel_router.save_fingerprint(
        "p", SaveFingerprintRequest(fingerprint={"reference_texture_id": "tex-1"}, approved=True),
    ))
    assert calls["recorded"] == [("p", True)]


def test_confirming_a_tune_with_a_different_key_asks_before_saving_it(monkeypatch):
    content = {
        "notes": [], "tempo_bpm": 69.4, "tempo_confidence": 0.9, "key": "D major",
        "mode": "major", "key_confidence": 0.9, "source_audio": "/hum.wav",
    }
    def version(version_id):
        return SimpleNamespace(
            id=version_id, facet="melody", content=content, parent_id=None,
            operation="confirm_melody", author="user", label="Confirmed tune",
            is_active=True, created_at=None,
            model_dump=lambda: {
                "id": version_id, "facet": "melody", "content": content, "parent_id": None,
                "operation": "confirm_melody", "author": "user", "label": "Confirmed tune",
                "created_at": None,
            },
        )

    found = version("melody-0")

    async def find(project_id, version_id):
        return found

    async def write_facet(*args, **kwargs):
        return version("melody-1")

    async def latest(project_id):
        return {"fingerprint": {"key": "A minor"}, "conversation_summary": "earlier"}

    async def no_count(project_id, content):
        return content

    async def no_start(*args, **kwargs):
        return None

    monkeypatch.setattr(intake_router, "_find_melody", find)
    monkeypatch.setattr(intake_router.store, "write_facet", write_facet)
    monkeypatch.setattr(intake_router.feel_db, "get_latest_fingerprint", latest)
    monkeypatch.setattr(intake_router, "_counted_for_the_song", no_count)
    monkeypatch.setattr(intake_router, "_record_hum_start", no_start)
    response = asyncio.run(intake_router.confirm_melody("p", "melody-0"))
    assert "key" not in response.fingerprint_hints
    assert "key_from_hum" not in response.fingerprint_hints
    assert "which should lead" in response.question.lower()


def _patch_runner(monkeypatch, slow=False):
    from app.db import feel as feel_db
    from app.db import jobs as jobs_db
    from app.services.audio import shape
    from app.services.jobs import runner

    calls = {"keys": [], "renders": 0, "complete": []}

    async def mark_processing(job_id):
        return None

    async def complete(job_id, result):
        calls["complete"].append((job_id, result))

    async def failed(job_id, detail):
        calls["failed"] = detail

    async def textures(project_id):
        return [{"id": "1"}, {"id": "2"}]

    async def cached(project_id, key):
        calls["keys"].append(key)
        return None

    async def render(fn, fingerprint, variation):
        calls["renders"] += 1
        if slow:
            await asyncio.sleep(0.02)
        return b"wav"

    async def remember_seed(*args):
        return "fp-1"

    async def save_texture(project_id, audio_url, cache_key, fingerprint_id):
        return {"id": "tex-1"}

    monkeypatch.setattr(jobs_db, "mark_processing", mark_processing)
    monkeypatch.setattr(jobs_db, "mark_complete", complete)
    monkeypatch.setattr(jobs_db, "mark_failed", failed)
    monkeypatch.setattr(feel_db, "list_textures", textures)
    monkeypatch.setattr(feel_db, "find_cached_texture", cached)
    monkeypatch.setattr(feel_db, "save_texture", save_texture)
    monkeypatch.setattr(runner, "run_heavy", render)
    monkeypatch.setattr(runner, "_remember_seed", remember_seed)
    monkeypatch.setattr(runner, "upload_audio", lambda *a, **kwargs: "/t.wav")
    monkeypatch.setattr(shape, "shape_of_wav", lambda wav: [0.1])
    monkeypatch.setattr(shape, "remember", lambda *args: None)
    runner._inflight.clear()
    return runner, calls


def test_an_explicit_new_take_uses_its_own_cache_key(monkeypatch):
    runner, calls = _patch_runner(monkeypatch)
    fp = {"key": "A minor", "tempo_bpm": 90}
    asyncio.run(runner.run_texture_job("j1", "p", fp, "fp-1", True))
    expected = fp_utils.texture_cache_key(fp, 2)
    assert calls["keys"] == [expected, expected]
    assert calls["complete"][0][1]["seed"]["variation"] == 2


def test_two_requests_for_one_sound_share_one_render(monkeypatch):
    runner, calls = _patch_runner(monkeypatch, slow=True)
    fp = {"key": "A minor", "tempo_bpm": 90}

    async def both():
        await asyncio.gather(
            runner.run_texture_job("j1", "p", fp, "fp-1", False),
            runner.run_texture_job("j2", "p", fp, "fp-1", False),
        )

    asyncio.run(both())
    assert calls["renders"] == 1
    assert len(calls["complete"]) == 2
