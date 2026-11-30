# How Frank Was Built With Kiro

This is an honest account of how we used Kiro to build Frank. Every claim is backed by something
you can verify: a file path, a test run, or a measurement. Where a tool fell short, we say so.
Where something was written but never actually used, we say that too.

---

## What exists right now

| Kiro feature | What Frank has | Where to look |
|---|---|---|
| **Specs** | 26 specs with requirements, design and tasks. 15 written before code was built. 11 written after the code (retrofitted and labelled as such). | `.kiro/specs/` |
| **Steering** | 10 files. 2 load on every request. 2 load only when a matching file is open (`fileMatch`). The rest load always. `scripts/check_steering.py` fails CI when steering names something that isn't installed. | `.kiro/steering/` |
| **Skills** | 2: `frank-team` (the founder's decisions, role definitions, demo stories) and `producer-craft` (what working producers say about making songs). | `.kiro/skills/` |
| **Hooks** | 9. 1 blocks writes (PreToolUse). 3 fire on file save. 1 fires after a spec task. 3 fire on agent stop. | `.kiro/hooks/` |
| **Custom agents** | 8: Spec Keeper, PBT Author, Listening Lab, Frank Code Reviewer, Frank Integration Tester, Plain Language Auditor, Database Steward, Producer. | `.kiro/agents/` |
| **MCP servers** | 4: Supabase, Context7, Playwright, and Frank's own Listener (`frank-listener`, tools: `measure_file`, `find_issues_file`, `compare_files`). | `.kiro/settings/mcp.json.example`, `tools/listener_mcp/` |
| **Power** | `frank-sound-engineering` packages the Listener MCP with its skills so another repo can hear too. | `powers/frank-sound-engineering/` |
| **CI** | GitHub Actions on every push: four checker scripts, 639 backend tests, a mutation check, frontend type-check, frontend fast-check tests, Next.js build. | `.github/workflows/ci.yml` |

**Tests right now:** 639 collected in the backend, 485 of them Hypothesis properties across 24 files.
44 fast-check tests in the frontend across 6 files.

---

## MCP servers

### Why each one

- **Supabase** — we managed the database with hand-built `curl` calls and a personal access token before this. The MCP gave us database advisors and table inspection instead.
- **Context7** — we guessed library APIs before this and paid for it in bugs. `BrickwallLimiter(threshold_db=-1.0)` was wrong; the right parameter is `ceiling_db`. The pylibrb `RubberBandStretcher` API had to be inferred from docstrings. With Context7, we query the library before writing code.
- **Playwright** — we found cross-room bugs by hand, including the Voice→Mix state bug. The browser MCP let us drive the studio from Kiro and check what the UI shows against what the database says.
- **frank-listener** — Frank's own Listener as a local MCP server. Three tools: `measure_file` (loudness, peak, brightness, chroma, timing offset against the beat), `find_issues_file` (reports likely problems in plain language), `compare_files` (before and after a change). Used by the Listening Lab and Frank Code Reviewer agents. Lives in `tools/listener_mcp/` with its own venv because the `mcp` package needs newer libraries than the backend pins.

### Setup was not smooth

Context7 and Playwright both failed with `Connection closed` on first attempt. The root cause: Kiro spawns MCP servers with a stripped PATH that resolved system Node 18 instead of the project's nvm Node 24. Node 18 crashes both servers immediately with `ReferenceError: File is not defined`. Fix: install the packages globally under nvm Node 24 and point `command` at the absolute node binary. Playwright also needed its Chromium browser installed.

The Supabase MCP is the only one still using `npx` (it tolerates Node 18). `execute_sql` returns a crypto error in some sessions because of this. The others use absolute paths from `mcp.json.example`.

### What the Supabase MCP caught on first use

`list_tables` surfaced a critical advisory: all 12 tables had Row Level Security disabled, meaning the public anon key (which ships in every browser) could read every row. We fixed this. After migration `002_enable_rls.sql`, the anon key reads nothing from any table. The backend uses the service role, which bypasses RLS, so it was unaffected.

Before/after verified live: the anon key fetched projects, lyrics and takes before the migration. After: it fetches 0 rows.

### What the Listener MCP found

After the arrangement statistics from the Lakh dataset went in, the Listener measured the reference song and found the intro had become a copy of verse 1 (same chroma, same density). The fix: an intro is always sparser than the verse it leads into. A property test guards it.

---

## Specs

### How we got here

Frank's specs started as single Markdown files, one per feature. We built the product against them, then converted each to Kiro's native format (requirements with EARS criteria, design, tasks with requirement citations). The originals are in `.kiro/specs/_original-single-file-specs/` as an honest record.

The conversion caught two places where the specs had drifted from what was actually built:
- The originals described **MusicGen**. The real engine uses FluidSynth and a SoundFont (no free hosted MusicGen exists).
- The originals described **Basic Pitch**. The real code uses librosa `pyin` (Basic Pitch needs TensorFlow, too heavy for the free tier).

Starting with the auth spec, we ran requirements → design → tasks before writing any code.

### The specs today

**Foundation specs (retrofitted, record of what was built first):**
`foundation`, `idea-room`, `feel-lab`, `beat-room`, `voice-room`, `mix-room`, `export-room`, `auth`, `private-audio`, `job-reliability`, `voice-to-export-flow`

**New specs (requirements and design written before the code):**
| Spec | What it covers | Status |
|---|---|---|
| `song-record` | One living song record every room reads; versions; decisions log; intent statement | BUILDING |
| `start-from-any-input` | Lyrics, hum, tapped rhythm, voice memo, description — all fill the same record | BUILDING |
| `listener` | The team's ears: per-section and per-part measurements in plain language | BUILDING |
| `song-engine` | Arrangement depth, seeded variation, real stems, melody that follows chords | BUILDING |
| `sound-quality` | Better SoundFonts vs neural audio; spike, then decision | BUILDING |
| `sing-it` | Guide melody, beat alignment, per-note tuning to the song's key, bleed removal, comping | **BUILT** |
| `team-conversation` | Shared brief, role routing, provider choices, plain-language enforcement | BUILDING |
| `refine-loop` | Diagnose with evidence, offer 2–3 directions, preview each, commit, experiments | **BUILT** |
| `taste-memory` | Per-specialist taste profile; view, edit, forget | **BUILT** |
| `creative-director` | Protects the person's identity; turns "sounds like" into feelings | **BUILT** |
| `finish-and-intent` | Per-part mixing, intent check, one surprise version, export | **BUILT** |
| `kiro-craft` | The Kiro tooling itself (this spec owns what this file describes) | BUILDING |
| `ship-it` | Deployment, demo stories, licence, write-up | BUILDING |
| `frankenstein` | External models and data sources stitched into Frank's body | BUILDING |
| `core-path` | The main path working for a real person: no crashes, correct speed, honest status | BUILDING |

### What writing specs before code actually changed

The auth spec changed the scope: the original plan was "add login pages." Planning against the code revealed only the projects router checked ownership, so any signed-in user could open another person's song by ID. The spec turned that into a requirement (5.x), and the ownership check is now mounted once at router level, so a future route can't forget it.

The voice-to-export-flow spec found that uploading a new take after a comp silently left the comp winning in the Mix Room (`upload_take` set `active_vocal_id` but never cleared `active_comp_id`). Writing the requirement made the bug visible. Fixed.

### What the Spec Keeper found

The first Spec Keeper run against the kiro-craft spec (in a later session) found four ticked tasks with no evidence: a route that was never built the way the task described, a merge rule that only existed in the spec text, a "tests can fail" claim for files not in the mutation check, and a claim about the pitch comparison script that was wrong (it used synthetic notes, not the founder's hums). All four unticked.

---

## Custom agents

### The eight agents

**Producer** orchestrates the others. Before committing a change to the engine, rooms, prompts or specs, the Producer runs Spec Keeper (is every ticked task backed by evidence?), then PBT Author (is every new pure function covered by a property test that can fail?), then Listening Lab (does it measure better?), then Frank Code Reviewer. It stops at the first objection.

**Spec Keeper** verifies every ticked task has evidence in code and tests, fixes drift between tasks and the roadmap, and never ticks something it hasn't checked. Run: after a build session, before a commit, or when tasks and code disagree.

**PBT Author** turns acceptance criteria into Hypothesis (Python) or fast-check (TypeScript) properties, and must prove each test can fail by breaking the code first. It was run on the comp, mastering, signing and jobs modules. It found two real bugs: a zero-length segment from a take 2 samples longer than the others (silent in a unit test; visible as a property), and a mastering crash on silent audio (FFmpeg's MP3 encoder aborts when loudnorm gets silence; fixed with a silence guard).

**Listening Lab** prepares blind A/B listening files for the founder, who judges sound by ear. Files go outside the repo; audio is never committed. It measures with `frank-listener` and reports any likely problem before the founder listens.

**Frank Code Reviewer** reviews code for product alignment, audio architecture rules (frontend never processes audio, all keys server-side, every version kept), and TypeScript/Python type correctness. It has access to `frank-listener` so it can check renders rather than just read code.

**Frank Integration Tester** tests the seams between rooms: drives a browser with Playwright, reads `project_active_state` from the database, and checks that what the UI shows matches what the pointer says. It cleans up after itself (deletes test accounts and storage objects).

**Plain Language Auditor** runs `scripts/check_plain_language.py` over the frontend and then audits the LLM prompts, which the script can't reach. First real run found: `PitchDisplay` conveyed tuning state by colour alone (fixed: distinct bar shapes, text legend, screen-reader summary); the Beat prompt told the model to say "pads" (studio slang; fixed); several prompts banned only some jargon (fixed). **Currently has two live findings** in `frontend/app/page.tsx:447`: the taste-profile display says "Tempo & Groove" and mentions BPM in the description text. Exit code is 1.

**Database Steward** writes additive, repeatable migrations with a rollback note, checks the data first, applies with retries, and proves the result.

### What running agents found (before/after pairs)

| Agent | What it found | What changed |
|---|---|---|
| Frank Code Reviewer (early) | Memory grew with hum length; a confirm could write a version and then fail; an unused function broke the append-only rule | 60 s cap, one analysis at a time, validate-before-write, function removed |
| Frank Integration Tester | Two parallel first writes left a facet with two roots (7 of 8 live runs); confirming twice added duplicate versions | Migration adds a one-root index; writes retry; confirm is idempotent |
| Plain Language Auditor | 23 jargon findings; rejection messages blamed the user when mic or connection was the cause | Reworded; screen now says when the connection dropped and that the hum is safe |
| Spec Keeper | Four ticked tasks with no evidence | Unticked |
| PBT Author | Zero-length comp segment; mastering crash on silence | Fixed in both; regression tests added |

---

## Hooks

### The nine hooks and what each does

| Hook | Trigger | What it does | Findings |
|---|---|---|---|
| **Block secrets and frontend audio imports** | PreToolUse (`fs_write`, `str_replace`, `fs_append`) | Runs `guard_write.py`: blocks any write that puts a Groq/Supabase/HuggingFace key literal in a non-env file, or imports an audio-processing library into the frontend. Exit 2 = blocked. | Blocked two real writes in our sessions: a Groq-format key into a Python file, and `@ffmpeg/ffmpeg` into the frontend. Neither file was created. |
| **Architecture check after each agent run** | Stop (all) | Runs `scripts/check_architecture.py`: AST check for heavy audio calls inline in routes, regex for key literals, frontend audio imports. | Currently: 0 errors, 8 warnings (all by-design: throwaway previews that must not create versions, voice-memo uploads before the voice-memo table was added). |
| **Specs match the code when an agent run ends** | Stop (all) | Runs `scripts/check_specs.py`: ticked tasks must name files that exist; parent/child task states must agree; roadmap status must match tasks. | Currently: 0 errors, 0 warnings. |
| **Steering matches the code** | Stop (all) | Runs `scripts/check_steering.py`: steering must not name libraries not installed or env vars nothing reads. | Currently: 0 errors, 0 warnings. |
| **Property tests after a spec task** | PostTaskExec | Runs all Hypothesis property tests (`-k properties`) when a spec task is marked done. | Fires in Kiro's native spec flow. Not independently verified that it fires on the right trigger; CI runs the same tests unconditionally. |
| **No music jargon in screens when a screen file is saved** | PostFileSave (`.tsx` in app or components) | Runs `scripts/check_plain_language.py` on save. | Live findings: 2 (see above). |
| **Plain-language review of prompt changes** | PostFileSave (prompts, team files, brief, propose) | An agent reads the changed prompt and reports jargon or phrasing that would reach the user. | Found reference-song differences reaching the prompt unfiltered on one run; fixed. |
| **Listen to the reference song after an engine change** | PostFileSave (generation `*.py`) | Renders a fixed song in the background, runs the Listener, compares with a stored baseline. Reports in `backend/.reference_report.txt`. | Found the intro copying verse 1 after arrangement changes (intro started with the same layers as verse). Fixed. |
| **Song record tests when its code is saved** | PostFileSave (song record files) | Runs `tests/test_properties_song.py` (~12 s) on save. | Runs; confirms song-record invariants on every save. |

### What we retired

Three early hooks (spec progress check, component scaffolder, stale import cleanup) were deleted. They were all prompt-based (handed a paragraph of rules to the model and asked it to judge the file) and produced no findings we could point to. The spec progress check was replaced by `check_specs.py` running deterministically. The audio safety check was replaced by `check_architecture.py`, which found two inline-FFmpeg routes the original prompt hook had missed.

---

## Tests

### Backend: 639 tests, 485 of them properties

The properties cover the invariants the product depends on. Each was verified able to fail before it was counted (the PBT Author's rule; `scripts/mutate_check.py` applies a code break and expects the test to fail). **Mutation coverage is partial**: `mutate_check.py` covers five test files (`refine`, `sing-it`, `finish`, `taste`, `creative-director`). The other 19 property files have no mutation entry yet, so their properties have been checked manually but not by the script.

Selected real bugs found by properties during the build:

| Bug | Found by | Fixed |
|---|---|---|
| `normalize()` crashed on `tempo_bpm: Infinity` | `test_properties_fingerprint` (focused float-only property) | `OverflowError` caught |
| Comp produced zero-length segments for a take 2 samples longer | `test_properties_comp` | Tail window folded into previous segment |
| Mastering crashed on silent audio (`loudnorm` + `libmp3lame` abort) | `test_properties_mastering` | Silence guard: skip loudnorm for silent audio |
| Beat section gain was a silent no-op | `test_properties_audio` | Time-window the beat by known section bars |
| Vocal comp: "Lock it in" was a global average shift (cancels out) | `test_properties_sing` | Real per-note snapping with crossfades |
| A take recorded after a comp was ignored by the Mix Room | `test_properties_audio` (vocal resolution) | Upload a take → clear `active_comp_id` |
| Intro copied verse 1 after arrangement change | `test_properties_engine` | Intro always sparser than the verse |

### Frontend: 44 fast-check tests across 6 files

`beatEdits.test.ts` (13), `songShape.test.ts` (10), `feelRoom.test.ts` (7), `beatLifecycle.test.ts` (6), `organs.test.ts` (5), `nextStep.test.ts` (3).

The first frontend property (`sectionAt` in `songShape.test.ts`) found that a time exactly on a section boundary rounded into the wrong section. Fixed the same hour.

### CI

`.github/workflows/ci.yml` runs on every push to main and on pull requests. Four jobs:
1. **Checks** (no audio dependencies): `check_specs.py`, `check_architecture.py`, `check_plain_language.py`, `check_steering.py`.
2. **Backend** (ubuntu-24.04, pinned after `ubuntu-latest` moved and broke audio package names): installs FluidSynth, FFmpeg, librubberband; fetches the SoundFont; runs all 639 tests; runs `mutate_check.py`.
3. **Frontend**: type-check, `npm test` (vitest fast-check), `next build`.

The CI `ENVIRONMENT=test` setting disables the Supabase connection in tests that would otherwise need it, without mocking anything.

---

## Steering

Ten files. Two (`audio-architecture.md`, `design-and-ui.md`) use `fileMatch` so they only load when a matching file is open, reducing noise. All ten pass `check_steering.py` (0 errors).

The steering checker confirms each file names only libraries that are installed (checked against `requirements.txt` and `package.json`) and environment variables that something actually reads. This runs in CI and on every agent-stop hook.

---

## Skills and Power

**`frank-team`** contains the governing document for the production team: founder decisions (10 of them, each numbered and cited in the roadmap coverage matrix), role definitions (Songwriter, Producer, Creative Director, Arranger, Beat-maker, Vocal Producer, Recording Engineer, Mix Engineer, Mastering Engineer, Listener), and the three demo stories the product must pass end to end.

**`producer-craft`** contains what working producers and songwriters actually say, with sources. Rick Rubin on serving the artist, Dan Wilson and Teddy Geiger on the "sounds like" trap, Jack Antonoff on specificity. Each lesson is paired with what Frank does (or should do) with it. It was consulted when designing the Creative Director spec (which refused to let Frank research or imitate named artists) and the refine loop (which must offer real choices, not generic options).

**`frank-sound-engineering`** Power packages the Listener MCP with its skills so the tooling is portable. It has `POWER.md`, `mcp.json`, `plugin.json`, and three skills: `check-a-render`, `compare-before-after`, `explain-a-finding`. Missing: no steering files in the Power yet (kiro-craft task 8 is open).

---

## What was built, by feature area

### The original six rooms (Specs 01–08, voice-to-export-flow, private-audio, job-reliability)

Built before native Kiro specs, retrofitted to the format. The integration spec (`voice-to-export-flow`) was added after cross-room bugs were found. The auth spec was the first built spec-first.

**What the retrofitting found:** two spec-to-code mismatches (MusicGen → procedural engine, Basic Pitch → librosa pyin), and three things the spec said but the code didn't do (comp UI was missing from the Voice Room, "Lock it in" was a global average shift, "Make it radio ready" used single-band compression not multiband).

### Sing-it (spec 06) — BUILT

A guide melody the person sings along to. Beat alignment (places verses and choruses where they were sung). Per-note tuning to the song's key rather than to the chromatic grid. Beat bleed removal from recordings. Live verification: 9 of 9 on production, confirmed by running `backend/scripts/ops/e2e.py` on the deployed site.

The spec found a timing problem: `align_beat` tightened notes by an uncapped amount. A property test proved the fix (`tightening never moves more than a quarter beat and never in the gentlest mode`).

### Refine loop (spec 08) — BUILT

Diagnose a problem with evidence from the Listener, offer 2–3 concrete directions (not generic options), preview each, commit one. When nobody knows what's wrong: an experiment that changes exactly one thing. "Give me the second version back" resolves to a real version.

Properties guard: directions proposed are distinct and always 2 or 3; an experiment changes exactly one thing and the model cannot widen it; a preview writes no version and no active pointer.

### Taste memory (spec 09) — BUILT

Each specialist remembers what the person has liked, with notes and a repeated-evidence rule (a preference is only stored once it appears twice). The person can view, edit and forget. Signals store in `taste_signals`, profiles in `taste_profiles`.

### Creative Director (spec 10) — BUILT

Protects the person's own identity. When someone says "make it sound like Billie Eilish," the Creative Director turns that into a feeling in the person's own words and asks. It does not research or imitate named artists. The "sounds like" trap is documented in `producer-craft.md` with two working songwriters as sources.

The first live run failed: the model described the artist's sound and moved the song toward it. A code rule now replaces that reply with one plain question.

### Finish and intent (spec 11) — BUILT

Per-part mixing (the singer's voice is the lead; Frank's parts sit under it). An intent check: after the first full mix, Frank asks whether the song matches what the person described. One optional surprise version. Export.

Properties: parts add up to the beat (the per-part render doesn't clip the total); surprise never overwrites the settled direction.

### Frankenstein (spec 14) — BUILDING

Two Hugging Face Spaces:
- `spaces/frank-ears`: CLAP embeddings, Discogs-EffNet style labels, MTG-Jamendo mood labels, Meta Audiobox aesthetics, All-In-One structure detection, chords, voice/music separation (BS-RoFormer), pitch (PESTO), emotion detection, DeepFilterNet noise removal, Matchering for reference mastering. ZeroGPU; CPU endpoints still serve on days with no GPU time.
- `spaces/frank-hands`: AMT accompaniment notes (JSON out), DDSP timbre, Kokoro text-to-speech for guide notes, Stable Audio Open atmosphere, DiffSinger guide voice.

What's missing: Stable Audio is gated until its licence is accepted on the HF account. Freesound, Jamendo and Datamuse need free keys. Kiro CLI login for the nightly regression hasn't happened. Diff-MST was dropped: no public trained model.

### Team conversation (spec 07) — BUILDING

Shared brief in every call, role routing (Songwriter, Producer, Creative Director, etc.), multiple LLM providers (`openai/gpt-oss-120b` on Groq is the current default), bounded specialist disagreement. `services/team/roles.py` holds one runtime card per role. Plain-language enforcement runs in every team prompt.

A contract test (`test_llm_client_contract.py`) binds the calls to the installed library's signature. This test was added after the live model found the pinned Groq client took `max_tokens` while the new API expected `max_completion_tokens`; every call was silently failing.

---

## What is not done

- **Mutation coverage is partial.** `mutate_check.py` covers 5 of 24 property test files. The others have been checked manually but not by the script.
- **Jargon findings are open.** The plain-language scanner exits 1 today: "Tempo & Groove" and a BPM mention in the taste-profile display on the landing page.
- **Kiro CLI and Kiro Crew.** `docs/kiro/crew.md` and `scripts/listening_regression.sh` are written. Nothing has run: Kiro CLI login hasn't happened, and Kiro Crew is not installed. The nightly regression is designed but not running.
- **Power steering files.** `powers/frank-sound-engineering` has the structure but no steering files inside the Power.
- **Vocal comp is not visible in the Voice Room.** The comp runs and sets `active_comp_id`, but the Voice Room lists only `vocal_takes`, never `vocal_comps`. The person can't see or choose the comp.
- **Export quality.** A normal session creates 64 kbps preview mixes. Download re-encodes the active mix to 320 kbps, but if that mix was a preview, the detail was already lost. The export spec says "run a full render if none exists" but the code doesn't do that.
- **Private audio on Render.** Audio buckets are private and signed. The signed-URL middleware and service-role reads work. But Render's free tier spins down after 15 minutes; on wake-up the first request to a cold server takes 30–60 s. The app shows "Frank is waking up…" but the experience is rough.
