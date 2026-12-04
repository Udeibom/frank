# Frank — Project Structure

## Repository Layout

```
Frank/
├── frontend/                    # Next.js application
│   ├── app/                     # App Router pages and layouts
│   │   ├── (auth)/              # Login, signup
│   │   ├── (studio)/            # Main studio pages
│   │   │   ├── layout.tsx       # Studio shell (Song Strip, Rail)
│   │   │   ├── songs/           # Project dashboard
│   │   │   ├── new-song/        # Redirect trampoline: creates a project and drops into studio
│   │   │   ├── taste/           # Cross-song taste memory (view, edit, forget)
│   │   │   └── [projectId]/     # Per-project studio
│   │   │       ├── layout.tsx   # Project shell (never unmounts between rooms)
│   │   │       ├── idea/        # Room 1: Words
│   │   │       ├── feel/        # Room 2: Feeling
│   │   │       ├── beat/        # Room 3: Music
│   │   │       ├── voice/       # Room 4: Voice
│   │   │       ├── mix/         # Room 5: Blend
│   │   │       ├── export/      # Room 6: Finish
│   │   │       └── yours/       # Room 7: Identity brief (what makes this song yours)
│   │   ├── api/
│   │   │   ├── frank/           # Proxies Frank's plain-language query to the backend
│   │   │   ├── region/          # Returns x-vercel-ip-country for the Gemini region rule
│   │   │   └── wake/            # Called by an external cron job: pings the backend to prevent cold starts
│   │   ├── layout.tsx           # Root layout
│   │   └── page.tsx             # Landing page
│   ├── components/
│   │   ├── ui/                  # shadcn/ui base components (button, textarea, choice-menu)
│   │   ├── shell/               # SongStrip, Rail, FrankPanel, SongTree, NextStepBar, StartDrawer
│   │   ├── studio/              # Room-specific: DirectionCard, BeatTimeline, BeatVersions,
│   │   │                        #   BlendOrgans (ListenPanel, AtmospherePanel),
│   │   │                        #   HumIntake, RhythmIntake, Arrangement
│   │   ├── audio/               # PlayButton, Waveform, VocalRecorder, PitchDisplay,
│   │   │                        #   HeadphoneCheck, DelayCheck, SoundShape
│   │   ├── conversation/        # ConversationPanel, FrankNote, ChangeLine
│   │   └── auth/                # AuthForm
│   ├── lib/
│   │   ├── api/                 # API client functions (one file per backend router domain)
│   │   ├── audio/               # sessionPlayer.ts (sample-accurate aligned playback)
│   │   └── utils.ts
│   ├── store/                   # Zustand stores
│   │   ├── audio.ts             # The AudioEngine: the one place anything plays from
│   │   ├── project.ts           # Project state and active-state pointers
│   │   ├── session.ts           # Signed-in user (mirror of Supabase cookie)
│   │   ├── song.ts              # The live song record (song_facet_versions)
│   │   └── directions.ts        # Feel Lab direction cards
│   ├── types/                   # TypeScript type definitions
│   │   ├── project.ts
│   │   ├── audio.ts
│   │   ├── api.ts
│   │   └── song.ts
│   ├── hooks/
│   └── public/
│
├── backend/                     # Python FastAPI application
│   ├── app/
│   │   ├── main.py              # FastAPI app entry point, lifespan sweep, middleware
│   │   ├── auth.py              # JWT validation, project ownership dependency
│   │   ├── routers/             # Route handlers
│   │   │   ├── projects.py      # Project CRUD
│   │   │   ├── lyrics.py        # Words room
│   │   │   ├── feel.py          # Feeling room (textures, fingerprint, hum, tap)
│   │   │   ├── beat.py          # Music room (generate, operations, sections, versions)
│   │   │   ├── voice.py         # Voice room (takes, guide, correction, comp, harmony)
│   │   │   ├── mix.py           # Blend room (render, conversation, atmosphere)
│   │   │   ├── export.py        # (legacy; most export logic is now in finish.py)
│   │   │   ├── finish.py        # Finish room (intent, identity, surprise, parts, notes, credits)
│   │   │   ├── intake.py        # Start from hum, rhythm, lyrics, description, voice memo,
│   │   │   │                    #   recording, picture, or moment
│   │   │   ├── listen.py        # Listener measurements endpoint
│   │   │   ├── refine.py        # Refine loop (proposals, preview, choose, resolve)
│   │   │   ├── song.py          # Song record (facets, versions, decisions, phase, peaks)
│   │   │   ├── taste.py         # Taste memory (edit, forget)
│   │   │   ├── references.py    # Reference songs (upload, Jamendo search, MusicBrainz lookup)
│   │   │   ├── conversation.py  # Shared conversation routes (Idea co-writer, speak, history)
│   │   │   └── jobs.py          # Async job status polling
│   │   ├── services/
│   │   │   ├── audio/           # pitch.py, mixing.py, mastering.py, comp.py, harmony.py,
│   │   │   │                    #   convert.py, guide.py, bleed.py, align.py, duration.py,
│   │   │   │                    #   engineer.py, shape.py, song_notes.py, sung_guide.py,
│   │   │   │                    #   vocal_notes.py, vocal_resolution.py, plugins.py
│   │   │   ├── generation/      # theory.py, composer.py, renderer.py, beat.py, texture.py,
│   │   │   │                    #   lead.py, accompany.py, fingerprint.py, hum.py, grooves.py,
│   │   │   │                    #   ops.py, polish.py, rng.py, sampled.py, styles.py, touches.py,
│   │   │   │                    #   moments.py + styles/ (grooves.json, chord_tables.json, etc.)
│   │   │   ├── intake/          # lyrics.py, melody.py, merge.py, hints.py, moment.py, pace.py,
│   │   │   │                    #   pitch_track.py, picture.py, preview.py, rhythm.py, feeling_table.py
│   │   │   ├── song/            # record.py, store.py, brief.py, sections.py, versions.py
│   │   │   ├── refine/          # propose.py, resolve.py, models.py, experiments.py
│   │   │   ├── finish/          # intent.py, surprise.py, notes_file.py, parts_zip.py
│   │   │   ├── taste/           # store.py, signals.py, rules.py
│   │   │   ├── team/            # roles.py, plain.py, identity.py, intention.py,
│   │   │   │                    #   conversation_store.py, claims.py
│   │   │   ├── listener/        # service.py, dsp.py, findings.py, models.py, style.py, ears.py
│   │   │   ├── llm/             # groq_client.py, prompts.py, whisper.py, gemini_media.py
│   │   │   ├── remote/          # spaces.py, organs.py (Space clients with fallback)
│   │   │   ├── reference/       # metadata.py (MusicBrainz + ListenBrainz), analyse.py, jamendo.py, research.py
│   │   │   ├── memory/          # timing.py, sound.py (pgvector memory, later)
│   │   │   ├── jobs/            # dispatch.py, beat_runner.py, voice_runner.py, mix_runner.py,
│   │   │   │                    #   export_runner.py, refine_runner.py, intake_runner.py,
│   │   │   │                    #   listen_runner.py, atmosphere_runner.py, reference_runner.py,
│   │   │   │                    #   runner.py (textures), staleness.py
│   │   │   ├── storage/         # files.py, signing.py
│   │   │   ├── sounds/          # freesound.py
│   │   │   ├── budget.py        # Monthly allowances for Exa and Firecrawl
│   │   │   ├── provenance.py    # Credits for every part that shaped a song
│   │   │   └── region.py        # Gemini region rule (EEA/CH/UK block)
│   │   ├── models/              # Pydantic data models (one per router domain)
│   │   ├── db/                  # Database access (beat.py, feel.py, jobs.py, lyrics.py,
│   │   │                        #   mix.py, projects.py, refine.py, song.py, voice.py,
│   │   │                        #   export.py, client.py)
│   │   └── config.py
│   ├── db/migrations/           # 001 through 013 (additive, safe to re-run)
│   ├── scripts/                 # fetch_soundfont.sh, mutate_check.py, listen_reference.py,
│   │                            #   baseline_audit.py, pitch_compare.py, ops/ (e2e, demo_runs, rls_check)
│   ├── tests/                   # test_properties_*.py (Hypothesis) + test_*.py (unit/integration)
│   ├── requirements.txt
│   ├── requirements-dev.txt
│   └── Procfile
│
├── spaces/
│   ├── frank-ears/              # Gradio ZeroGPU Space: listening models (CLAP, EffNet, etc.)
│   └── frank-hands/             # Gradio ZeroGPU Space: generation models (AMT, Kokoro, DDSP, etc.)
├── tools/
│   └── listener_mcp/            # Frank's Listener as a local MCP server (measure_file, find_issues_file, compare_files)
├── powers/
│   └── frank-sound-engineering/ # Packages the Listener MCP as a Kiro Power
├── .kiro/
│   ├── steering/
│   ├── specs/
│   ├── agents/
│   ├── hooks/
│   └── skills/
├── .github/workflows/ci.yml     # Backend tests, frontend build, four checker scripts, mutation check
└── README.md
```

## Naming Conventions

- **Files**: `kebab-case.tsx` for components, `camelCase.ts` for utilities
- **Components**: PascalCase, one component per file
- **API routes**: `snake_case` for Python, matching REST conventions
- **Environment variables**: `SCREAMING_SNAKE_CASE`
- **Database tables**: `snake_case`
- **Supabase storage buckets**: `kebab-case` — actual names: `vocals`, `beats`, `mixes`, `hums`, `voice-memos`, `textures`, `exports`, `job-inputs`

## The Seven Rooms Are Pages, Not Modals

Each room is its own route inside a project. The user sees the plain names **Words, Feeling, Music, Voice, Blend, Finish, Yours**; the route slugs stay `idea`, `feel`, `beat`, `voice`, `mix`, `export`, `yours` so links and saved state do not break. Code, API and database names keep the original terms. All rooms are always accessible with no locks and no linear flow.

The shell (Song Strip, Rail, Frank panel) lives in the project layout and **never unmounts** while navigating between rooms. Each room fills the stage and may lay it out however its work needs.

## Audio Files Never Live in the Repo

All audio files are stored in Supabase Storage. All buckets are private. The backend hands signed URLs (2-hour TTL) to the browser via the signed-URL ASGI middleware. Never commit audio files.

## TypeScript Is Required on the Frontend

All `.tsx` and `.ts` files must be properly typed. No `any` unless there is an explicit comment explaining why. API response types must be defined in `types/api.ts` or `types/song.ts`.

## Python Type Hints Are Required on the Backend

All function signatures must have type hints. Pydantic models must be used for all request and response bodies.
