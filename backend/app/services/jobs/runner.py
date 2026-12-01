"""
Background job runner.

Generation work (textures now, beats/mixes later) is CPU-bound and takes several
seconds. Running it inside a request handler would block the worker and risk a
Render free-tier timeout. So routes create a job row, schedule the work via
FastAPI BackgroundTasks, and return a job_id immediately. The frontend polls
the job status endpoint until the result is ready.

Each runner: marks the job processing, does the work, uploads audio, writes the
DB record, and marks the job complete (or failed with a friendly message).
"""

from __future__ import annotations
import asyncio

from app.db import jobs as jobs_db
from app.services.jobs.heavy import run_heavy
from app.db import feel as feel_db
from app.db import projects as projects_db
from app.services.storage.files import upload_audio
from app.services.generation import fingerprint as fp_utils
from app.services.generation.texture import generate_texture_wav, texture_seed
from app.services.audio import shape

_inflight: dict[tuple[str, str], asyncio.Future[dict]] = {}


async def _cache_for(project_id: str, fingerprint: dict, new_variation: bool) -> tuple[str, int]:
    count = len(await feel_db.list_textures(project_id))
    if not new_variation:
        return fp_utils.texture_cache_key(fingerprint, 0), 0
    for variation in range(count, count + 64):
        key = fp_utils.texture_cache_key(fingerprint, variation)
        if not await feel_db.find_cached_texture(project_id, key):
            return key, variation
    return fp_utils.texture_cache_key(fingerprint, count), count


async def _remember_seed(
    project_id: str, fingerprint_id: str | None, fingerprint: dict, seed: dict
) -> str | None:
    row = None
    if fingerprint_id:
        row = await feel_db.get_fingerprint(project_id, fingerprint_id)
        if row and (row.get("fingerprint") or {}).get("texture_seed") == seed:
            return fingerprint_id
    stored = dict((row or {}).get("fingerprint") or fingerprint or {})
    saved = await feel_db.save_fingerprint(
        project_id, {**stored, **fingerprint, "texture_seed": seed}, (row or {}).get("conversation_summary")
    )
    saved_id = saved["id"]
    await projects_db.update_project_active_state(project_id, {"active_fingerprint_id": saved_id})
    return saved_id


def _failure_detail(exc: Exception) -> str:
    text = str(exc).strip()
    if isinstance(exc, (ValueError, TypeError, KeyError)):
        return f"That direction couldn't be read just now: {text[:200]}"
    return f"Frank couldn't make that sound just now ({type(exc).__name__}). Want to try again?"


async def run_texture_job(
    job_id: str, project_id: str, fingerprint: dict, fingerprint_id: str | None, new_variation: bool = False
) -> None:
    """
    Generate a Feel Lab texture: render audio, store it, record it.
    A repeated sound reuses the same-direction cache; an explicit new take gets
    its own cache key. Concurrent renders of one key share a single result.
    """
    try:
        await jobs_db.mark_processing(job_id)
        cache_key, variation = await _cache_for(project_id, fingerprint, new_variation)
        identity = (project_id, cache_key)
        waiting = _inflight.get(identity)
        if waiting is not None:
            await jobs_db.mark_complete(job_id, await asyncio.shield(waiting))
            return

        loop = asyncio.get_running_loop()
        shared: asyncio.Future[dict] = loop.create_future()
        _inflight[identity] = shared
        try:
            cached = await feel_db.find_cached_texture(project_id, cache_key)
            if cached:
                points = await asyncio.to_thread(shape.shape_of_texture, cached["id"], cached["audio_url"])
                result = {
                    "audio_url": cached["audio_url"],
                    "texture_id": cached["id"],
                    "cached": True,
                    "waveform": points,
                    "seed": texture_seed(fingerprint, variation),
                    "fingerprint_id": cached.get("fingerprint_id"),
                }
            else:
                seed = texture_seed(fingerprint, variation)
                wav = await run_heavy(generate_texture_wav, fingerprint, variation)
                fp_id = await _remember_seed(project_id, fingerprint_id, fingerprint, seed)
                audio_url = upload_audio("textures", wav, extension="wav", name_prefix=cache_key)
                texture = await feel_db.save_texture(project_id, audio_url, cache_key, fp_id)
                points = await asyncio.to_thread(shape.shape_of_wav, wav)
                if points:
                    shape.remember(texture["id"], points)
                result = {
                    "audio_url": audio_url,
                    "texture_id": texture["id"],
                    "cached": False,
                    "waveform": points,
                    "seed": seed,
                    "fingerprint_id": fp_id,
                }
                try:
                    from app.services.memory import sounds
                    from app.services.taste.store import owner_of

                    owner = await asyncio.to_thread(owner_of, project_id)
                    await asyncio.to_thread(
                        sounds.embed_and_remember, "texture", texture["id"], wav, "wav", owner, project_id,
                        {"fingerprint_id": fp_id},
                    )
                except Exception:
                    pass
            if not shared.done():
                shared.set_result(result)
            await jobs_db.mark_complete(job_id, result)
        except Exception as exc:
            if not shared.done():
                shared.set_exception(exc)
                shared.add_done_callback(lambda f: f.exception())
            raise
        finally:
            _inflight.pop(identity, None)
    except Exception as exc:
        try:
            await jobs_db.mark_failed(job_id, _failure_detail(exc))
        except Exception:
            pass
        raise exc
