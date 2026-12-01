from app.services.jobs import dispatch
from typing import Any

from fastapi import APIRouter, HTTPException, BackgroundTasks
from pydantic import BaseModel, Field

from app.models.beat import (
    GenerateBeatRequest,
    EditSectionRequest,
    AddStemRequest,
    MuteStemRequest,
    BeatConversationRequest,
    BeatConversationResponse,
    SetActiveBeatRequest,
    UpdateSectionRequest,
    BeatVersionResponse,
    JobResponse,
)
from app.models.conversation import ConversationAction
from app.services.llm.groq_client import chat_structured
from app.services.song.record import system_with_brief
from app.services.team import conversation_store as convo
from app.services.llm.prompts import (
    BEAT_ROOM_SYSTEM,
    build_beat_room_messages,
    drum_idea_sections,
    wants_another_song,
    wants_drum_idea,
)
from app.services.jobs.beat_runner import run_full_beat_job, run_operations_job
from app.services.generation import beat as beat_engine
from app.services.generation import fingerprint as fp_utils
from app.services.generation import ops as ops_mod
from app.services.jobs.mix_runner import run_vocal_preview_job
from app.db import feel as feel_db
from app.db import jobs as jobs_db
from app.db import beat as beat_db
from app.db import projects as projects_db
from app.db import voice as voice_db
from app.services.song import store as song_store
from app.services.song.sections import generation_for_stated_structure, parse_section_order, structure_from_order

router = APIRouter(prefix="/projects/{project_id}/beat", tags=["beat"])

_ALLOWED_ACTIONS = {
    "generate_full_beat",
    "beat_operations",
    "restore_version",
    "set_section_label",
    "refine",
    "restart_from_approved",
}


@router.post("/generate", response_model=JobResponse)
async def generate_beat(
    project_id: str, body: GenerateBeatRequest, background: BackgroundTasks
) -> JobResponse:
    """Start full beat generation as a background job."""
    job = await jobs_db.create_job(project_id, job_type="generate_beat")
    args: list[Any] = [project_id, body.fingerprint]
    if body.structure_context is not None:
        args.append(body.structure_context)
    await dispatch.start(background, job, run_full_beat_job, *args)
    return JobResponse(job_id=job["id"])


class OperationsRequest(BaseModel):
    operations: list[dict[str, Any]] = Field(min_length=1, max_length=8)


async def _start_operations(project_id: str, operations: list[dict], background: BackgroundTasks) -> JobResponse:
    """Validate first (a bad change is refused at once, in plain words), then render in the background."""
    try:
        ops_mod.parse(operations)
    except ops_mod.OpError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    job = await jobs_db.create_job(project_id, job_type="beat_operations")
    await dispatch.start(background, job, run_operations_job, project_id, operations)
    return JobResponse(job_id=job["id"])


@router.post("/operations", response_model=JobResponse)
async def beat_operations(project_id: str, body: OperationsRequest, background: BackgroundTasks) -> JobResponse:
    """Apply typed edit operations to the active beat as a new version (song-engine spec 04, requirement 5.3)."""
    return await _start_operations(project_id, body.operations, background)


@router.post("/generate-section", response_model=JobResponse)
async def generate_section(project_id: str, body: EditSectionRequest, background: BackgroundTasks) -> JobResponse:
    """Older clients: "start this section fresh" is a new idea for every part of that section."""
    return await _start_operations(project_id, [{"op": "try_another", "section": body.section_index}], background)


@router.post("/add-stem", response_model=JobResponse)
async def add_stem(project_id: str, body: AddStemRequest, background: BackgroundTasks) -> JobResponse:
    """Older clients: add a part to one or all sections."""
    return await _start_operations(project_id, [{"op": "add_part", "part": body.stem_type, "section": body.section_index}], background)


@router.post("/mute-stem", response_model=JobResponse)
async def mute_stem(project_id: str, body: MuteStemRequest, background: BackgroundTasks) -> JobResponse:
    """Older clients: take a part out of one or all sections."""
    return await _start_operations(project_id, [{"op": "remove_part", "part": body.stem_type, "section": body.section_index}], background)


async def _version_reply(project_id: str, room: str, message: str, *, record: bool = True) -> dict | None:
    """
    "Give me the second version back" is resolved here against the real versions, labels, dates and decisions
    (refine-loop requirement 5.2), not left to the model. Clear: the action puts it back. Unclear: both to hear.
    """
    from app.routers.refine import go_back
    from app.services.refine.resolve import is_about_versions

    if not is_about_versions(message):
        return None
    out = await go_back(project_id, message, room, apply=False)  # type: ignore[arg-type]
    if out["status"] == "none":
        return None
    if out["status"] == "resolved":
        kind = "restore_version" if room == "beat" else "restore_mix_version"
        actions = [ConversationAction(type=kind, params={"version_id": out["version"]["id"]})]
    else:
        actions = [ConversationAction(type="compare_versions", params={"layer": room, "candidates": out["candidates"]})]
    reply = out["message"]
    if record:
        reply = await convo.enforce_reply(project_id, room, reply)
        await convo.record(project_id, room, message, reply, [a.model_dump() for a in actions])
    return {"message": reply, "actions": actions}


def _staged_operations(actions: list[ConversationAction]) -> list[dict]:
    return [
        o for a in actions if a.type == "beat_operations"
        for o in (a.params.get("operations") or []) if isinstance(o, dict)
    ]


def _staged_reply(count: int) -> str:
    if count == 1:
        return "I've noted that change. Nothing has been made yet — press Apply when you want me to make it."
    return f"I've noted {count} changes. Nothing has been made yet — press Apply when you want me to make them."


@router.post("/conversation", response_model=BeatConversationResponse)
async def beat_conversation(
    project_id: str, body: BeatConversationRequest
) -> BeatConversationResponse:
    """Beat Room conversation: turns reactions into typed beat edits."""
    history = [{"role": m.role, "content": m.content} for m in body.history]
    if not history:   # after a reload the page has nothing; the stored conversation is the memory
        history = convo.recent_messages(await convo.history(project_id, "beat"))
    result: dict[str, Any] = {"message": ""}
    actions: list[ConversationAction] = []
    deterministic = False
    if beat_engine.wants_approved_start(body.message):
        try:
            latest = await feel_db.get_latest_fingerprint(project_id)
        except Exception:  # noqa: BLE001
            latest = None
        if fp_utils.approved_start((latest or {}).get("fingerprint")):
            result["message"] = "I'll start from the feeling you kept and let the rest grow out of it."
            actions.append(ConversationAction(type="restart_from_approved", params={}))
            deterministic = True
    if not deterministic:
        early = await _version_reply(project_id, "beat", body.message, record=False)
        if early:
            result["message"] = early["message"]
            actions = list(early["actions"])
            deterministic = True
        elif wants_drum_idea(body.message):
            where = drum_idea_sections(body.message, list(body.beat_state.get("sections") or []))
            result["message"] = "I'll give the drums there a different groove — have a listen when it's ready."
            actions.append(ConversationAction(type="beat_operations", params={
                "operations": [{"op": "try_another", "part": "drums", "section": where}],
            }))
            deterministic = True
        elif wants_another_song(body.message):
            result["message"] = "I'll build a whole new take with the same feeling — listen and tell me how it feels."
            actions.append(ConversationAction(type="beat_operations", params={"operations": [{"op": "another_song"}]}))
            deterministic = True
    stated_order = parse_section_order(body.message)
    stated_structure_id = None
    if len(stated_order) >= 2:
        stated = await song_store.write_facet(
            project_id,
            "structure",
            structure_from_order(stated_order),
            author="user",
            operation="set_section_order",
            label="Section order from the beat room",
        )
        stated_structure_id = stated.id
    if not deterministic:
        messages = build_beat_room_messages(body.beat_state, history, body.message)
        system = await convo.with_earlier(project_id, "beat", await system_with_brief(project_id, BEAT_ROOM_SYSTEM, "beat_maker"))
        try:
            result = chat_structured(system, messages)
            from app.services.team.identity import handle_reply

            await handle_reply(project_id, result, body.message, "beat")   # a named artist becomes a feeling (spec 10)
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail="Frank zoned out for a second — say that again?",
            ) from exc
        actions = [
            ConversationAction(type=a["type"], params=a.get("params", {}))
            for a in result.get("actions", [])
            if isinstance(a, dict) and a.get("type") in _ALLOWED_ACTIONS
        ]
        from app.services.refine.resolve import wants_refine

        if wants_refine(body.message) and not any(a.type == "refine" for a in actions):
            actions = [ConversationAction(type="refine", params={"concern": body.message[:300]})]
            result["message"] = "I'll listen to the song properly and come back with a few ideas you can hear before choosing."
    if stated_structure_id:
        structure_action = generation_for_stated_structure(stated_structure_id)
        structure = ConversationAction(type=structure_action["type"], params=structure_action["params"])
        actions = [structure, *actions]
        result["message"] = "Got it — I'll rebuild the beat around that section order."
    from app.services.team import intention

    asked_ops = _staged_operations(actions)
    say_instead, run_instead = await intention.check(project_id, body.message, asked_ops, list(body.beat_state.get("sections") or []))
    if say_instead:
        actions = [a for a in actions if a.type != "beat_operations"]
        result["message"] = say_instead
    elif run_instead:
        actions = [a for a in actions if a.type != "beat_operations"]
        if run_instead:
            actions.append(ConversationAction(type="beat_operations", params={"operations": run_instead}))
        result["message"] = "Doing that now. Have a listen when it's ready and tell me how it feels."
    if not say_instead and not any(a.type == "refine" for a in actions):
        from app.services.team import claims

        ops_now = _staged_operations(actions)
        msg, fixed = claims.fix_speed(body.message, result.get("message", ""), ops_now)
        if fixed != ops_now:
            actions = [a for a in actions if a.type != "beat_operations"]
            if fixed:
                actions.append(ConversationAction(type="beat_operations", params={"operations": fixed}))
        result["message"] = msg
    reply = await convo.enforce_reply(project_id, "beat", result.get("message", ""))
    staged_ops = _staged_operations(actions)
    staged = bool(staged_ops)
    if staged:
        reply = _staged_reply(len(staged_ops))
    await convo.record(project_id, "beat", body.message, reply, [a.model_dump() for a in actions])
    return BeatConversationResponse(message=reply, actions=actions, staged=staged)


@router.post("/preview-with-vocal", response_model=JobResponse)
async def preview_with_vocal(
    project_id: str, background: BackgroundTasks
) -> JobResponse:
    """
    "Hear it with my vocal" — a quick preview mix of the active beat and the
    active vocal, so the user can judge whether the beat fits their voice. This
    reuses the mix renderer but is a throwaway: it does NOT create a mix version
    or move active_mix_id (voice-to-export-flow requirement 4).
    Only available when a vocal take exists.
    """
    takes = await voice_db.list_takes(project_id)
    has_vocal = any(
        not (t.get("is_harmony") or (t.get("label") or "").lower().startswith("harmony")) for t in takes
    )
    if not has_vocal:
        raise HTTPException(
            status_code=400,
            detail="Record a vocal first, then you can hear it over the beat.",
        )

    # A vocal-forward preview so the voice is clearly audible over the beat
    preview_params = {
        "vocal_gain_db": 1.0,
        "beat_gain_db": -7.0,
        "harmony_enabled": False,
        "vocal_effects": [],
        "beat_effects": [],
        "section_gain_db": {},
    }
    job = await jobs_db.create_job(project_id, job_type="vocal_preview")
    await dispatch.start(background, job, run_vocal_preview_job, project_id, preview_params)
    return JobResponse(job_id=job["id"])


@router.get("/versions", response_model=list[BeatVersionResponse])
async def list_beat_versions(project_id: str) -> list[BeatVersionResponse]:
    versions = await beat_db.list_beat_versions(project_id)
    return [
        BeatVersionResponse(
            id=v["id"],
            project_id=v["project_id"],
            render_url=v.get("render_url"),
            label=v.get("label"),
            params=v.get("params") or {},
            created_at=str(v["created_at"]),
        )
        for v in versions
    ]


@router.post("/versions/active")
async def set_active_beat_version(
    project_id: str, body: SetActiveBeatRequest
) -> dict:
    try:
        v = await beat_db.get_beat_version(body.beat_version_id)
    except Exception:  # noqa: BLE001  .single() raises when nothing matches
        v = None
    if not v or v.get("project_id") != project_id:
        raise HTTPException(status_code=404, detail="I can't find that version of the beat.")
    await projects_db.update_project_active_state(
        project_id, {"active_beat_version_id": body.beat_version_id}
    )
    return {"status": "ok", "active_beat_version_id": body.beat_version_id}


@router.patch("/sections/{section_index}")
async def update_section(
    project_id: str, section_index: int, body: UpdateSectionRequest
) -> dict:
    """Rename or reorder a section in the active version's params."""
    if body.label is None and body.new_index is None:
        return {"status": "ok"}

    state = await projects_db.get_project_active_state(project_id)
    version_id = state.get("active_beat_version_id") if state else None
    if not version_id:
        raise HTTPException(status_code=404, detail="No active beat")

    version = await beat_db.get_beat_version(version_id)
    params = version.get("params") or {}
    sections = params.get("sections", [])
    position = next((i for i, s in enumerate(sections) if s.get("index") == section_index), None)
    if position is None and 0 <= section_index < len(sections):
        position = section_index
    if position is None:
        raise HTTPException(status_code=404, detail="That section isn't in the beat.")

    if body.label is not None:
        sections[position]["label"] = body.label
    if body.new_index is not None:
        if not 0 <= body.new_index < len(sections):
            raise HTTPException(status_code=400, detail="That section position isn't in the beat.")
        moved = sections.pop(position)
        sections.insert(body.new_index, moved)
        for i, section in enumerate(sections):
            section["index"] = i

    params["sections"] = sections
    from app.db.client import get_supabase

    get_supabase().table("beat_versions").update({"params": params}).eq(
        "id", version_id
    ).execute()
    return {"status": "ok"}


@router.post("/accompany", response_model=JobResponse)
async def accompany(project_id: str, background: BackgroundTasks) -> JobResponse:
    """A new part written around the person's own tune (frankenstein spec 14, requirement 3.4)."""
    from app.services.jobs.beat_runner import run_accompany_job

    job = await jobs_db.create_job(project_id, job_type="beat_accompany")
    await dispatch.start(background, job, run_accompany_job, project_id)
    return JobResponse(job_id=job["id"])


@router.post("/follow-voice", response_model=JobResponse)
async def follow_voice(project_id: str, background: BackgroundTasks) -> JobResponse:
    """The music rebuilt around the song's recording: their speed, chords that fit what they sing, their sections
    (core-path spec 15, requirement 8). A new version; the music they sang over is kept."""
    from app.services.jobs.beat_runner import run_follow_voice_job

    job = await jobs_db.create_job(project_id, job_type="follow_voice")
    await dispatch.start(background, job, run_follow_voice_job, project_id)
    return JobResponse(job_id=job["id"])
