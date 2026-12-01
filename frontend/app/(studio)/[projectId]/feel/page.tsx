"use client"

/**
 * Feeling (the Feel Lab): where the song finds its feeling.
 *
 * The stage is a listening bench: every direction Frank has played is a card you can hear, switch between in
 * time, keep or set aside. Hum and tap are controls on the stage. Frank's current question is a note on the
 * stage with its answers as buttons; the conversation panel keeps the longer talk.
 * The musical fingerprint is still built quietly as the conversation goes; it is never shown.
 */

import { useEffect, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { Drum, Music } from "lucide-react"
import { ConversationPanel, type ChatTurn } from "@/components/conversation/ConversationPanel"
import { ChangeLine } from "@/components/conversation/ChangeLine"
import { FrankNote } from "@/components/conversation/FrankNote"
import { DirectionCard, directionTrack } from "@/components/studio/DirectionCard"
import { rankedDirections } from "@/lib/api/organs"
import { HumIntake } from "@/components/studio/HumIntake"
import { RhythmIntake } from "@/components/studio/RhythmIntake"
import {
  sendFeelMessage, generateTexture, saveFingerprint, getFingerprint, getTextureWaveform,
  feelConversationSummary, feelErrorDetail, feelJobFailureMessage, feelQuestionPending,
  feelWaveformFailureMessage, mergeFeelFingerprint, type TextureJobResult,
} from "@/lib/api/feel"
import { getRoomHistory } from "@/lib/api/conversation"
import { pollJob } from "@/lib/api/jobs"
import { useProjectStore } from "@/store/project"
import { useSongStore } from "@/store/song"
import { useDirections, type Direction } from "@/store/directions"
import { useAudio } from "@/store/audio"
import { plainSound } from "@/lib/feelWords"
import type { MusicalFingerprint } from "@/types/project"
import type { ConversationMessage } from "@/types/api"

const GREETING =
  "Let's find the feeling of your song. Don't worry about music words, just tell me how it should feel. Where does it take you?"

export default function FeelingPage() {
  const params = useParams()
  const router = useRouter()
  const projectId = params.projectId as string
  const { updateActiveState, refresh } = useProjectStore()
  const record = useSongStore((s) => s.record)
  const loadSong = useSongStore((s) => s.load)

  const directions = useDirections((s) => s.directions)
  const directionsLoaded = useDirections((s) => s.loaded)
  const { startMaking, finishMaking, failMaking, setAside, setWaveform, remove } = useDirections.getState()
  const playing = useAudio((s) => s.playing)
  const currentTrackId = useAudio((s) => s.track?.id)
  const play = useAudio((s) => s.play)

  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [isThinking, setIsThinking] = useState(false)
  // The direction Frank thinks the person has landed on (he said "approve_direction").
  const [suggestedId, setSuggestedId] = useState<string | null>(null)
  // The direction just kept in this visit, before the shared song record has caught up.
  const [keptHere, setKeptHere] = useState<string | null>(null)
  const [storedKeptId, setStoredKeptId] = useState<string | null>(null)
  const [lastWords, setLastWords] = useState<string | null>(null)
  const [stageText, setStageText] = useState("")

  // The evolving fingerprint and conversation history (read at send time)
  const fingerprintRef = useRef<Partial<MusicalFingerprint>>({})
  const fingerprintIdRef = useRef<string | null>(null)
  const historyRef = useRef<ConversationMessage[]>([])
  const summaryRef = useRef<string>("")
  const lastTextureIdRef = useRef<string | null>(null)
  const pendingQuestionRef = useRef<string | null>(null)

  const [closestId, setClosestId] = useState<string | null>(null)
  const readyCount = directions.filter((x) => x.status === "ready").length
  useEffect(() => {
    if (readyCount < 2) return
    rankedDirections(projectId)
      .then((r) => setClosestId(r.words.length ? r.ranked[0]?.texture_id ?? null : null))
      .catch(() => setClosestId(null))
  }, [projectId, readyCount])
  const keptId = keptHere ?? storedKeptId ?? ((record?.fingerprint as { reference_texture_id?: string } | null)?.reference_texture_id ?? null)
  const making = directions.some((d) => d.status === "making")
  const ready = directions.filter((d) => d.status === "ready")

  useEffect(() => {
    void useDirections.getState().load(projectId)
    Promise.all([
      getFingerprint(projectId).catch(() => null),
      getRoomHistory(projectId, "feel").catch(() => []),
    ]).then(([existing, stored]) => {
      let opening: ChatTurn | null = null
      if (existing?.fingerprint) {
        fingerprintRef.current = existing.fingerprint
        fingerprintIdRef.current = existing.id
        summaryRef.current = existing.conversation_summary ?? ""
        if (existing.fingerprint.reference_texture_id) {
          lastTextureIdRef.current = existing.fingerprint.reference_texture_id
          setStoredKeptId(existing.fingerprint.reference_texture_id)
        }
        if (!stored.length) {
          const recap = existing.conversation_summary
            ? ` Last time we landed on something like: "${existing.conversation_summary}".`
            : ""
          opening = {
            id: crypto.randomUUID(),
            role: "assistant",
            content: `Welcome back.${recap} Want to keep going from here, or try something different?`,
          }
        }
      }
      if (stored.length) {
        const restored: ChatTurn[] = stored.map((t) => ({ id: crypto.randomUUID(), role: t.role, content: t.content }))
        setTurns(restored)
        historyRef.current = restored.map(({ role, content }) => ({ role, content }))
        return
      }
      setTurns([opening ?? { id: crypto.randomUUID(), role: "assistant", content: GREETING }])
    })
  }, [projectId])

  function say(content: string, actionBlock?: React.ReactNode) {
    setTurns((t) => [...t, { id: crypto.randomUUID(), role: "assistant", content, actionBlock }])
    // Frank's next reply must know what Frank just said (for example that the tune was confirmed).
    if (content) historyRef.current.push({ role: "assistant", content })
  }

  function mergeFingerprint(update: Partial<MusicalFingerprint>) {
    fingerprintRef.current = mergeFeelFingerprint(fingerprintRef.current, update)
  }

  async function runTextureGeneration(newVariation: boolean = false) {
    const tempId = startMaking()
    const note = plainSound(fingerprintRef.current) || undefined
    try {
      if (!fingerprintIdRef.current) {
        const saved = await saveFingerprint(
          projectId, fingerprintRef.current as MusicalFingerprint, summaryRef.current,
        )
        fingerprintIdRef.current = saved.id
      }
      const { job_id } = await generateTexture(
        projectId, fingerprintRef.current, fingerprintIdRef.current, newVariation,
      )
      const result = await pollJob(job_id)
      if (result.status === "failed") throw new Error(feelJobFailureMessage(result.error))
      const payload = result.result as TextureJobResult | null
      if (!payload?.audio_url || !payload.texture_id) throw new Error(feelJobFailureMessage())
      if (payload.fingerprint_id) fingerprintIdRef.current = payload.fingerprint_id
      const id = payload.texture_id
      lastTextureIdRef.current = id
      finishMaking(tempId, { id, url: payload.audio_url, waveform: payload.waveform ?? null, note, seed: payload.seed })
      if (!payload.waveform) {
        getTextureWaveform(projectId, id)
          .then((points) => setWaveform(id, points))
          .catch((err) => {
            setWaveform(id, [])
            say(feelWaveformFailureMessage(feelErrorDetail(err, "")))
          })
      }
      const made = useDirections.getState().directions.find((d) => d.id === id)
      if (made) {
        void play(directionTrack(made), { keepPosition: true })
        say(
          "",
          <ChangeLine material="feel" actions={[{ label: "Hear it", onClick: () => void play(directionTrack(made), { keepPosition: true }), ariaLabel: `Hear Direction ${made.number}` }]}>
            Direction {made.number} is ready
          </ChangeLine>,
        )
      }
    } catch (err) {
      failMaking(tempId)
      say(feelErrorDetail(err, feelJobFailureMessage()))
    }
  }

  async function handleSend(message: string) {
    setTurns((t) => [...t, { id: crypto.randomUUID(), role: "user", content: message }])
    historyRef.current.push({ role: "user", content: message })
    setLastWords(message)
    setIsThinking(true)

    try {
      const res = await sendFeelMessage(
        projectId, message, fingerprintRef.current, historyRef.current.slice(0, -1),
        lastTextureIdRef.current ?? undefined,
      )
      mergeFingerprint(res.fingerprint_update)
      if (res.fingerprint_id) fingerprintIdRef.current = res.fingerprint_id
      pendingQuestionRef.current = null

      setTurns((t) => [...t, { id: crypto.randomUUID(), role: "assistant", content: res.message }])
      historyRef.current.push({ role: "assistant", content: res.message })

      const wantsTexture = res.actions.some((a) => a.type === "generate_texture")
      const approved = res.actions.some((a) => a.type === "approve_direction")
      const approvedId = res.approved_texture_id ?? lastTextureIdRef.current
      summaryRef.current = feelConversationSummary(
        summaryRef.current, res.fingerprint_update, approved && approvedId ? `Direction ${approvedId}` : null,
      )
      if (approved && approvedId) {
        setSuggestedId(approvedId)
        setKeptHere(approvedId)
        setStoredKeptId(approvedId)
        lastTextureIdRef.current = approvedId
        void refresh(projectId)
      }

      if (wantsTexture) {
        setIsThinking(false)
        await runTextureGeneration(Boolean(res.new_variation))
        return
      }
    } catch (err) {
      setTurns((t) => [
        ...t,
        { id: crypto.randomUUID(), role: "assistant", content: feelErrorDetail(err, "I lost the connection for a moment. Could you send that again?") },
      ])
    } finally {
      setIsThinking(false)
    }
  }

  function sayAsFrank(content: string) {
    say(content)
  }

  async function handleTuneConfirmed(info: {
    hints: Partial<MusicalFingerprint>
    description: string
    versionId: string
    unsureAbout: string[]
    question?: string | null
  }) {
    refresh(projectId).catch(() => {})
    mergeFingerprint(info.hints)
    fingerprintRef.current = {
      ...fingerprintRef.current,
      approved_start: { kind: "hum", source_id: info.versionId },
    }
    summaryRef.current = feelConversationSummary(summaryRef.current, info.hints)
    try {
      const saved = await getFingerprint(projectId)
      if (saved) {
        fingerprintIdRef.current = saved.id
        summaryRef.current = saved.conversation_summary ?? summaryRef.current
        if (saved.fingerprint.approved_start) {
          fingerprintRef.current = { ...fingerprintRef.current, approved_start: saved.fingerprint.approved_start }
        }
      }
    } catch {}
    const question = feelQuestionPending(info.question) ? info.question?.trim() ?? null : null
    if (question) {
      pendingQuestionRef.current = question
      sayAsFrank("Lovely, I'll build around your tune.")
      return
    }
    sayAsFrank("Lovely, I'll build around your tune. Let me play you a first sound.")
    void runTextureGeneration()
  }

  async function handleTuneRejected(versionId: string) {
    const start = fingerprintRef.current.approved_start
    if (start?.kind !== "hum" || start.source_id !== versionId) return
    const next = { ...fingerprintRef.current }
    delete next.approved_start
    fingerprintRef.current = next
    pendingQuestionRef.current = null
    try {
      const saved = await saveFingerprint(projectId, next as MusicalFingerprint, summaryRef.current)
      fingerprintIdRef.current = saved.id
    } catch {}
  }

  async function handleRhythmConfirmed(hints: Partial<MusicalFingerprint>) {
    const clean = Object.fromEntries(Object.entries(hints).filter(([, v]) => v !== undefined)) as Partial<MusicalFingerprint>
    const settled = fingerprintRef.current.tempo_bpm
    const tapped = clean.tempo_bpm
    if (settled !== null && settled !== undefined && tapped !== null && tapped !== undefined &&
        Math.abs(Number(settled) - Number(tapped)) > 0.4) {
      const question = "Your rhythm moves at a different pace from the sound we settled on. Which should lead the song: what you tapped, what we have so far, or both?"
      pendingQuestionRef.current = question
      sayAsFrank(question)
      return
    }
    mergeFingerprint(clean)
    summaryRef.current = feelConversationSummary(summaryRef.current, clean)
    try {
      const saved = await saveFingerprint(projectId, fingerprintRef.current as MusicalFingerprint, summaryRef.current)
      fingerprintIdRef.current = saved.id
    } catch (err) {
      const detail = feelErrorDetail(err, "")
      if (detail) say(detail)
    }
    sayAsFrank("Lovely, I'll build the drums around your rhythm. Let me play you a first sound.")
    void runTextureGeneration()
  }

  async function keepDirection(d: Direction) {
    const approved_start = d.seed
      ? { kind: "direction" as const, source_id: d.id, direction: d.seed }
      : { kind: "direction" as const, source_id: d.id }
    const update: Partial<MusicalFingerprint> = {
      reference_texture_id: d.id,
      texture_palette: d.seed?.palette ?? fingerprintRef.current.texture_palette,
      approved_start,
    }
    fingerprintRef.current = { ...fingerprintRef.current, ...update }
    summaryRef.current = feelConversationSummary(summaryRef.current, update, `Direction ${d.number}`)
    try {
      const saved = await saveFingerprint(
        projectId, fingerprintRef.current as MusicalFingerprint, summaryRef.current, true,
      )
      fingerprintIdRef.current = saved.id
      lastTextureIdRef.current = d.id
      pendingQuestionRef.current = null
      updateActiveState({ active_fingerprint_id: saved.id })
      setKeptHere(d.id)
      setStoredKeptId(d.id)
      setSuggestedId(null)
      void loadSong(projectId)
      void refresh(projectId)
      say(
        "Locked in. Whenever you're ready, we can take this feeling into the Music room.",
        <ChangeLine material="feel">Feeling kept: Direction {d.number}</ChangeLine>,
      )
    } catch (err) {
      say(feelErrorDetail(err, "I couldn't save that direction just now. Want to try keeping it again?"))
    }
  }

  function notThis(d: Direction) {
    setAside(d.id)
    void handleSend("That one isn't quite it.")
  }

  function retry(d: Direction) {
    remove(d.id)
    void handleSend("Try something quite different.")
  }

  // ─── What Frank is saying on the stage ───
  const router2music = () => router.push(`/${projectId}/beat`)
  let note: React.ReactNode
  let aside: React.ReactNode = undefined
  let answers: { label: string; onClick: () => void; disabled?: boolean }[] = []
  if (!directionsLoaded) {
    note = "Getting your directions ready."
  } else if (making) {
    note = "Finding a sound for you."
    aside = "It usually takes about 20 seconds. You can keep talking to Frank while it's made."
  } else if (keptId && ready.some((d) => d.id === keptId)) {
    const kept = ready.find((d) => d.id === keptId)!
    note = `Direction ${kept.number} is the feeling of your song. Want to hear the music Frank builds from it?`
    answers = [
      { label: "Build the music", onClick: router2music },
      { label: "Keep exploring", onClick: () => void handleSend("I'd like to explore a little more.") },
    ]
  } else if (ready.length > 0) {
    note = "Play each direction and tell me which feels closest. Anything you hear that is off, say so."
    aside = lastWords ? <>You said: “{lastWords}”</> : undefined
    answers = [
      { label: "Make it simpler", onClick: () => void handleSend("Can it be simpler, with less going on?") },
      { label: "Try something different", onClick: () => void handleSend("Try something quite different.") },
    ]
  } else {
    note = "Tell me how your song should feel, in your own words. Or show me by humming a tune or tapping a rhythm."
  }

  const ordered = [...directions].reverse() // newest first; nothing is ever dropped
  // Never show the first-run question until we know there are no directions yet (no flash of an empty room).
  const showAsk = directionsLoaded && ready.length === 0 && !making

  return (
    <div className="flex h-full">
      <div className="stitch-room room-feel flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-4 py-6 sm:px-6 md:px-10 md:py-8">
        <div className="flex flex-col gap-4 border-b border-line/60 pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-feel shadow-[0_0_12px_rgb(var(--feel)/0.6)]" />
              <h1 className="stitch-title text-ink">Feeling</h1>
              <span className="stitch-chip">Room 02</span>
            </div>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-on-surface-variant">Find how the song should feel. Listen to the moods Frank imagined for your words, or hum a tune directly.</p>
          </div>
        </div>

        <div className="mx-auto w-full max-w-[1020px]">
          <FrankNote aside={aside} answers={answers} material="feel" appearance="room" roleLabel="Producer Note">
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
              <label htmlFor="feeling-ask" className="text-base font-medium text-on-surface">
                How should it feel?
              </label>
              <span className="stitch-kicker text-ink-3">Your words, in your own way</span>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <textarea
                id="feeling-ask"
                value={stageText}
                onChange={(e) => setStageText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    e.currentTarget.form?.requestSubmit()
                  }
                }}
                rows={3}
                autoFocus
                placeholder="Walking home alone after a party, slow and warm, a little lonely…"
                className="min-h-[96px] w-full max-w-xl flex-1 resize-none rounded-xl border border-line/60 bg-surface-lowest px-4 py-4 font-written text-[17px] leading-[25px] text-on-surface placeholder:font-sans placeholder:text-base placeholder:text-ink-3 focus:outline-none focus:ring-1 focus:ring-feel/40 transition-shadow sm:px-5"
              />
              <button
                type="submit"
                disabled={!stageText.trim() || isThinking}
                className="stitch-primary min-h-12 w-full px-5 text-base disabled:bg-surface-high disabled:text-ink-3 disabled:shadow-none sm:w-auto sm:shrink-0 sm:whitespace-nowrap"
              >
                {isThinking ? "Listening…" : "Play me a first sound"}
              </button>
            </div>
          </form>
        )}

        <section aria-labelledby="bench-heading">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="bench-heading" className="stitch-kicker text-frank-text">The Listening Bench</h2>
              <p className="mt-1 text-sm text-ink-2">Play each sound and tell Frank which feels closest.</p>
            </div>
            <span className="stitch-chip">{ordered.length} directions</span>
          </div>
          {ordered.length === 0 ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fill,minmax(260px,1fr))]">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  aria-hidden="true"
                  className="stitch-panel relative flex min-h-[236px] flex-col justify-between overflow-hidden p-5"
                >
                  <div className="sweep absolute inset-0" style={{ "--sweep": "var(--feel)" } as React.CSSProperties} />
                  <span className="font-written italic text-xl text-ink-3 relative z-10">Direction {i + 1}</span>
                  <span className="text-sm text-ink-3 relative z-10">{directionsLoaded ? "Frank will play it here" : "Looking for your directions…"}</span>
                </div>
              ))}
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fill,minmax(260px,1fr))]">
              {ordered.map((d) => (
                <li key={d.id}>
                  <DirectionCard
                    direction={d}
                    kept={d.id === keptId}
                    primary={
                      d.status === "ready" &&
                      d.id !== keptId &&
                      (playing && currentTrackId === d.id ? true : !playing && d.id === suggestedId)
                    }
                    onKeep={keepDirection}
                    onNotThis={notThis}
                    onRetry={retry}
                    closest={d.id === closestId}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="show-frank-heading" className="flex flex-col gap-3 pb-4">
          <div>
            <h2 id="show-frank-heading" className="stitch-kicker text-frank-text">Show Frank instead of telling him</h2>
            <p className="mt-1 text-sm text-ink-2">Give Frank a melody or groove directly. No need to be a singer or drummer.</p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="stitch-bay flex flex-col gap-3 p-4 sm:p-5">
              <span className="flex items-center gap-2 text-base text-on-surface"><Music className="h-4 w-4 text-feel" aria-hidden="true" /> Hum your tune</span>
              <HumIntake projectId={projectId} onConfirmed={handleTuneConfirmed} onRejected={handleTuneRejected} onSay={sayAsFrank} appearance="stage" />
            </div>
            <div className="stitch-bay flex flex-col gap-3 p-4 sm:p-5">
              <span className="flex items-center gap-2 text-base text-on-surface"><Drum className="h-4 w-4 text-frank" aria-hidden="true" /> Tap a rhythm</span>
              <RhythmIntake projectId={projectId} onConfirmed={handleRhythmConfirmed} onSay={sayAsFrank} appearance="stage" />
            </div>
          </div>
        </section>
      </div>

      <ConversationPanel
        projectId={projectId}
        room="feel"
        material="feel"
        emptyText="Tell me how the song should feel."
        turns={turns}
        onSend={handleSend}
        isThinking={isThinking}
        placeholder="Describe how it should feel…"
      />
    </div>
  )
}
