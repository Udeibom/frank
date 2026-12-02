import { api, ApiError, uploadFile } from "./client"
import type { DirectionStartSeed, MusicalFingerprint } from "@/types/project"
import type { ConversationMessage, ConversationAction } from "@/types/api"

export type TrackedFingerprint = Partial<MusicalFingerprint> & {
  key_from_hum?: boolean
  key_from_tune?: boolean
}

export type TrackedUpdate = TrackedFingerprint

export interface FeelConversationResult {
  message: string
  fingerprint_update: TrackedUpdate
  actions: ConversationAction[]
  fingerprint_id?: string | null
  direction_change?: string
  new_variation?: boolean
  approved_texture_id?: string | null
}

export interface HumAnalysisResult {
  analysis: {
    tempo_bpm: number
    energy_level: number
    pitch_movement: string
    register: string
    fingerprint_hints: Partial<MusicalFingerprint>
  }
  audio_url: string
}

export interface FingerprintRecord {
  id: string
  project_id: string
  fingerprint: MusicalFingerprint
  conversation_summary: string | null
  created_at: string
}

export interface TextureJobResult {
  audio_url?: string
  texture_id?: string
  fingerprint_id?: string
  cached?: boolean
  waveform?: number[]
  seed?: DirectionStartSeed
}

export function mergeFeelFingerprint(
  previous: TrackedFingerprint,
  update: TrackedUpdate = {},
): TrackedFingerprint {
  const merged = { ...previous, ...update }
  const measuredBefore = Boolean(previous.key_from_hum || previous.key_from_tune)
  const measuredNow = Boolean(update.key_from_hum || update.key_from_tune)
  if (measuredBefore && !measuredNow) {
    merged.key = previous.key
    merged.mode = previous.mode
    merged.key_from_hum = previous.key_from_hum
    merged.key_from_tune = previous.key_from_tune
  }
  for (const key of ["genre_proximity", "instrumentation_hints"] as const) {
    const before = (previous[key] as string[] | undefined) ?? []
    const next = (update[key] as string[] | undefined) ?? []
    if (before.length || next.length) {
      merged[key] = Array.from(new Set([...before, ...next]))
    }
  }
  return merged
}

const SUMMARY_PHRASES: Array<[keyof MusicalFingerprint | "direction_change" | "key_from_hum" | "key_from_tune", (value: unknown) => string | null]> = [
  ["direction_change", (v) => String(v ?? "").trim().slice(0, 160) || null],
  ["key_from_hum", (v) => (v ? "the key from what was sung" : null)],
  ["key_from_tune", (v) => (v ? "the key from what was sung" : null)],
  ["key", () => "a settled key"],
  ["mode", () => "a settled feel"],
  ["tempo_bpm", () => "a changed pace"],
  ["tempo_feel", (v) => (typeof v === "string" ? `a ${v} movement` : null)],
  ["energy_level", (v) => (Number(v) < 0.5 ? "quieter" : "bigger")],
  ["density", (v) => (Number(v) < 0.5 ? "simpler" : "busier")],
  ["brightness", (v) => (Number(v) < 0.5 ? "darker" : "brighter")],
  ["warmth", (v) => (Number(v) < 0.5 ? "colder" : "warmer")],
  ["texture_palette", () => "a different sound family"],
  ["instrumentation_hints", (v) => {
    const list = Array.isArray(v) ? v.map(String).join(" ").toLowerCase() : ""
    for (const hint of ["strings", "piano", "organ", "guitar", "bells", "synth", "drums"]) {
      if (list.includes(hint)) return `more ${hint}`
    }
    return "a changed sound family"
  }],
  ["genre_proximity", () => "sound ideas from the words"],
  ["groove", () => "the rhythm they tapped"],
]

export function feelConversationSummary(
  previous: string | null | undefined,
  update: Partial<MusicalFingerprint> = {},
  kept?: string | null,
): string {
  const parts: string[] = []
  if (kept) parts.push(`kept ${kept}`)
  for (const [key, phrase] of SUMMARY_PHRASES) {
    const value = (update as Record<string, unknown>)[key]
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) continue
    const text = phrase(value)
    if (text) parts.push(text)
  }
  const line = Array.from(new Set(parts)).join(", ")
  const old = String(previous ?? "").trim()
  if (!line) return old
  if (old.toLowerCase().includes(line.toLowerCase())) return old
  return old ? `${old} ${line}` : line
}

export function feelErrorDetail(err: unknown, fallback: string): string {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "You're offline just now. What you've said is safe; try again when you're back."
  }
  if (err instanceof ApiError) {
    if (err.status === 401) return "Your session has ended. Sign in again and come back to this song."
    if (err.status === 422 || err.status === 400) return err.detail || fallback
    if (err.detail) return err.detail
  }
  if (err instanceof DOMException && err.name === "AbortError") {
    return "That took too long to answer — the connection dropped it. Say it again?"
  }
  if (err instanceof Error && err.message && !err.message.includes("aborted without reason")) return err.message
  return fallback
}

export function feelJobFailureMessage(detail?: string | null): string {
  const text = String(detail ?? "").trim()
  return text ? `The sound didn't finish: ${text} Want me to try again?` : "The sound didn't finish. Want me to try again?"
}

export function feelWaveformFailureMessage(detail?: string | null): string {
  const text = String(detail ?? "").trim()
  return `The sound is saved, but I couldn't draw its shape. You can still play it.${text ? ` ${text}` : ""}`
}

export function feelQuestionPending(question?: string | null): boolean {
  return Boolean(String(question ?? "").trim())
}

export async function sendFeelMessage(
  projectId: string,
  message: string,
  fingerprint: Partial<MusicalFingerprint>,
  history: ConversationMessage[],
  textureId?: string,
): Promise<FeelConversationResult> {
  return api.post<FeelConversationResult>(
    `/projects/${projectId}/feel/conversation`,
    { message, fingerprint, history, texture_id: textureId ?? null },
  )
}

export async function generateTexture(
  projectId: string,
  fingerprint: Partial<MusicalFingerprint>,
  fingerprintId?: string | null,
  newVariation: boolean = false,
): Promise<{ job_id: string }> {
  return api.post<{ job_id: string }>(`/projects/${projectId}/feel/texture`, {
    fingerprint,
    fingerprint_id: fingerprintId ?? null,
    new_variation: newVariation,
  })
}

export async function analyzeHum(
  projectId: string,
  audioBlob: Blob,
  fileExtension: string = "webm",
): Promise<HumAnalysisResult> {
  const formData = new FormData()
  formData.append("file", audioBlob, `hum.${fileExtension}`)
  return uploadFile<HumAnalysisResult>(
    `/projects/${projectId}/feel/hum`,
    formData,
  )
}

export interface TextureRecord {
  id: string
  audio_url: string
  approved: boolean
  created_at: string
  seed?: DirectionStartSeed | null
  palette?: number | null
  layers?: string[] | null
  harmony?: Record<string, unknown> | null
}

/** Every direction Frank has played for this song, oldest first. */
export async function listTextures(projectId: string): Promise<TextureRecord[]> {
  return api.get<TextureRecord[]>(`/projects/${projectId}/feel/textures`)
}

/** The shape of one direction's sound (measured by the backend; the browser never analyses audio). */
export async function getTextureWaveform(projectId: string, textureId: string): Promise<number[]> {
  const res = await api.get<{ texture_id: string; waveform: number[] }>(
    `/projects/${projectId}/feel/textures/${textureId}/waveform`,
  )
  return res.waveform
}

export async function saveFingerprint(
  projectId: string,
  fingerprint: MusicalFingerprint,
  conversationSummary?: string,
  approved: boolean = false,
): Promise<FingerprintRecord> {
  return api.post<FingerprintRecord>(
    `/projects/${projectId}/feel/fingerprint`,
    { fingerprint, conversation_summary: conversationSummary, approved },
  )
}

export async function getFingerprint(
  projectId: string,
): Promise<FingerprintRecord | null> {
  return api.get<FingerprintRecord | null>(
    `/projects/${projectId}/feel/fingerprint`,
  )
}
