---
inclusion: fileMatch
fileMatchPattern: ["frontend/app/**/*.tsx", "frontend/components/**/*.tsx", "frontend/app/globals.css", "frontend/tailwind.config.ts"]
---
# Frank — Design and UI

## Authority

This file governs the whole interface. It replaces the earlier "dark theme, amber accent, studio metaphor" brief. The reasoning and evidence behind it are in `docs/design-audit/AUDIT.md`; read that before changing any rule here.

## Who the user is

Frank's users own **words, a voice and a feeling**, and no equipment. The interface is built around *their* material. A persistent **Song Strip** shows the song as it exists right now. **Rooms** are different working views of that one song. **Frank** is a margin of plain notes and visible, reversible changes, not a chatbot.

## Room layout

```
┌─────────────────────────────────────────────────────────────────┐
│ Song Strip (always visible, always current)                     │
├───────┬─────────────────────────────────────────────────────────┤
│ Rail  │                    Stage                     │  Frank   │
│ 76px  │      (different in each room)                │  panel   │
│       │                                              │  340px   │
└───────┴──────────────────────────────────────────────┴──────────┘
```

| Room | Route | Stage purpose |
|---|---|---|
| **Words** | `idea` | Tiptap lyrics editor with rhythm, rhyme and stress marks |
| **Feeling** | `feel` | Listening bench: direction cards that stay in time with each other |
| **Music** | `beat` | Arrangement view: sections, their layers, a waveform |
| **Voice** | `voice` | Vocal session: takes, alignment waveform, PitchDisplay, guide |
| **Blend** | `mix` | ListenPanel (the Listener's report), AtmospherePanel, ConductPanel |
| **Finish** | `export` | Final listen, intent check, surprise, download |
| **Yours** | `yours` | Identity brief: your words and images, what to keep and avoid |

Rooms are pages, never modals. All are always reachable; nothing is locked. Do not force the rooms into one layout. They share the shell (strip, rail, Frank panel) and nothing else.

## Song Strip

The strip is horizontal, always visible, never collapses. It has four **material lanes** (words, feeling, music, voice) and a transport. Each lane shows the settled content of that material: the song's title line (words), the kept direction name (feeling), the section map (music), and the active vocal's waveform (voice).

The playing indicator and the one primary action button are the only amber elements in the strip. Everything else uses the lane's material colour or ink.

## Frank panel

- A margin, not a chat. Frank's lines are plain text with no bubbles. The user's lines use the written face with a thin rule in the room's material colour.
- **"What Frank knows"** is pinned at the top in `ink-3` — one sentence from the shared song brief.
- 340 px; collapses to a 56 px tab; at 1100 px and below it overlays the stage instead of squeezing it.
- A ChangeLine appears under each message that changed the song: what changed, Hear it, Undo.
- A FrankNote appears on the stage (not in the panel) for any question that needs a yes/no or a choice.

## Colour system (Analog Warmth design)

Frank's CSS lives in `frontend/app/globals.css`. Colours are RGB channels for Tailwind opacity modifiers. `color-scheme: dark` is set unconditionally; there is no light mode.

| Token | Hex | Purpose |
|---|---|---|
| `--ground` | `#121316` | Background substrate |
| `--surface` | `#181A1F` | Work surfaces, cards |
| `--raised` | `#20232A` | Elevated modules |
| `--ink` | `#E2E8F0` | Primary text |
| `--ink-2` | `#94A3B8` | Secondary / metadata |
| `--ink-3` | `#64748B` | Tertiary / placeholders |
| `--line` | `#2D3038` | Borders |
| `--words` | `#FB7185` | Warm Coral — Words room material |
| `--feel` | `#818CF8` | Luminous Violet — Feeling room material |
| `--music` | `#22D3EE` | Electric Teal — Music room material |
| `--voice` | `#FACC15` | Resonant Honey — Voice room material |
| `--frank` | `#F59E0B` | Filament amber — the playhead and the one primary action |
| `--ok` | `#34D399` | Success |
| `--caution` | `#FBBF24` | Warning |
| `--problem` | `#F87171` | Error |

`frank` is rare on purpose. At most: whatever is sounding (strip transport + its card) plus one solid amber action. A FrankNote's side rule is the colour of the room's material (`ink-3` in Blend and Finish), never amber, and the `problem` colour only when something went wrong. If a screen has two amber *actions*, one is wrong.

## Responsiveness

The studio is responsive on phones as of the Nov 28 redesign. All rooms work at mobile widths: the Rail collapses, the Strip stacks, the Frank panel opens as a drawer. **1024 px is the reference test width** for desktop layout correctness; it is no longer the minimum.

## Audio controls

Every piece of audio has a consistent PlayButton (from `components/audio/PlayButton.tsx`). The AudioEngine in `store/audio.ts` is the only place sound plays from. All buttons talk to it.

Waveforms are drawn by WaveSurfer.js from peaks returned by `GET /song/peaks`. They are never rendered without data.

## Frank notes and answers

FrankNotes (`components/conversation/FrankNote.tsx`) appear on the stage. Rules:
- Busy state: a glowing amber bar sweeps across the top.
- Problem state: left rule turns to `--problem`. Always say what is safe in the text.
- Answers are buttons on the note, never in the panel.
- Never say "see the panel" or "look right".

## Accessibility

- All interactive elements must be keyboard accessible
- All audio controls must have ARIA labels
- Colour is not the only indicator of state: shapes, text labels and ARIA roles carry the information too (confirmed by PitchDisplay revision Nov 10: added bar shapes + text legend)
- Reduced motion: all sweep/pulse animations are suppressed under `prefers-reduced-motion`
- Focus management is correct in the recording flow
