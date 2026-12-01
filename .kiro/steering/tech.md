# Frank — Tech Stack

## Guiding Constraint

Every technology choice must work on a free tier and must not require GPU compute on the developer's local machine (Core i5 3rd gen, 4GB RAM). Heavy lifting happens in the cloud.

## Frontend

- **Next.js 14** (App Router) — main application shell
- **React 18** — UI layer
- **AudioEngine** (`frontend/store/audio.ts`) — the one place anything plays from. No other component creates an Audio element.
- **Web Audio API** — low-level recording, level metering, session playback for aligned takes
- **MediaRecorder API** — in-browser vocal recording
- **MediaPipe HandLandmarker** (`@mediapipe/tasks-vision`) — camera gesture input in the Blend room (ConductPanel in `frontend/components/studio/BlendOrgans.tsx`). Runs in the browser; the camera picture never leaves the device
- **Zustand** — client-side state management (`project.ts`, `session.ts`, `audio.ts`, `song.ts`, `directions.ts`)
- **Supabase Realtime** — live job updates; the browser subscribes to `postgres_changes` on `async_jobs` and gets instant notifications. Polling is the fallback when Realtime is unavailable
- **shadcn/ui** — UI component library (button, textarea, choice-menu)
- **Tailwind CSS** — styling. Dark theme only; `color-scheme: dark` is set unconditionally
- **TypeScript** — all frontend code is TypeScript
- Deployed to **Vercel** (free tier). A Vercel cron at `/api/wake` pings the Render backend every 10 minutes to prevent cold starts

## Backend

- **Python 3.12** with **FastAPI** — main API server
- **Supabase** — PostgreSQL database, row level security, user auth (email/password only), file storage
- **Supabase Storage** — audio file storage. All buckets are private; the backend hands signed URLs to the browser. Buckets: `vocals`, `beats`, `mixes`, `hums`, `voice-memos`, `textures`, `exports`, `job-inputs`
- Deployed to **Render** (free tier, Docker web service)

## Audio Processing (Server-Side, CPU Only)

- **Rubber Band Library** (via `pylibrb`, which binds `librubberband` directly — not the CLI) — pitch shifting for vocal tuning, correction, harmony generation, and instrument timbre. Installed in the Dockerfile.
- **FFmpeg** — audio encoding, format conversion, MP3 export, bleed removal via audio-separator (called as a subprocess)
- **librosa** — `pyin` for pitch detection; beat tracking; RMS; tempo; alignment. Used throughout audio services
- **FluidSynth** (`libfluidsynth`) + **pyfluidsynth** — SoundFont synthesis for the procedural music engine. The default SoundFont is `MuseScore_General.sf3` (MIT, ~39 MB; fetched at build time by `scripts/fetch_soundfont.sh`)
- **sfizz** (`sfizz_render` binary, built in the Dockerfile from source) — plays piano, strings, bass, harp, woodwinds and brass from the Versilian Studios VSCO-2 CE sample library (CC0). Falls back to FluidSynth silently if sfizz or samples are unavailable. See `backend/app/services/generation/sampled.py`
- **soundfile** — audio file I/O (supports WAV and, with the right libsndfile build, MP3)
- **pedalboard** (Spotify) — effects chain for mixing and mastering; also used for Dragonfly Reverb plugin
- **numpy** — sample buffer handling throughout
- **mido** — MIDI file construction (used for the notes export in the Finish room)
- **pretty_midi** — MIDI analysis (installed; used in selected analysis paths)
- **WaveSurfer.js** (`wavesurfer.js`) — waveform visualisation in the browser from peaks returned by `GET /song/peaks`
- Pitch detection uses **librosa `pyin`** as the primary tracker. Basic Pitch (Spotify, Apache 2.0) is installed as a secondary tracker for comparison only (`backend/scripts/pitch_compare.py`); `pyin` is better on vibrato and breathy hums

All audio processing runs on the Render backend. No GPU required — all operations are CPU-based.

## AI / ML (External APIs, Free Tiers)

- **Groq API** (`openai/gpt-oss-120b`) — primary conversation model. JSON mode, temperature 0.7 by default. The model name lives in one place: `backend/app/services/llm/groq_client.py`
- **Gemini** (`gemini-flash-latest` via Google AI) — fallback when Groq fails. Never called for requests from the EEA, Switzerland or the UK (`backend/app/services/region.py`; region is sent in `X-Frank-Region` header by the frontend)
- **Whisper** (`whisper-large-v3-turbo` via Groq) — speech-to-text for voice memos and word timing extraction
- Two **Hugging Face ZeroGPU Spaces** (free tier; every call has a plain-words fallback when the Space is asleep or out of GPU time):
  - **frank-ears** (`spaces/frank-ears/`) — LAION CLAP embeddings, Essentia Discogs-EffNet style labels, MTG-Jamendo mood labels, Meta Audiobox Aesthetics, All-In-One structure detection, madmom chords, PESTO pitch, BS-RoFormer voice/music separation, Matchering, DeepFilterNet noise removal, GoEmotions text emotions
  - **frank-hands** (`spaces/frank-hands/`) — Anticipatory Music Transformer (notes around a melody), Kokoro TTS (Frank's reading voice), DDSP timbre (hum as violin/flute/etc.), DiffSinger guide voice, Stable Audio Open atmosphere
- **Basic Pitch** is installed in `frank-ears` for ONNX-based pitch; not the primary pitch tracker

### Instrumental generation: Frank's own procedural engine (not MusicGen)

There is no free hosted path to MusicGen. Frank generates instrumentals with its own procedural engine:

- **Music theory in code** (`theory.py`) → chord progressions, scale notes, progressions chosen by mood
- **Composer** (`composer.py`) → builds MIDI-like note events per instrument part per section
- **Lead melody** (`lead.py`) → when a confirmed hum exists, it becomes the chorus melody note-for-note, and chords are chosen to fit it
- **Renderer** (`renderer.py`) → plays parts through FluidSynth + SoundFont; sfizz plays melodic instruments when available
- **Grooves** (`grooves.py`, `styles/grooves.json`) → real drummers' timing from the Groove MIDI dataset (CC BY 4.0)
- **Beat storage** → one mixed MP3 file per section (intro, verse, chorus, bridge, outro) at 192 kbps, plus the assembled full render. The layer list lives in `beat_versions.params`, not as separate stem files
- **Fully controllable** → because composition is explicit, plain-language edits ("fuller verse", "bass quieter in the bridge") change specific parameters and re-render only the affected section

Mined datasets committed as small JSON (never the source files themselves): Groove MIDI (grooves), Chordonomicon/Lakh MIDI (chord tables, arrangement statistics), Song Describer (feeling words).

## Key Architectural Principles

1. **The frontend never processes audio** — all DSP happens server-side. The browser records, plays back, and runs MediaPipe gesture detection only.
2. **Every audio operation is versioned** — nothing is ever destructively overwritten. The `song_facet_versions` table keeps every change with its parent.
3. **The LLM never outputs audio** — it outputs plain language and structured parameters that the audio pipeline and `services/team/plain.py` act on.
4. **Free tier first** — if a component requires paid access, find the open-source or free-tier equivalent before considering paid options.
5. **No local model inference** — no Ollama, no local Whisper, no local anything that requires meaningful RAM or CPU on the developer machine.
6. **If a Space or outside service is unavailable, Frank carries on** — every call to a Space or external service goes through `services/remote/spaces.py`, which raises `RemoteUnavailable`; every caller has a CPU or plain-words fallback.

## API Communication

- Frontend to Backend: REST (JSON) over HTTPS. Every request includes `X-Frank-Region` (from `x-vercel-ip-country`) so the backend can apply the Gemini region rule
- Audio files: multipart form upload to backend, stored in Supabase Storage as signed URLs returned to the browser
- Long-running jobs: async task queue; frontend uses Supabase Realtime for instant updates and falls back to polling `/jobs/{job_id}/status`; jobs stranded at startup are swept by the lifespan handler; jobs older than 10 minutes are marked failed on the next poll
- LLM calls: always made from the backend, never directly from the frontend (keys never exposed to client)

## Environment Variables

All secrets live in environment variables, never in code:

- `GROQ_API_KEY`
- `GEMINI_API_KEY`
- `HF_TOKEN` (calls Frank's own Hugging Face Spaces)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_API_URL`
- `FREESOUND_API_KEY`, `JAMENDO_CLIENT_ID`, `EXA_API_KEY`, `FIRECRAWL_API_KEY` (optional; each feature says plainly when its key is missing; `services/budget.py` tracks monthly allowances for Exa and Firecrawl)
