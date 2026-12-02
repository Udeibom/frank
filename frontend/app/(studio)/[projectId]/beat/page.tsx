"use client"

/**
 * Music (the Beat Room): where the music behind the song takes shape.
 *
 * The stage is the arrangement: the song's sections across, the parts down. Every cell can be changed in plain
 * words (busier, simpler, another idea, leave it out), every section can be made fuller or calmer, and every
 * change is a new version listed on the right with what changed. Frank's current question is on the stage;
 * the panel keeps the longer conversation. All sound plays through the shared AudioEngine.
 */

import { useEffect, useRef, useState, useCallback } from "react"
import { useParams, useRouter } from "next/navigation"
import { ConversationPanel, type ChatTurn } from "@/components/conversation/ConversationPanel"
import { FrankNote } from "@/components/conversation/FrankNote"
import { ChangeLine } from "@/components/conversation/ChangeLine"
import { Arrangement, sectionWords } from "@/components/studio/Arrangement"
import { BeatVersions, beatTrack } from "@/components/studio/BeatVersions"
import { RefinePanel } from "@/components/studio/RefinePanel"
import { VersionChoice } from "@/components/studio/VersionChoice"
import { PlayButton } from "@/components/audio/PlayButton"
import { renameVersion } from "@/lib/api/refine"
import {
  generateBeat,
  sendBeatMessage,
  listBeatVersions,
  setActiveBeatVersion,
  previewWithVocal,
  describeLead,
  applyBeatOperations,
  beatErrorDetail,
  beatJobFailureMessage,
  findBeatVersion,
  type BeatOperation,
  type BeatVersion,
  type BeatSection,
} from "@/lib/api/beat"
import { getFingerprint } from "@/lib/api/feel"
import { accompanyTune, followVoice } from "@/lib/api/organs"
import { pollJob } from "@/lib/api/jobs"
import { useProjectStore } from "@/store/project"
import { useSongStore } from "@/store/song"
import { formatTime, useAudio, usePlayback } from "@/store/audio"
import {
  addBeatEdit,
  beatEditWhere,
  beatOps,
  canRestoreStagedEdits,
  isBeatApplyRequest,
  validateBeatOperations,
  type BeatWhere,
  type StagedBeatEdit,
} from "@/lib/beatEdits"
import { previewSections, type PreviewSection } from "@/lib/songShape"
import type { MusicalFingerprint } from "@/types/project"
import type { ConversationMessage, ConversationAction, VersionCandidate } from "@/types/api"

/** What the room is doing right now, in words for the Frank note. */
type Work =
  | { kind: "idle" }
  | { kind: "working"; saying: string; where: BeatWhere | null }
  | { kind: "failed"; saying: string; retry: () => void; untouched?: boolean }

type JobOutcome = "done" | "job-failed" | "adopted-unstable" | "superseded"

export default function MusicPage() {
  const params = useParams()
  const router = useRouter()
  const projectId = params.projectId as string
  const { activeState, updateActiveState, revision } = useProjectStore()
  const record = useSongStore((s) => s.record)
  const loadSong = useSongStore((s) => s.load)
  const preview = previewSections(record)
  const structureContext = record?.facets?.structure
    ? { source: "song_record", structure: record.facets.structure }
    : undefined

  const greetedRef = useRef(false)
  const [fingerprint, setFingerprint] = useState<Partial<MusicalFingerprint> | null>(null)
  const [versions, setVersions] = useState<BeatVersion[]>([])
  const [activeVersion, setActiveVersion] = useState<BeatVersion | null>(null)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [isThinking, setIsThinking] = useState(false)
  const [work, setWork] = useState<Work>({ kind: "idle" })
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [stageText, setStageText] = useState("")
  const [stagedEdits, setStagedEdits] = useState<StagedBeatEdit[]>([])
  /** Set by handleSetActive/adoptVersion so the next revision-triggered
   * loadInitial doesn't run: the version was just set by user action, and
   * a re-fetch could race and overwrite the selection with the DB's
   * (stale) pointer. Cleared on the pass after. */
  const skipNextLoadRef = useRef(false)

  const historyRef = useRef<ConversationMessage[]>([])
  const jobTokenRef = useRef(0)
  const jobBusyRef = useRef(false)
  const stagedAgainstRef = useRef<string | null>(null)

  useEffect(() => {
    setStagedEdits([])
    stagedAgainstRef.current = null
    setWork((w) => (w.kind === "working" ? { ...w, where: null } : w))
  }, [activeVersion?.id, activeVersion?.params.sections?.length])

  // Refine loop: "something feels wrong" -> directions to hear (spec 08)
  const [refineKey, setRefineKey] = useState(0)
  const [refineConcern, setRefineConcern] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<VersionCandidate[] | null>(null)

  const engine = useAudio()
  const track = activeVersion?.render_url ? beatTrack(activeVersion) : null
  const playback = usePlayback(track?.id)

  const say = useCallback((content: string, actionBlock?: React.ReactNode) => {
    setTurns((t) => [...t, { id: crypto.randomUUID(), role: "assistant", content, actionBlock }])
    if (content) historyRef.current.push({ role: "assistant", content })
  }, [])

  function startRefine(concern: string | null) {
    setRefineConcern(concern)
    setRefineKey((k) => k + 1)
  }

  /** Show a version the server just made active (an edit, a chosen idea) without waiting for the shared state. */
  const adoptVersion = useCallback(
    async (versionId: string) => {
      const vs = await listBeatVersions(projectId)
      setVersions(vs)
      const v = findBeatVersion(vs, versionId)
      if (!v) throw new Error("I couldn't find the new version in your music yet. Want to try loading it again?")
      skipNextLoadRef.current = true
      setActiveVersion(v)
      updateActiveState({ active_beat_version_id: v.id })
      return v
    },
    [projectId, updateActiveState],
  )

  const loadInitial = useCallback(async () => {
    setLoadError(null)
    try {
      const [fp, vs] = await Promise.all([getFingerprint(projectId), listBeatVersions(projectId)])
      setFingerprint(fp?.fingerprint ?? null)
      setVersions(vs)
      const active = findBeatVersion(vs, activeState?.active_beat_version_id) ?? vs[0] ?? null
      setActiveVersion(active)
      setLoaded(true)

      if (greetedRef.current) return
      greetedRef.current = true
      const opening =
        vs.length > 0
          ? "Here's your music. Tell me what you'd like to change, or press any part in the grid."
          : fp?.fingerprint
            ? "Your feeling is ready. Want me to build the music from it? You can also tell me anything specific first."
            : "Let's make the music behind your song. How do you want it to move? Tell me the feeling and I'll build from there."
      setTurns([{ id: crypto.randomUUID(), role: "assistant", content: opening }])
    } catch (err) {
      setLoaded(false)
      setLoadError(beatErrorDetail(err, "I couldn't load your music just now. Want to try again?"))
    }
  }, [projectId, activeState?.active_beat_version_id])

  useEffect(() => {
    // A version was just set by user action (handleSetActive, adoptVersion):
    // the re-fetch that this revision bump would trigger would race the
    // user's own selection. Skip this pass; the next revision runs normally.
    if (skipNextLoadRef.current) {
      skipNextLoadRef.current = false
      return
    }
    void loadSong(projectId)
    void loadInitial()
  }, [projectId, revision, loadSong, loadInitial])

  function supersedeJob() {
    if (!jobBusyRef.current) return
    jobTokenRef.current += 1
    jobBusyRef.current = false
    setWork({ kind: "idle" })
    say("You picked another version, so I left the one being made in the list.")
  }

  /** Run a job that makes a new version, saying what is happening on the stage (in place) and in the panel. */
  async function runJob(
    startJob: () => Promise<{ job_id: string }>,
    saying: string,
    where: BeatWhere | null,
  ): Promise<JobOutcome> {
    const token = ++jobTokenRef.current
    jobBusyRef.current = true
    const retry = () => void runJob(startJob, saying, where)
    setWork({ kind: "working", saying, where })
    let phase: "job" | "adopt" | "list" | "play" = "job"
    let adoptedId: string | null = null
    try {
      const { job_id } = await startJob()
      if (token !== jobTokenRef.current) return "superseded"
      const done = await pollJob(job_id)
      if (token !== jobTokenRef.current) return "superseded"
      const madeId = (done.result as { beat_version_id?: unknown } | null)?.beat_version_id
      if (typeof madeId !== "string" || !madeId) throw new Error("The new version wasn't ready in the list. Want to try again?")

      phase = "adopt"
      const vs = await listBeatVersions(projectId)
      if (token !== jobTokenRef.current) return "superseded"
      const v = findBeatVersion(vs, madeId)
      if (!v) throw new Error("I couldn't find the new version in your music yet. Want to try loading it again?")
      setVersions(vs)
      skipNextLoadRef.current = true
      setActiveVersion(v)
      updateActiveState({ active_beat_version_id: v.id })
      adoptedId = v.id

      phase = "list"
      const fresh = await listBeatVersions(projectId)
      if (token !== jobTokenRef.current) return "superseded"
      setVersions(fresh)
      const confirmed = findBeatVersion(fresh, adoptedId)
      if (!confirmed) throw new Error("I couldn't confirm the new version in your music. Want to try loading it again?")

      phase = "play"
      if (confirmed.render_url) await engine.play(beatTrack(confirmed), { keepPosition: true })
      else engine.pause()
      if (token !== jobTokenRef.current) return "superseded"
      const changes = (done.result as { changes?: string[] } | null)?.changes ?? []
      setWork({ kind: "idle" })
      say(
        "",
        <ChangeLine
          material="music"
          actions={confirmed.render_url ? [{ label: "Hear it", onClick: () => void engine.play(beatTrack(confirmed), { keepPosition: true }), ariaLabel: `Hear ${confirmed.label}` }] : []}
        >
          {confirmed.label ?? "New version"}: {changes.length ? changes.join(" ") : "ready"}
        </ChangeLine>,
      )
      return "done"
    } catch (err) {
      if (token !== jobTokenRef.current) return "superseded"
      const detail = beatErrorDetail(err, "Frank hit a snag making that. Want to try again?")
      if (!adoptedId) {
        setWork({ kind: "failed", saying: detail, retry, untouched: true })
        say(detail)
        return "job-failed"
      }
      const message = beatJobFailureMessage(phase === "play" ? "play" : "list", detail)
      const recover = () => void (async () => {
        try {
          const vs = await listBeatVersions(projectId)
          setVersions(vs)
          const v = findBeatVersion(vs, adoptedId)
          if (!v) throw new Error("I couldn't find that version just now.")
          setActiveVersion(v)
          if (v.render_url) await engine.play(beatTrack(v), { keepPosition: true })
          else engine.pause()
          setWork({ kind: "idle" })
          say("That version is playing now.")
        } catch (e) {
          const again = beatErrorDetail(e, "I couldn't load that version just now.")
          setWork({ kind: "failed", saying: again, retry: recover, untouched: false })
          say(again)
        }
      })()
      setWork({ kind: "failed", saying: message, retry: recover, untouched: false })
      say(message)
      return "adopted-unstable"
    } finally {
      if (token === jobTokenRef.current) jobBusyRef.current = false
    }
  }

  function buildMusic() {
    void runJob(() => generateBeat(projectId, fingerprint ?? {}, structureContext), "Building your music from the feeling. This takes about a minute.", null)
  }

  function stageEdit(ops: BeatOperation[], where: BeatWhere, saying: string): boolean {
    if (!ops.length) return false
    const valid = validateBeatOperations(ops)
    if (!valid.ok) {
      say(valid.error)
      return false
    }
    stagedAgainstRef.current = activeVersion?.id ?? null
    setStagedEdits((edits) => addBeatEdit(edits, { id: crypto.randomUUID(), ops, where, words: saying }))
    return true
  }

  function stageRename(sectionIndex: number, label: string, saying: string) {
    stageEdit([{ op: "rename_section", section: sectionIndex, label }], { section: sectionIndex }, saying)
  }

  function clearStaged() {
    setStagedEdits([])
  }

  async function applyChanges(): Promise<JobOutcome> {
    const edits = [...stagedEdits]
    if (!edits.length || jobBusyRef.current) return "superseded"
    const stagedAgainst = stagedAgainstRef.current
    const versionAtStart = activeVersion?.id
    setStagedEdits([])
    const outcome = await runJob(
      () => applyBeatOperations(projectId, beatOps(edits)),
      `Applying ${edits.length} change${edits.length === 1 ? "" : "s"}. This takes a minute or two.`,
      edits[0].where,
    )
    if (outcome === "job-failed" && canRestoreStagedEdits(versionAtStart, stagedAgainst)) setStagedEdits(edits)
    return outcome
  }

  async function dispatchAction(action: ConversationAction, message = ""): Promise<boolean> {
    const p = action.params as Record<string, unknown>
    switch (action.type) {
      case "restart_from_approved":
        setStagedEdits([])
        await runJob(
          () => generateBeat(projectId, fingerprint ?? {}, (p.structure_context as Record<string, unknown>) ?? structureContext),
          "Starting from the feeling you kept and growing the rest from it. This takes about a minute.",
          null,
        )
        return false
      case "generate_full_beat":
        await runJob(
          () => generateBeat(projectId, fingerprint ?? {}, (p.structure_context as Record<string, unknown>) ?? structureContext),
          "Building your music. This takes about a minute.",
          null,
        )
        return false
      case "beat_operations": {
        const ops = (p.operations as BeatOperation[]) ?? []
        if (!ops.length) return false
        return stageEdit(ops, beatEditWhere(ops[0]), message || "Change waiting to apply")
      }
      case "restore_version":
        await handleSetActive(String(p.version_id))
        return false
      case "refine":
        startRefine(typeof p.concern === "string" ? p.concern : null)
        return false
      case "compare_versions":
        setCandidates((p.candidates as VersionCandidate[]) ?? [])
        return false
      case "set_section_label": {
        const index = Number(p.section_index)
        const label = String(p.label)
        if (Number.isInteger(index)) stageRename(index, label, message || `Rename that section to “${label}”`)
        return false
      }
      default:
        return false
    }
  }

  async function handleSend(message: string) {
    setTurns((t) => [...t, { id: crypto.randomUUID(), role: "user", content: message }])
    historyRef.current.push({ role: "user", content: message })
    setIsThinking(true)
    if (isBeatApplyRequest(message) && stagedEdits.length > 0) {
      await applyChanges()
      setIsThinking(false)
      return
    }
    try {
      const beatState = {
        sections: activeVersion?.params.sections ?? [],
        versions: versions.map((v) => ({ id: v.id, label: v.label ?? "Beat" })),
        structure: record?.facets?.structure ?? null,
      }
      const res = await sendBeatMessage(projectId, message, beatState, historyRef.current.slice(0, -1))
      void loadSong(projectId)
      setTurns((t) => [...t, { id: crypto.randomUUID(), role: "assistant", content: res.message }])
      historyRef.current.push({ role: "assistant", content: res.message })
      setIsThinking(false)
      let stagedCount = 0
      for (const action of res.actions) {
        if (await dispatchAction(action, res.message)) stagedCount += 1
      }
      if (res.staged === true && stagedCount > 0) stagedAgainstRef.current = activeVersion?.id ?? null
    } catch (err) {
      setIsThinking(false)
      say(beatErrorDetail(err, "I couldn't answer just then. Try saying it again?"))
    }
  }

  async function handleSetActive(versionId: string) {
    supersedeJob()
    try {
      await setActiveBeatVersion(projectId, versionId)
      skipNextLoadRef.current = true
      updateActiveState({ active_beat_version_id: versionId })
      const vs = await listBeatVersions(projectId)
      setVersions(vs)
      const v = findBeatVersion(vs, versionId)
      if (!v) throw new Error("I couldn't find that version after bringing it back.")
      setActiveVersion(v)
      if (v.render_url) await engine.play(beatTrack(v), { keepPosition: true })
      else engine.pause()
      say("", <ChangeLine material="music">{v.label} is back in the song. {v.render_url ? "Everything after it is kept." : "Its sound file is missing, so there's nothing to play yet."}</ChangeLine>)
    } catch (err) {
      say(beatErrorDetail(err, "I couldn't put that version back. Nothing changed."))
    }
  }

  // "Hear it with my voice": a throwaway preview of the music with the recorded voice over it
  const [previewing, setPreviewing] = useState(false)
  async function handlePreviewWithVocal() {
    setPreviewing(true)
    try {
      const { job_id } = await previewWithVocal(projectId)
      const result = await pollJob(job_id)
      const url = (result.result as { render_url?: string })?.render_url
      if (url) {
        void engine.play({ id: `preview:${url}`, url, label: "The music with your voice", material: "voice", onSong: true })
      }
    } catch {
      say("Couldn't play that back. Make sure you've recorded your voice in the Voice room.")
    } finally {
      setPreviewing(false)
    }
  }

  function playFrom(sectionPosition: number) {
    if (!track) return
    const total = sections.reduce((a, s) => a + s.bars, 0) || 1
    const before = sections.slice(0, sectionPosition).reduce((a, s) => a + s.bars, 0)
    void engine.play(track, { atFraction: before / total })
  }

  const sections: BeatSection[] = activeVersion?.params.sections ?? []
  const hasArrangement = sections.length > 0
  const hasRender = Boolean(activeVersion?.render_url)
  const hasBeat = hasArrangement
  const hasVoice = Boolean(record?.vocal)
  const busy = work.kind === "working"
  const lead = describeLead(activeVersion?.params.lead_info)
  const approvedStart = (fingerprint?.approved_start ?? (activeVersion?.params.fingerprint as Partial<MusicalFingerprint> | undefined)?.approved_start)

  // ─── What Frank is saying on the stage ───
  let note: React.ReactNode
  let aside: React.ReactNode
  let answers: { label: string; onClick: () => void; primary?: boolean; disabled?: boolean }[] = []
  if (loadError) {
    note = loadError
    aside = "Your song is safe. Try loading the room again."
    answers = [{ label: "Try again", onClick: () => void loadInitial() }]
  } else if (!loaded) {
    note = "Getting your music ready."
  } else if (work.kind === "working") {
    note = work.saying
    aside = "You can keep working in other rooms while it's made."
  } else if (work.kind === "failed") {
    note = work.saying
    aside = work.untouched && hasBeat ? "The music you had is untouched." : undefined
    answers = [{ label: "Try again", onClick: work.retry }]
  } else if (hasArrangement && !hasRender) {
    note = "The arrangement is saved, but its sound file is missing. I can build the sound again from the feeling you kept."
    answers = [{ label: "Build the sound again", primary: true, onClick: buildMusic }]
  } else if (hasBeat && stagedEdits.length > 0) {
    note = `${stagedEdits.length} change${stagedEdits.length === 1 ? "" : "s"} waiting. Nothing has been made yet — tell Frank when to apply.`
    aside = stagedEdits.map((edit) => edit.words).join(" · ")
    answers = [
      { label: "Apply Changes", primary: true, onClick: () => void applyChanges() },
      { label: "Clear changes", onClick: clearStaged },
    ]
  } else if (hasBeat) {
    const follows = Boolean((activeVersion?.params.fingerprint as { follows_voice?: boolean } | undefined)?.follows_voice)
    const startedFrom = approvedStart?.kind === "hum"
      ? "This music starts with your tune, and everything after it grows out of it."
      : approvedStart?.kind === "direction"
        ? "This music starts from the feeling you kept, and everything after it grows out of it."
        : null
    note = startedFrom ?? (follows
      ? "This music is built around your singing: your speed, chords that fit your notes, and your verses and choruses. Play it, then change anything."
      : "Play it, then change anything. Press a part in a section to make it busier, simpler or leave it out.")
    aside = startedFrom ? [lead, "Play it, then change anything."].filter(Boolean).join(" ") : lead ?? undefined
    answers = [
      {
        label: "Different take",
        onClick: () => void runJob(() => applyBeatOperations(projectId, [{ op: "another_song" }]), "Building a whole new take from the same feeling. This takes about a minute.", null),
      },
      ...(hasVoice && !follows
        ? [{
            label: "Build the music around my singing",
            primary: true,
            onClick: () => void runJob(() => followVoice(projectId), "Listening to how you sang it, then building the music around you. This takes a minute or two.", null),
          }]
        : []),
      { label: "Something feels off", onClick: () => startRefine(null) },
      ...(hasVoice ? [{ label: previewing ? "Getting your voice…" : "Hear it with my voice", onClick: handlePreviewWithVocal, disabled: previewing }] : []),
      ...(activeVersion?.params.lead_info?.used
        ? [{
            label: "Write a part around my tune",
            onClick: () => void runJob(() => accompanyTune(projectId), "Writing a part to go with your tune. This takes a minute or two.", null),
          }]
        : []),
    ]
  } else if (fingerprint) {
    note = approvedStart
      ? "Your feeling is kept. I'll start there and grow the rest of the music from it."
      : "Your feeling is kept. Ready for Frank to build the music from it?"
    answers = [{ label: "Build the music", onClick: buildMusic, primary: true }]
  } else {
    note = "First, the feeling. Tell me how the song should move, or find it by listening in the Feeling room."
    answers = [{ label: "Go to Feeling", onClick: () => router.push(`/${projectId}/feel`) }]
  }

  const showAsk = loaded && !loadError && !hasBeat && !fingerprint && work.kind !== "working"

  return (
    <div className="flex h-full">
      <div className="stitch-room room-music flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-4 py-6 sm:px-6 md:px-10 md:py-8 [--sweep:var(--music)]">
        <div className="flex flex-col gap-4 border-b border-line/60 pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-music shadow-[0_0_12px_rgb(var(--music)/0.6)]" />
              <h1 className="stitch-title text-ink">Music</h1>
              <span className="stitch-chip">Arrangement Room</span>
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-on-surface-variant">Shape the sound, energy, and musical parts behind your song.</p>
          </div>
        </div>

        <div className="mx-auto w-full max-w-[1020px]">
          <FrankNote aside={aside} answers={answers} material="music" problem={Boolean(loadError) || work.kind === "failed"} busy={busy} appearance="room" roleLabel="Producer Note">
            {note}
          </FrankNote>
        </div>

        {showAsk && (
          <form
            className="stitch-panel flex flex-col gap-4 p-4 sm:p-5"
            onSubmit={(e) => {
              e.preventDefault()
              const text = stageText.trim()
              if (!text || isThinking) return
              setStageText("")
              void handleSend(text)
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label htmlFor="music-ask" className="text-base font-medium text-on-surface">
                How should it move?
              </label>
              <span className="stitch-kicker text-ink-3">In your own words</span>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <textarea
                id="music-ask"
                value={stageText}
                onChange={(e) => setStageText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    e.currentTarget.form?.requestSubmit()
                  }
                }}
                rows={2}
                placeholder="Slow and warm, soft piano and gentle drums…"
                className="min-h-[56px] w-full max-w-xl flex-1 resize-none rounded-lg border border-line/60 bg-surface-lowest px-4 py-3 font-written text-[17px] leading-[25px] text-on-surface placeholder:font-sans placeholder:text-base placeholder:text-ink-3"
              />
              <button
                type="submit"
                disabled={!stageText.trim() || isThinking}
                className="stitch-primary min-h-12 w-full px-5 text-base disabled:bg-surface-high disabled:text-ink-3 disabled:shadow-none sm:w-auto sm:shrink-0"
              >
                {isThinking ? "Listening…" : "Tell Frank"}
              </button>
            </div>
          </form>
        )}

        {refineKey > 0 && (
          <RefinePanel
            projectId={projectId}
            room="beat"
            concern={refineConcern}
            startKey={refineKey}
            onSay={(t) => say(t)}
            onCommitted={async (result) => {
              const id = result?.beat_version_id
              if (typeof id !== "string" || !id) throw new Error("I couldn't find the new version. Want to try again?")
              await adoptVersion(id)
              const vs = await listBeatVersions(projectId)
              setVersions(vs)
              const confirmed = findBeatVersion(vs, id)
              if (!confirmed) throw new Error("I couldn't confirm the new version in the list.")
              if (confirmed.render_url) await engine.play(beatTrack(confirmed), { keepPosition: true })
              else engine.pause()
            }}
            onClose={() => setRefineKey(0)}
          />
        )}

        {candidates && (
          <VersionChoice
            candidates={candidates}
            onPick={async (id) => {
              setCandidates(null)
              await handleSetActive(id)
            }}
            onClose={() => setCandidates(null)}
          />
        )}

        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="arrangement-heading" className="stitch-panel min-w-0 p-4 sm:p-5">
            <div className="mb-5 flex flex-wrap items-center gap-4 border-b border-line/50 pb-4">
              {track && <PlayButton track={track} size="stage" />}
              <div className="min-w-0 flex-1">
                <h2 id="arrangement-heading" className="stitch-kicker text-frank-text">
                  The arrangement
                </h2>
                <p className="mt-1 truncate font-written text-xl text-on-surface">
                  {activeVersion?.label ?? "No music yet"}
                  {playback.isCurrent && playback.duration > 0 && (
                    <span className="ml-2 text-sm tabular-nums text-ink-2">
                      {formatTime(playback.position)} / {formatTime(playback.duration)}
                    </span>
                  )}
                </p>
              </div>
              <span className="stitch-chip">{hasBeat ? sections.length : preview.length} sections</span>
            </div>

            <div className="overflow-x-auto">
              {hasBeat ? (
                <Arrangement
                  sections={sections}
                  progress={playback.isCurrent && playback.duration > 0 ? playback.progress : null}
                  busy={busy}
                  working={work.kind === "working" ? work.where : null}
                  onPlayFrom={playFrom}
                  stagedEdits={stagedEdits}
                  onStageEdit={stageEdit}
                  onStageRename={stageRename}
                />
              ) : (
                <GhostArrangement making={work.kind === "working"} sections={preview} />
              )}
            </div>
            {hasBeat && (
              <p className="mt-3 text-sm text-ink-2">
                Choose the changes you want, then apply them. Press a section name to play from there.
                {sections.length > 0 && ` ${sections.length} sections, from ${sectionWords(sections, 0)} to ${sectionWords(sections, sections.length - 1)}.`}
              </p>
            )}
          </section>

          {hasBeat && stagedEdits.length > 0 && (
            <section aria-labelledby="waiting-changes-heading" className="stitch-panel w-full max-w-[1020px] p-4 sm:p-5">
              <div className="flex items-center justify-between gap-4 border-b border-line/50 pb-4">
                <h2 id="waiting-changes-heading" className="stitch-kicker text-frank-text">Waiting to apply</h2>
                <span className="stitch-chip">{stagedEdits.length} change{stagedEdits.length === 1 ? "" : "s"}</span>
              </div>
              <ul className="mt-3 space-y-1 text-sm text-on-surface">
                {stagedEdits.map((edit) => <li key={edit.id}>{edit.words}</li>)}
              </ul>
              <div className="mt-4 flex flex-wrap gap-3">
                <button type="button" onClick={() => void applyChanges()} disabled={busy} className="stitch-primary min-h-11 px-5 text-sm disabled:bg-surface-high disabled:text-ink-3 disabled:shadow-none">Apply Changes</button>
                <button type="button" onClick={clearStaged} disabled={busy} className="stitch-secondary min-h-11 px-5 text-sm disabled:text-ink-3">Clear changes</button>
              </div>
            </section>
          )}

          {versions.length > 0 && (
            <div className="stitch-panel w-full max-w-2xl p-4 sm:p-5">
              <BeatVersions
                versions={versions}
                activeVersionId={activeVersion?.id ?? null}
                onSetActive={handleSetActive}
                switchDisabled={busy}
                onRename={async (id, label) => {
                  try {
                    await renameVersion(projectId, "beat", id, label)
                    setVersions((vs) => vs.map((v) => (v.id === id ? { ...v, label } : v)))
                    setActiveVersion((v) => (v?.id === id ? { ...v, label } : v))
                  } catch (err) {
                    say(beatErrorDetail(err, "I couldn't rename that version."))
                  }
                }}
              />
            </div>
          )}
        </div>
      </div>

      <ConversationPanel
        projectId={projectId}
        room="beat"
        material="music"
        emptyText="Getting your music ready…"
        turns={turns}
        onSend={handleSend}
        isThinking={isThinking}
        busy={busy}
        placeholder="Tell Frank what to change…"
      />
    </div>
  )
}

/** The shape the music will take, before there is any: named sections, empty rows, a sweep while it's made. */
function GhostArrangement({ making, sections }: { making: boolean; sections: PreviewSection[] }) {
  return (
    <div aria-hidden="true" className="grid min-w-[640px] gap-x-1 gap-y-1.5" style={{ gridTemplateColumns: `112px repeat(${Math.max(1, sections.length)}, minmax(80px, 1fr))` }}>
      <div />
      {sections.map((s, i) => (
        <span key={`g${i}`} className="px-2 py-1.5 text-sm text-ink-3">
          {s.name}
        </span>
      ))}
      {["Drums", "Bass", "Keys"].map((part) => (
        <GhostRow key={part} part={part} making={making} count={Math.max(1, sections.length)} />
      ))}
    </div>
  )
}

function GhostRow({ part, making, count }: { part: string; making: boolean; count: number }) {
  return (
    <>
      <span className="flex items-center text-sm text-ink-3">{part}</span>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={making ? "sweep h-9 rounded-[2px]" : "h-9 rounded-[2px] border border-dashed border-ink-3/50"} />
      ))}
    </>
  )
}
