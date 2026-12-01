import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.models.beat import BeatConversationRequest, UpdateSectionRequest
from app.models.conversation import ConversationMessage
from app.routers import beat as beat_router
from app.services.generation import ops as ops_mod
from app.services.llm import prompts
from app.services.team import claims, intention

SECTIONS = [
    {"index": 0, "name": "intro", "label": "Intro", "layers": ["pad"]},
    {"index": 1, "name": "verse", "label": "Verse", "layers": ["drums"]},
    {"index": 2, "name": "pre-chorus", "label": "Build-up", "layers": ["drums"]},
    {"index": 3, "name": "chorus", "label": "Chorus", "layers": ["drums"]},
]


def _request(message: str, sections=None) -> BeatConversationRequest:
    return BeatConversationRequest(
        message=message,
        beat_state={"sections": list(SECTIONS if sections is None else sections)},
        history=[ConversationMessage(role="user", content="earlier")],
    )


def _patch_flow(monkeypatch, check_result=(None, None), use_real_claims=False):
    calls = {"check": [], "fix": [], "recorded": []}
    real_fix = claims.fix_speed

    async def no_version(*args, **kwargs):
        return None

    async def passthrough(project_id, room, message):
        return message

    async def record(project_id, room, message, reply, actions=None):
        calls["recorded"].append((message, reply, actions))

    async def fake_check(project_id, message, ops, sections):
        calls["check"].append((message, ops))
        return check_result

    def fake_fix(person, reply, ops):
        calls["fix"].append((person, reply, ops))
        return real_fix(person, reply, ops) if use_real_claims else (reply, ops)

    monkeypatch.setattr(beat_router, "_version_reply", no_version)
    monkeypatch.setattr(beat_router.convo, "enforce_reply", passthrough)
    monkeypatch.setattr(beat_router.convo, "record", record)
    monkeypatch.setattr(intention, "check", fake_check)
    monkeypatch.setattr(claims, "fix_speed", fake_fix)
    return calls


def _refuse_llm(*args, **kwargs):
    raise AssertionError("the LLM should not be called for a deterministic phrase")


def test_section_aliases_exclude_pre_chorus_and_allow_trailing_punctuation():
    sections = [
        {"name": "pre-chorus", "label": "Build-up"},
        {"name": "chorus", "label": "Chorus"},
    ]
    assert prompts.drum_idea_sections("drums in the prechorus and pre-chorus only", sections) == [0]
    assert prompts.drum_idea_sections("drums in the build-up and chorus", sections) == [0, 1]
    custom = [
        {"name": "chorus", "label": "Final lift?"},
        {"name": "chorus", "label": "Choruses"},
    ]
    assert prompts.drum_idea_sections("drums in Final lift? and choruses", custom) == [0, 1]


def test_phrase_precedence_keeps_drum_requests_out_of_another_song():
    assert not prompts.wants_another_song("give the drums a different beat")
    assert prompts.wants_drum_idea("give the drums a different beat")
    assert not prompts.wants_another_song("another idea for the bass in the chorus")
    assert prompts.wants_another_song("another beat, not sounding like this one")
    assert not prompts.wants_drum_idea("another beat, not sounding like this one")
    assert prompts.wants_another_song("give me a completely different take")


def test_deterministic_drum_request_still_checks_intention_and_speed(monkeypatch):
    calls = _patch_flow(monkeypatch)
    monkeypatch.setattr(beat_router, "chat_structured", _refuse_llm)
    response = asyncio.run(beat_router.beat_conversation("p", _request("give the drums a different beat")))
    expected = [{"op": "try_another", "part": "drums", "section": None}]
    assert response.actions[0].type == "beat_operations"
    assert response.actions[0].params["operations"] == expected
    assert calls["check"] == [("give the drums a different beat", expected)]
    assert calls["fix"][0][2] == expected
    assert calls["recorded"] and response.staged is True
    assert "nothing has been made yet" in response.message.lower()
    assert "Apply" in response.message


def test_structure_generation_keeps_the_deterministic_edit(monkeypatch):
    calls = _patch_flow(monkeypatch)
    monkeypatch.setattr(beat_router, "chat_structured", _refuse_llm)

    async def write_facet(project_id, facet, data, **kwargs):
        return SimpleNamespace(id="structure-1")

    monkeypatch.setattr(beat_router.song_store, "write_facet", write_facet)
    message = "Use intro, verse, chorus, outro and give the drums a different beat"
    response = asyncio.run(beat_router.beat_conversation("p", _request(message)))
    assert [a.type for a in response.actions] == ["generate_full_beat", "beat_operations"]
    assert response.actions[0].params["structure_context"]["facet_version_id"] == "structure-1"
    assert calls["check"][0][1] and calls["fix"][0][2]
    assert response.staged is True


def test_staged_reply_does_not_claim_the_change_was_made(monkeypatch):
    calls = _patch_flow(monkeypatch, use_real_claims=True)

    async def passthrough_system(project_id, room, system):
        return system

    async def brief(project_id, system, role):
        return system

    async def no_identity(*args, **kwargs):
        return None

    def chat(system, messages):
        return {"message": "I made the chorus bigger and it's done.", "actions": [
            {"type": "beat_operations", "params": {"operations": [{"op": "bigger", "section": 3}]}},
        ]}

    monkeypatch.setattr(beat_router.convo, "with_earlier", passthrough_system)
    monkeypatch.setattr(beat_router, "system_with_brief", brief)
    monkeypatch.setattr(beat_router, "chat_structured", chat)
    from app.services.team import identity

    monkeypatch.setattr(identity, "handle_reply", no_identity)
    response = asyncio.run(beat_router.beat_conversation("p", _request("make the chorus bigger")))
    assert response.staged is True
    assert "nothing has been made yet" in response.message.lower()
    assert "I made" not in response.message
    assert "done" not in response.message
    assert calls["recorded"][0][1] == response.message


def test_half_and_double_time_emit_explicit_speed_amounts():
    assert claims.speed_wanted("can we do half-time?") == ("slower", "half")
    assert claims.speed_wanted("make it double time") == ("faster", "double")
    _, half = claims.fix_speed("half-time please", "I'll change the drums.", [])
    assert half == [{"op": "slower", "amount": "half"}]
    _, double = claims.fix_speed("double-time please", "I'll change the drums.", [])
    assert double == [{"op": "faster", "amount": "double"}]
    _, replaced = claims.fix_speed("half time", "I'll slow it a little", [{"op": "slower", "amount": "a_little"}])
    assert replaced == [{"op": "slower", "amount": "half"}]


def test_half_and_double_amounts_are_accepted_by_the_engine():
    for operation in ({"op": "slower", "amount": "half"}, {"op": "faster", "amount": "double"}):
        try:
            ops_mod.parse([operation])
        except ops_mod.OpError as exc:
            pytest.fail(f"ops.py does not yet support {operation['amount']} speed: {exc}")


def test_update_section_reorders_when_only_new_index_is_given(monkeypatch):
    sections = [{"index": 0, "label": "Intro"}, {"index": 1, "label": "Verse"}, {"index": 2, "label": "Outro"}]
    written = []

    async def active_state(project_id):
        return {"active_beat_version_id": "v1"}

    async def version(version_id):
        return {"params": {"sections": sections}}

    class Table:
        def update(self, values):
            written.append(values)
            return self

        def eq(self, column, value):
            return self

        def execute(self):
            return SimpleNamespace(data=[])

    from app.db import client, beat as beat_db, projects as projects_db

    monkeypatch.setattr(projects_db, "get_project_active_state", active_state)
    monkeypatch.setattr(beat_db, "get_beat_version", version)
    monkeypatch.setattr(client, "get_supabase", lambda: SimpleNamespace(table=lambda name: Table()))
    result = asyncio.run(beat_router.update_section("p", 0, UpdateSectionRequest(new_index=2)))
    assert result == {"status": "ok"}
    assert [s["label"] for s in written[0]["params"]["sections"]] == ["Verse", "Outro", "Intro"]
    assert [s["index"] for s in written[0]["params"]["sections"]] == [0, 1, 2]

    with pytest.raises(HTTPException):
        asyncio.run(beat_router.update_section("p", 0, UpdateSectionRequest(new_index=9)))
