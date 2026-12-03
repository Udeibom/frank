"use client"

/**
 * Two of Frank's organs in the Blend room (frankenstein spec 14):
 * - ListenPanel (2.3): Frank listens to the song like a person would (Gemini), with its own measurements beside;
 *   a note the measurements confirm can go straight to "fix it"; the rest are said as "I think".
 * - AtmospherePanel (3.7): a real recorded sound, or one made from the song's feeling, as one removable layer.
 */

import { useEffect, useState } from "react"
import { Ear, Waves, Loader2 } from "lucide-react"
import { pollJob } from "@/lib/api/jobs"
import { addAtmosphere, listenToSong, switchAtmosphere } from "@/lib/api/organs"
import { GeminiNotice } from "@/components/studio/GeminiNotice"
import type { HeardByFrank } from "@/types/api"
import { PART_NAMES } from "@/lib/api/finish"

export function ListenPanel({ projectId, onFix }: { projectId: string; onFix: (concern: string) => void }) {
  const [working, setWorking] = useState(false)
  const [heard, setHeard] = useState<HeardByFrank | null>(null)
  const [plain, setPlain] = useState<string[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  async function listen() {
    setWorking(true)
    setProblem(null)
    try {
      const { job_id } = await listenToSong(projectId)
      const done = await pollJob(job_id)
      const r = done.result as { heard?: HeardByFrank | null; findings?: { findings?: { plain: string }[] } }
      setHeard(r.heard ?? null)
      setPlain((r.findings?.findings ?? []).map((f) => f.plain).slice(0, 3))
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "I couldn't listen just now.")
    } finally {
      setWorking(false)
    }
  }

  return (
    <section aria-labelledby="listen-frank" className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="listen-frank" className="flex items-center gap-2 text-base text-ink">
          <Ear className="h-4 w-4" aria-hidden="true" /> Have Frank listen
        </h2>
        <button onClick={() => void listen()} disabled={working} className="flex min-h-11 items-center rounded-md border border-line px-3 py-1 text-sm text-ink hover:border-ink-3 disabled:text-ink-3">
          {working ? "Listening…" : heard || plain.length ? "Listen again" : "Listen"}
        </button>
      </div>
      <p className="text-sm text-ink-2">Frank listens to the whole song and tells you, in plain words, the few things he would change.</p>
      <GeminiNotice what="a short clip of your song" />
      {problem && <p className="text-sm text-problem">{problem}</p>}
      {heard?.heard && <p className="font-written text-lg text-ink">{heard.heard}</p>}
      {heard && heard.notes.length > 0 && (
        <ul className="flex flex-col gap-2">
          {heard.notes.map((n) => (
            <li key={n.plain} className="flex items-start justify-between gap-3 text-sm">
              <span className="text-ink-2">
                {n.confirmed ? "" : "I think "}
                <span className="text-ink">{n.confirmed ? n.plain : n.plain.charAt(0).toLowerCase() + n.plain.slice(1)}</span>
                {n.confirmed && <span className="ml-1 text-ink-3">(my measurements agree)</span>}
              </span>
              {n.confirmed && (
                <button onClick={() => onFix(n.plain)} className="shrink-0 rounded-md border border-line px-2 py-0.5 text-ink-2 hover:text-ink">
                  Fix this
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!heard && plain.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-ink-2">
          {plain.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {heard && heard.notes.length === 0 && plain.length === 0 && <p className="text-sm text-ink-2">Nothing stands out to me. It&apos;s yours to judge now.</p>}
    </section>
  )
}

export function AtmospherePanel({ projectId, current, onDone }: { projectId: string; current?: { enabled?: boolean; plain?: string } | null; onDone: () => void }) {
  const [working, setWorking] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  async function run(label: string, start: () => Promise<{ job_id: string }>) {
    setWorking(label)
    setProblem(null)
    try {
      await pollJob((await start()).job_id)
      onDone()
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "That didn't work just now.")
    } finally {
      setWorking(null)
    }
  }

  return (
    <section aria-labelledby="atmo" className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4">
      <h2 id="atmo" className="flex items-center gap-2 text-base text-ink">
        <Waves className="h-4 w-4" aria-hidden="true" /> A place around the song
      </h2>
      <p className="text-sm text-ink-2">
        {current?.plain && current.enabled !== false
          ? `${current.plain}. It sits quietly under everything.`
          : "Rain on a window, a city at night, an old record: a real sound under the song, from its feeling."}
      </p>
      <div className="flex flex-wrap gap-2">
        <button disabled={Boolean(working)} onClick={() => void run("Finding a real sound…", () => addAtmosphere(projectId, "recorded"))} className="flex min-h-11 items-center rounded-md border border-line px-3 py-1 text-sm text-ink hover:border-ink-3 disabled:text-ink-3">
          {current?.plain ? "Try another real sound" : "Add a real sound"}
        </button>
        <button disabled={Boolean(working)} onClick={() => void run("Making a sound from the feeling…", () => addAtmosphere(projectId, "generated"))} className="flex min-h-11 items-center rounded-md border border-line px-3 py-1 text-sm text-ink-2 hover:text-ink disabled:text-ink-3">
          Make one from the feeling
        </button>
        {current?.plain && (
          <button
            disabled={Boolean(working)}
            onClick={() => void run(current.enabled === false ? "Putting it back…" : "Taking it out…", () => switchAtmosphere(projectId, current.enabled === false))}
            className="flex min-h-11 items-center rounded-md border border-line px-3 py-1 text-sm text-ink-2 hover:text-ink disabled:text-ink-3"
          >
            {current.enabled === false ? "Put it back" : "Take it out"}
          </button>
        )}
      </div>
      {working && (
        <p className="flex items-center gap-2 text-xs text-ink-3" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> {working}
        </p>
      )}
      {problem && <p className="text-sm text-problem">{problem}</p>}
    </section>
  )
}

