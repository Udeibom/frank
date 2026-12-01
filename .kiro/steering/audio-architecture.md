---
inclusion: fileMatch
fileMatchPattern: ["backend/app/services/**/*.py", "backend/app/routers/**/*.py", "frontend/lib/audio/**/*.ts", "frontend/store/audio.ts", "frontend/components/audio/**/*.tsx", "spaces/**/*.py"]
---
# Frank — Audio Architecture

## Core Mental Model

The frontend is a playback and recording surface. The backend is the studio. All signal processing, pitch manipulation, mixing, effects, and rendering happen on the backend. The frontend streams audio in and out.

## Frontend Audio Responsibilities

- **Recording**: Capture microphone input via MediaRecorder API, encode to WebM/Opus or WAV, upload to backend
- **Playback**: Stream audio files from Supabase Storage via the AudioEngine in `store/audio.ts`. No other component creates an Audio element.
- **Real-time monitoring**: During recording, route microphone input through Web Audio API for level metering only (no processing)
- **Waveform display**: Fetch peaks from `GET /song/peaks` and render via WaveSurfer.js
- **Session playback**: `lib/audio/sessionPlayer.ts` plays aligned takes (beat + vocal) in Web Audio for sample-accurate timing, pauses the main AudioEngine while it runs
- **Camera gesture**: `ConductPanel` in BlendOrgans runs MediaPipe HandLandmarker in-browser to map hand height to part level. The camera picture never reaches the server.

## Headphone Detection and Handling

- Best-effort detection from device labels on `enumerateDevices`; can only confirm, never deny
- If headphones are not confirmed, show a non-blocking tip. Never block recording.
- If a recording is flagged as no-headphones, bleed removal (`POST /voice/takes/{id}/remove-bleed`) is offered after the take, using BS-RoFormer via the frank-ears Space or FFmpeg as fallback

## Backend Audio Pipeline

### File Formats

- **Input (vocals)**: WebM/Opus from browser, or WAV from upload — converted to WAV for processing by `services/audio/convert.py`
- **Working format**: 44.1 kHz 16-bit WAV in memory for all internal processing
- **Stored/playable renders (beats, section files, textures, mix previews)**: MP3 at 192 kbps (default). A full beat is ~25 MB as WAV but ~4 MB as MP3. WAV stays in memory only during processing.
- **Mix preview**: 64 kbps MP3 for fast iteration
- **Full-quality export**: 24-bit WAV intermediate → 320 kbps MP3 via FFmpeg with loudnorm

### Pitch Processing (librosa pyin + Rubber Band)

1. Run librosa `pyin` on every vocal take after upload to get a pitch contour (fundamental frequency over time, with voiced/confidence flags). Runs at 16 kHz for speed.
2. Store the contour as JSON alongside the take: `[{time, note (MIDI float), confidence}, ...]`.
3. For correction, the `tune()` function in `services/audio/pitch.py` compares each voiced note against the song's own scale (from the confirmed melody or the key). Three modes:
   - "Light" / "moderate" — a single global shift (confidence-weighted average error); natural, no splice artifacts
   - "Full" / "lock it in" — `_snap_to_grid`: per-segment snapping to the song's notes with 10 ms crossfade splices
4. The original take is ALWAYS preserved as WAV. Correction produces a new derived take stored as MP3.

### Harmony (Rubber Band)

A harmony part is generated from the user's own vocal by pitch-shifting it by an interval that fits the song's mode (minor third above in minor, major third above in major, fourth below in both). `services/audio/harmony.py` now tracks the song's chord at each bar and snaps the harmony note to a chord tone, so it never clashes. Stored as its own layer the Blend room can turn on/off. The original is not touched.

### Beat / Instrumental Generation (Frank's procedural engine)

Frank builds instrumentals with its own procedural engine. The flow:

- The musical fingerprint (key, mode, tempo, energy, density) drives explicit musical choices via `services/generation/theory.py`
- When a confirmed hum exists (`lead.py`), it becomes the chorus melody note-for-note, and chords are chosen bar-by-bar to fit it
- A **composer** layer (`composer.py`) builds note events: chord/keys, bass, melody, pads/atmosphere, drums (with real groove files from `grooves.json`)
- A **renderer** layer (`renderer.py`) plays those events through FluidSynth + MuseScore General SoundFont, or through sfizz + VSCO-2 CE for melodic instruments
- **Storage**: one mixed MP3 file per section plus one assembled full render. The layer list lives in `beat_versions.params`, not as separate stem files. This keeps uploads bounded (~8 files, not ~30 stems).
- **Controllable**: plain-language operations (`services/generation/ops.py`) translate "fuller verse", "bass quieter in the bridge" into typed parameter changes and re-render only the affected section

### Effects Chain (pedalboard + Dragonfly Reverb)

Effects are applied non-destructively to produce new derived files.

Vocal effects (by plain-language id):
- `space` → Reverb (Dragonfly Reverb plugin, `plugins.py`, or pedalboard FreeVerb)
- `warm` → LowShelfFilter 200 Hz +2.5 dB + Compressor −18 dB 2:1
- `smooth` → Compressor −16 dB 3:1
- `clarity` → HighShelfFilter 4 kHz +2 dB
- `closer` → Compressor −20 dB 2.5:1

Beat effects (by plain-language id):
- `clean_low` → HighpassFilter 90 Hz
- `warm` → LowShelfFilter 180 Hz +1.5 dB
- `sit_back` → HighShelfFilter 3.5 kHz −2 dB

### Mixing

- Layers (vocal, beat sections, harmony, atmosphere) are loaded and combined in numpy/pedalboard, **not** via FFmpeg overlay. FFmpeg is used only for the final MP3 encoding step.
- Per-section beat gain is applied by time-windowing the assembled beat using the section bars and BPM known from the beat version's params (boundaries are known by construction; no detection).
- Memory: each layer is added into an accumulator then released before the next is loaded (never hold vocal + beat + harmony simultaneously).
- Preview: 64 kbps MP3. Full render: 24-bit WAV → 320 kbps MP3 with loudnorm.

### Mastering Chain

`services/audio/mastering.py`:
1. Decode the mix (soundfile or FFmpeg fallback)
2. pedalboard chain: LowShelfFilter 120 Hz +1 dB, HighShelfFilter 8 kHz +1.5 dB, single-band Compressor (−16 dB, 2:1, attack 10 ms, release 120 ms), Gain +2 dB, BrickwallLimiter (ceiling −1 dB, release 100 ms)
3. Write to 24-bit WAV, then FFmpeg loudnorm `I=-14:TP=-1.0:LRA=11` → 320 kbps MP3
4. Silent audio skips loudnorm (FFmpeg's encoder aborts on silence; the bypass was found by a property test)

### Version Control for Audio

Every audio operation that produces a new file:
1. Stores the new file in Supabase Storage (private bucket; signed URL returned to the client)
2. Creates a version record in the database

The `song_facet_versions` table stores every change with a `parent_id` and an `operation` description, so the song can always be traced back to any point.

## Musical Fingerprint

The Feel Lab produces a musical fingerprint — a JSON object stored with the project. When a hum is confirmed, `lead.py` takes over as the melody authority and the fingerprint's key feeds chord choices, not the other way around.

```json
{
  "tempo_bpm": 90,
  "tempo_feel": "steady | building | floating | driving",
  "key": "C minor",
  "mode": "minor | major | modal",
  "energy_level": 0.6,
  "density": 0.4,
  "brightness": 0.3,
  "warmth": 0.7,
  "genre_proximity": ["soul", "r&b", "lo-fi"],
  "instrumentation_hints": ["piano", "soft drums", "bass"]
}
```

## Async Processing

Beat generation and renders take time. These are async jobs:

1. Frontend submits a job, gets a `job_id` back immediately
2. Frontend subscribes to Supabase Realtime (`postgres_changes` on `async_jobs`) for instant updates; falls back to polling `GET /jobs/{job_id}/status` with 2 s / 5 s backoff
3. When complete, the response includes signed audio URLs via the ASGI signed-URL middleware
4. Jobs stuck at startup (from a Render restart) are swept by the lifespan handler; jobs unchanged for 10+ minutes are marked failed on the next poll

Never make the user stare at a spinner with nothing to do.
