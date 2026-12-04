---
inclusion: fileMatch
fileMatchPattern: ["backend/Dockerfile", "render.yaml", ".github/workflows/**", "frontend/vercel.json", "spaces/**", "backend/app/config.py"]
---
# Frank — Deployment

## Free Tier Architecture

Every service in Frank's production deployment uses a free tier.

| Component | Service | Notes |
|---|---|---|
| Frontend | Vercel | Unlimited deploys, 100 GB bandwidth/month |
| Backend API | Render (free Docker web service) | Spins down after 15 min inactivity; an external cron job calls `/api/wake` every 10 to 14 min |
| Database | Supabase | 500 MB database, 1 GB storage, 50 MB file uploads |
| Auth | Supabase Auth | Email + password, no email verification |
| LLM | Groq | `openai/gpt-oss-120b`; free tier rate limits apply |
| LLM fallback | Google Gemini | `gemini-flash-latest`; never called for EEA/CH/UK |
| Speech-to-text | Groq (Whisper) | `whisper-large-v3-turbo` |
| Music engine | Frank's procedural engine (FluidSynth + sfizz) | Free, CPU-only, self-contained |
| Neural models | Two Hugging Face ZeroGPU Spaces | Daily GPU quota; every call has a CPU or plain-words fallback |
| Dataset mining | Kaggle notebooks (offline) | Results committed as small JSON |
| Audio storage | Supabase Storage | Included in free tier; all 8 buckets are private |
| Reference search | Exa, Firecrawl | Optional; `services/budget.py` enforces monthly limits |
| Audio references | Jamendo (CC) | Reference songs chosen by the person |
| External metadata | MusicBrainz, ListenBrainz | 1 request/second; honoured in `services/reference/metadata.py` |
| Atmosphere sounds | Freesound | Optional; needs `FREESOUND_API_KEY` |

## Backend must deploy via Docker

Frank's engine depends on native system libraries (FluidSynth, FFmpeg, Rubber Band, sfizz) which pip cannot install. The backend deploys from `backend/Dockerfile`, which builds sfizz from source, installs the other libraries, and fetches the SoundFont at build time. `render.yaml` describes the service; pushes to `main` deploy it automatically.

The SoundFont (~39 MB for MuseScore General, MIT licence) is not committed to the repo. `scripts/fetch_soundfont.sh` downloads it during the Docker build and during local setup.

## Cold Start

Render free tier spins down after 15 minutes of inactivity. The first request after spin-down takes 30–60 seconds. Mitigation: an external cron job (cron-job.org or similar) calls `/api/wake` every 10 to 14 minutes, and that route pings `GET /health` to keep the backend warm. If the health check takes more than 3 seconds, the frontend shows "Frank is waking up…".

## Environment Configuration

### Frontend (Vercel dashboard)
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_API_URL` — the Render backend URL

### Backend (Render dashboard)
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `GROQ_API_KEY`
- `GEMINI_API_KEY`
- `HF_TOKEN`
- `ALLOWED_ORIGINS` — the Vercel frontend URL for CORS
- Optional (feature says so plainly when missing): `FREESOUND_API_KEY`, `JAMENDO_CLIENT_ID`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`

## CORS

The backend only accepts requests from the Vercel frontend URL in production. `localhost:3000` is allowed in development.

## Audio File Size Limits

Upload size limit: 50 MB per file (enforced at the API level). Background audio jobs must clean up temp files immediately after processing.

## Checks Against the Live Site

Before any major submission:
- `backend/scripts/ops/e2e.py` — full walkthrough over real HTTP (creates a throwaway account, runs every room, deletes the account)
- `backend/scripts/ops/demo_runs.py` — the three demo stories (results recorded as run records)
- `backend/scripts/ops/rls_check.py` — two-user privacy check (user B cannot see user A's songs or taste)

## Deployment Checklist

- [ ] All environment variables set on Vercel and Render
- [ ] CORS configured correctly (`ALLOWED_ORIGINS` = Vercel URL)
- [ ] Row Level Security confirmed on all 13+ tables (run `scripts/ops/rls_check.py`)
- [ ] Health check endpoint on backend (`GET /health`) returns 200
- [ ] Frontend handles backend cold start gracefully ("Frank is waking up…")
- [ ] All three demo stories passing end to end
- [ ] No API keys in the codebase (`python3 scripts/check_architecture.py` exits 0)
- [ ] MP3 download works
- [ ] `THIRD_PARTY.md` is current with all models and datasets in use
