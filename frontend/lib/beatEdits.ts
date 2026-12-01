import type { BeatOperation, BeatSection } from "@/lib/api/beat"

export type BeatScope = number | number[] | "all" | null | undefined
export type BeatWhere = { section: BeatScope; part?: string }

export interface StagedBeatEdit {
  id: string
  ops: BeatOperation[]
  where: BeatWhere
  words: string
  conflictKey?: string
}

const MAX_OPS = 8

const GLOBAL_OPS = new Set(["another_song", "slower", "faster"])
const PART_OPS = new Set(["busier", "sparser", "add_part", "remove_part", "swap_sound"])
const KNOWN_OPS = new Set([
  "busier", "sparser", "looser", "tighter", "bigger", "smaller", "add_part", "remove_part", "swap_sound",
  "add_fill", "try_another", "another_song", "resize", "move", "repeat", "remove_section", "rename_section",
  "slower", "faster",
])
const PARTS = new Set(["drums", "bass", "keys", "melody", "pad", "strings", "arp", "accompaniment"])

const FIELDS: Record<string, Set<string>> = {
  busier: new Set(["op", "part", "section"]),
  sparser: new Set(["op", "part", "section"]),
  looser: new Set(["op", "section"]),
  tighter: new Set(["op", "section"]),
  bigger: new Set(["op", "section"]),
  smaller: new Set(["op", "section"]),
  add_part: new Set(["op", "part", "section"]),
  remove_part: new Set(["op", "part", "section"]),
  swap_sound: new Set(["op", "part", "sound", "section"]),
  add_fill: new Set(["op", "section"]),
  try_another: new Set(["op", "part", "section"]),
  another_song: new Set(["op"]),
  resize: new Set(["op", "section", "bars"]),
  move: new Set(["op", "section", "to"]),
  repeat: new Set(["op", "section"]),
  remove_section: new Set(["op", "section"]),
  rename_section: new Set(["op", "section", "label"]),
  slower: new Set(["op", "amount"]),
  faster: new Set(["op", "amount"]),
}

function scopeOf(value: unknown): BeatScope {
  if (typeof value === "number" || value === "all") return value
  if (Array.isArray(value)) return value.filter((x): x is number => typeof x === "number")
  return undefined
}

export function sectionInScope(scope: BeatScope, index: number): boolean {
  if (scope === undefined || scope === null || scope === "all") return true
  if (typeof scope === "number") return scope === index
  return scope.some((x) => x === index)
}

export function scopeIndices(scope: BeatScope, count: number): number[] {
  const all = Array.from({ length: Math.max(0, count) }, (_, i) => i)
  return all.filter((i) => sectionInScope(scope, i))
}

function scopesOverlap(a: BeatScope, b: BeatScope): boolean {
  if (a === undefined || a === null || a === "all" || b === undefined || b === null || b === "all") return true
  const left = typeof a === "number" ? [a] : a
  const right = typeof b === "number" ? [b] : b
  return left.some((i) => right.includes(i))
}

function samePlace(a: BeatWhere, b: BeatWhere): boolean {
  return scopesOverlap(a.section, b.section) && (a.part ?? "") === (b.part ?? "")
}

export function beatEditConflictKey(ops: BeatOperation[]): string | undefined {
  if (ops.some((op) => GLOBAL_OPS.has(String(op.op)))) return "global"
  const globalScope = ops.some((op) => op.section === "all" || op.section === null || op.section === undefined)
  return globalScope ? "global" : undefined
}

export function addBeatEdit(edits: StagedBeatEdit[], edit: StagedBeatEdit): StagedBeatEdit[] {
  const key = edit.conflictKey ?? beatEditConflictKey(edit.ops)
  const next = [...edits.filter((item) => {
    if (key === "global" || item.conflictKey === "global") return false
    return !samePlace(item.where, edit.where)
  }), { ...edit, conflictKey: key }]
  let extra = next.reduce((total, item) => total + item.ops.length, 0) - MAX_OPS
  while (extra > 0 && next.length) {
    const first = next[0]
    if (first.ops.length <= extra) {
      extra -= first.ops.length
      next.shift()
    } else {
      next[0] = { ...first, ops: first.ops.slice(extra) }
      extra = 0
    }
  }
  return next
}

export function beatOps(edits: StagedBeatEdit[]): BeatOperation[] {
  return edits.flatMap((edit) => edit.ops)
}

export function projectedLayers(sections: BeatSection[], edits: StagedBeatEdit[]): string[][] {
  const layers = sections.map((s) => [...s.layers])
  for (const item of edits) {
    for (const op of item.ops) {
      if (typeof op.part !== "string") continue
      for (let i = 0; i < layers.length; i++) {
        if (!sectionInScope(scopeOf(op.section), i)) continue
        if (op.op === "remove_part") layers[i] = layers[i].filter((p) => p !== op.part)
        if (op.op === "add_part" && !layers[i].includes(op.part)) layers[i].push(op.part)
      }
    }
  }
  return layers
}

export function beatEditWhere(op: BeatOperation, fallback: BeatScope = "all"): BeatWhere {
  const raw = op.section
  let section: BeatScope = fallback
  if (typeof raw === "number" || raw === "all") section = raw
  else if (Array.isArray(raw)) section = raw.filter((x): x is number => typeof x === "number")
  const part = typeof op.part === "string" && op.part ? op.part : undefined
  return part ? { section, part } : { section }
}

export function stagedSectionLabel(sections: BeatSection[], edits: StagedBeatEdit[], index: number): string {
  for (let e = edits.length - 1; e >= 0; e--) {
    for (let o = edits[e].ops.length - 1; o >= 0; o--) {
      const op = edits[e].ops[o]
      if (op.op === "rename_section" && sectionInScope(scopeOf(op.section), index) && typeof op.label === "string") return op.label
    }
  }
  return sections[index]?.label ?? ""
}

export function isBeatCellStaged(edits: StagedBeatEdit[], section: number, part: string): boolean {
  return edits.some((edit) => edit.ops.some((op) => {
    if (op.op === "rename_section") return false
    if (!sectionInScope(scopeOf(op.section), section)) return false
    return typeof op.part !== "string" || op.part === part
  }))
}

export function isBeatSectionStaged(edits: StagedBeatEdit[], section: number): boolean {
  return edits.some((edit) => edit.ops.some((op) => sectionInScope(scopeOf(op.section), section)))
}

export type BeatValidation = { ok: true } | { ok: false; error: string }

function invalid(error: string): BeatValidation {
  return { ok: false, error }
}

function scopeProblem(value: unknown, required: boolean, arrays = true): string | null {
  if (value === undefined || value === null) return required ? "I need to know which section you mean." : null
  if (value === "all") return null
  if (typeof value === "number") return Number.isInteger(value) && value >= 0 ? null : "I couldn't tell which section you meant."
  if (Array.isArray(value) && arrays) {
    return value.length > 0 && value.every((x) => typeof x === "number" && Number.isInteger(x) && x >= 0)
      ? null
      : "I couldn't tell which sections you meant."
  }
  return "I couldn't tell which section you meant."
}

export function validateBeatOperations(ops: unknown): BeatValidation {
  if (!Array.isArray(ops) || ops.length === 0) return invalid("I couldn't find a change to make.")
  for (const raw of ops) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid("I couldn't follow that change.")
    const op = raw as Record<string, unknown>
    const name = op.op
    if (typeof name !== "string" || !KNOWN_OPS.has(name)) return invalid(`I don't know how to make “${String(name ?? "that")}” yet.`)
    const allowed = FIELDS[name]
    for (const key of Object.keys(op)) {
      if (!allowed.has(key)) return invalid(`I couldn't follow that change (${key}).`)
    }
    if (PART_OPS.has(name) && (typeof op.part !== "string" || !PARTS.has(op.part))) {
      return invalid("I couldn't tell which part you meant.")
    }
    if (name === "try_another" && op.part !== undefined && op.part !== null && (typeof op.part !== "string" || !PARTS.has(op.part))) {
      return invalid("I couldn't tell which part you meant.")
    }
    if (name === "swap_sound" && (typeof op.sound !== "string" || !op.sound.trim())) return invalid("I couldn't tell which sound you meant.")
    if (name === "rename_section" && (typeof op.label !== "string" || !op.label.trim() || op.label.length > 40)) {
      return invalid("Give that section a name first.")
    }
    if (name === "resize" && (typeof op.bars !== "number" || !Number.isInteger(op.bars) || op.bars < 1 || op.bars > 32)) {
      return invalid("That would make the section too short or too long.")
    }
    if (name === "move" && (typeof op.to !== "number" || !Number.isInteger(op.to) || op.to < 0)) {
      return invalid("I can't move it there.")
    }
    if ((name === "slower" || name === "faster") && op.amount !== undefined && op.amount !== "a_little" && op.amount !== "a_lot") {
      return invalid("I couldn't tell how much slower you meant.")
    }
    const single = name === "rename_section" || name === "resize" || name === "move" || name === "repeat" || name === "remove_section"
    const required = single || name === "add_fill"
    const problem = scopeProblem(op.section, required, !single)
    if (problem) return invalid(problem)
    if (single && (typeof op.section !== "number" || !Number.isInteger(op.section) || op.section < 0)) {
      return invalid("I need to know which section you mean.")
    }
    if (name === "add_fill" && op.section === "all") return invalid("I need to know which sections should get the fill.")
  }
  return { ok: true }
}

export function canRestoreStagedEdits(activeVersionId: string | null | undefined, stagedAgainstVersionId: string | null | undefined): boolean {
  return Boolean(stagedAgainstVersionId && activeVersionId === stagedAgainstVersionId)
}

export function isBeatApplyRequest(message: string): boolean {
  const words = message.trim().toLowerCase().replace(/[.!?]+$/, "").replace(/\s+/g, " ")
  if ([
    "yes", "yes please", "go ahead", "go for it", "apply", "apply them", "apply changes", "do it", "do that", "make it so",
  ].includes(words)) return true
  return /^go ahead,? (?:and )?(?:apply|implement|do it|make it so)(?: (?:the|these|those|my|it|them)(?: changes?)?)?$/.test(words)
}
