---
inclusion: fileMatch
fileMatchPattern: ["backend/app/db/**/*.py", "backend/db/migrations/**", "backend/app/services/song/**/*.py", "frontend/store/**/*.ts"]
---
# Frank — Project and Version System

## What a Project Is

A project in Frank represents one song. It has a name, a live song record, a full version history, and a collection of audio files. One user can have multiple projects. Projects are never deleted — they can be archived.

## The Song Record

The core of every project is the song record, backed by the `song_facet_versions` table (migration 003). It holds the song as six facets — `intent`, `feeling`, `melody`, `structure`, `references`, `identity_brief` — each with an append-only version history. Every change stores its parent version id, the operation name, and the author (which specialist role made it).

The `song_facet_active` table tracks which version of each facet is currently live, without duplicating data.

The frontend reads the song record via `store/song.ts` (Zustand) and `lib/api/song.ts`.

## Room State (Legacy Active Pointers)

The original six rooms still use `project_active_state` for their own active pointers:

- `active_lyrics_id` → Words room
- `active_fingerprint_id` → Feeling room
- `active_beat_version_id` → Music room
- `active_vocal_id`, `active_comp_id` → Voice room
- `active_mix_id` → Blend room

These coexist with the song record. New features that fit the song-record model use it; older room features keep their own pointers.

## Version History Rules

1. Every significant action creates a new version record — not a full copy of the song, a record of what changed
2. Audio files are never deleted from storage when superseded — only dereferenced
3. The user can label any version and restore from it
4. Branching: the user can fork from any prior version to explore a different direction, keeping both
5. Auto-save happens after every action that changes state — there is no manual save

## What "Active" Means

Each layer has an "active" pointer. The active version is what plays when the user hits play. Changing the active pointer is instant — no re-render needed if the file already exists.

## Project Dashboard

The user sees all their projects at `/songs`. Each project shows its title, last-worked-on date, and which rooms have content. Clicking a project navigates to its Words room.

## Naming

Project titles are auto-suggested from the first meaningful line of the words once the song is titled "Untitled Song" (the idea page offers it as a FrankNote). The user can rename at any time.

Takes are named "Take" by default; the user can rename them. Beat versions are named "Beat v1", "Beat v2", etc.

## Data That Must Never Be Lost

- Every lyric version ever written
- Every vocal take ever recorded (original WAV)
- Every beat version ever generated
- Every direction (Feel Lab texture) ever approved or set aside
- The identity brief at every point in time

If in doubt, keep it. Storage is cheap. Lost creative work is devastating.
