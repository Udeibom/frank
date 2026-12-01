import { describe, expect, it } from "vitest"
import {
  addBeatEdit,
  beatEditConflictKey,
  beatEditWhere,
  beatOps,
  isBeatApplyRequest,
  isBeatCellStaged,
  isBeatSectionStaged,
  projectedLayers,
  stagedSectionLabel,
  validateBeatOperations,
  type StagedBeatEdit,
} from "@/lib/beatEdits"
import type { BeatOperation, BeatSection } from "@/lib/api/beat"

function section(label: string): BeatSection {
  return { index: 0, name: "chorus", label, bars: 4, energy: 0.6, density: 0.5, layers: ["drums", "keys"] }
}

function edit(id: string, ops: StagedBeatEdit["ops"], where: StagedBeatEdit["where"] = { section: 0 }): StagedBeatEdit {
  return { id, ops, where, words: id }
}

describe("staged beat edits", () => {
  it("keeps edits waiting in order until Frank is told to apply them", () => {
    let edits: StagedBeatEdit[] = []
    edits = addBeatEdit(edits, edit("one", [{ op: "bigger", section: 0 }]))
    edits = addBeatEdit(edits, edit("two", [{ op: "sparser", part: "keys", section: 0 }], { section: 0, part: "keys" }))
    expect(edits.map((e) => e.id)).toEqual(["one", "two"])
    expect(beatOps(edits)).toEqual([
      { op: "bigger", section: 0 },
      { op: "sparser", part: "keys", section: 0 },
    ])
  })

  it("replaces an earlier decision for the same cell so conflicting edits cannot be applied", () => {
    let edits: StagedBeatEdit[] = []
    edits = addBeatEdit(edits, edit("remove", [{ op: "remove_part", part: "bass", section: 5 }], { section: 5, part: "bass" }))
    edits = addBeatEdit(edits, edit("reseed", [{ op: "try_another", part: "bass", section: 5 }], { section: 5, part: "bass" }))
    expect(edits.map((e) => e.id)).toEqual(["reseed"])
    expect(beatOps(edits)).toEqual([{ op: "try_another", part: "bass", section: 5 }])
  })

  it("turns the reported bass batch into edits that can all be applied", () => {
    let edits: StagedBeatEdit[] = []
    const add = (id: string, op: BeatOperation, section: number, part?: string) =>
      (edits = addBeatEdit(edits, edit(id, [op], { section, part })))
    add("remove-bridge-bass", { op: "remove_part", part: "bass", section: 5 }, 5, "bass")
    add("reseed-outro-bass", { op: "try_another", part: "bass", section: 7 }, 7, "bass")
    add("reseed-bridge-bass", { op: "try_another", part: "bass", section: 5 }, 5, "bass")
    add("reseed-bridge-keys", { op: "try_another", part: "keys", section: 5 }, 5, "keys")
    add("busier-pre-chorus-pad", { op: "busier", part: "pad", section: 4 }, 4, "pad")
    add("remove-outro-drums", { op: "remove_part", part: "drums", section: 7 }, 7, "drums")
    expect(beatOps(edits)).toEqual([
      { op: "try_another", part: "bass", section: 7 },
      { op: "try_another", part: "bass", section: 5 },
      { op: "try_another", part: "keys", section: 5 },
      { op: "busier", part: "pad", section: 4 },
      { op: "remove_part", part: "drums", section: 7 },
    ])
  })

  it("shows a cell as it will be after staged removals and additions", () => {
    const sections = [section("Chorus")]
    const edits = [
      edit("remove", [{ op: "remove_part", part: "keys", section: 0 }], { section: 0, part: "keys" }),
      edit("add", [{ op: "add_part", part: "pad", section: 0 }], { section: 0, part: "pad" }),
    ]
    expect(projectedLayers(sections, edits)[0]).toEqual(["drums", "pad"])
    expect(projectedLayers(sections, edits.slice(0, 1))[0]).toEqual(["drums"])
    expect(projectedLayers(sections, edits.slice(1))[0]).toEqual(["drums", "keys", "pad"])
  })

  it("projects a list of sections and an all-sections edit into every affected cell", () => {
    const sections = [section("One"), section("Two"), section("Three")]
    const edits = [
      edit("many", [{ op: "remove_part", part: "keys", section: [0, 2] }], { section: [0, 2], part: "keys" }),
      edit("all", [{ op: "add_part", part: "pad", section: "all" }], { section: "all", part: "pad" }),
    ]
    expect(projectedLayers(sections, edits)).toEqual([
      ["drums", "pad"],
      ["drums", "keys", "pad"],
      ["drums", "pad"],
    ])
  })

  it("never lets more than eight operations wait at once", () => {
    let edits: StagedBeatEdit[] = []
    for (let i = 0; i < 10; i++) edits = addBeatEdit(edits, edit(String(i), [{ op: "bigger", section: i }], { section: i }))
    expect(beatOps(edits)).toHaveLength(8)
    expect(beatOps(edits)[0]).toEqual({ op: "bigger", section: 2 })
  })

  it("shows the latest staged name for a section", () => {
    const sections = [section("Chorus")]
    let edits: StagedBeatEdit[] = []
    edits = addBeatEdit(edits, edit("one", [{ op: "rename_section", section: 0, label: "Lift" }]))
    edits = addBeatEdit(edits, edit("two", [{ op: "rename_section", section: 0, label: "Final lift" }]))
    expect(stagedSectionLabel(sections, edits, 0)).toBe("Final lift")
    expect(stagedSectionLabel(sections, [], 0)).toBe("Chorus")
  })

  it("shows a staged name for each section in a list or all sections", () => {
    const sections = [section("One"), section("Two"), section("Three")]
    const edits = [
      edit("many", [{ op: "rename_section", section: [0, 2], label: "Lift" }]),
      edit("all", [{ op: "rename_section", section: "all", label: "Everywhere" }]),
    ]
    expect(stagedSectionLabel(sections, edits, 0)).toBe("Everywhere")
    expect(stagedSectionLabel(sections, edits.slice(0, 1), 0)).toBe("Lift")
    expect(stagedSectionLabel(sections, edits.slice(0, 1), 1)).toBe("Two")
    expect(stagedSectionLabel(sections, edits, 2)).toBe("Everywhere")
  })

  it("marks every cell and section that has an edit waiting", () => {
    const edits = [
      edit("one", [{ op: "sparser", part: "keys", section: 1 }]),
      edit("two", [{ op: "bigger", section: [2, 4] }]),
      edit("three", [{ op: "rename_section", section: 3, label: "Ending" }]),
      edit("four", [{ op: "smaller", part: "drums", section: "all" }]),
    ]
    expect(isBeatCellStaged(edits, 1, "keys")).toBe(true)
    expect(isBeatCellStaged(edits, 1, "drums")).toBe(true)
    expect(isBeatCellStaged(edits, 2, "drums")).toBe(true)
    expect(isBeatCellStaged(edits, 3, "drums")).toBe(true)
    expect(isBeatCellStaged(edits.slice(0, 1), 3, "drums")).toBe(false)
    expect(isBeatSectionStaged(edits, 4)).toBe(true)
    expect(isBeatSectionStaged(edits, 5)).toBe(true)
    expect(isBeatSectionStaged(edits.slice(0, 3), 5)).toBe(false)
  })

  it("uses the section named in an operation when there is one", () => {
    expect(beatEditWhere({ op: "bigger", section: 4 })).toEqual({ section: 4 })
    expect(beatEditWhere({ op: "busier", part: "drums", section: [2, 3] })).toEqual({ section: [2, 3], part: "drums" })
    expect(beatEditWhere({ op: "bigger", section: "all" })).toEqual({ section: "all" })
    expect(beatEditWhere({ op: "another_song" })).toEqual({ section: "all" })
  })

  it("gives whole-song changes a global conflict key and replaces unrelated edits", () => {
    expect(beatEditConflictKey([{ op: "another_song" }])).toBe("global")
    expect(beatEditConflictKey([{ op: "slower" }])).toBe("global")
    expect(beatEditConflictKey([{ op: "bigger", section: 1 }])).toBeUndefined()
    let edits = addBeatEdit([], edit("one", [{ op: "bigger", section: 0 }]))
    edits = addBeatEdit(edits, edit("new-song", [{ op: "another_song" }], { section: "all" }))
    expect(edits.map((e) => e.id)).toEqual(["new-song"])
    expect(edits[0].conflictKey).toBe("global")
    edits = addBeatEdit(edits, edit("section", [{ op: "bigger", section: 2 }]))
    expect(edits.map((e) => e.id)).toEqual(["section"])
  })

  it("rejects invalid operations before they can be staged", () => {
    expect(validateBeatOperations([{ op: "another_song" }])).toEqual({ ok: true })
    expect(validateBeatOperations([{ op: "sparser", part: "drums", section: [0, 2] }])).toEqual({ ok: true })
    expect(validateBeatOperations([{ op: "remove_part", part: "keys", section: "all" }])).toEqual({ ok: true })
    expect(validateBeatOperations([]).ok).toBe(false)
    expect(validateBeatOperations([{ op: "make_it_louder" }]).ok).toBe(false)
    expect(validateBeatOperations([{ op: "busier", part: "tabla", section: 0 }]).ok).toBe(false)
    expect(validateBeatOperations([{ op: "swap_sound", part: "keys", section: 0 }]).ok).toBe(false)
    expect(validateBeatOperations([{ op: "resize", section: [0, 1], bars: 4 }]).ok).toBe(false)
    expect(validateBeatOperations([{ op: "rename_section", section: "all", label: "Lift" }]).ok).toBe(false)
    expect(validateBeatOperations([{ op: "add_fill", section: "all" }]).ok).toBe(false)
    expect(validateBeatOperations([{ op: "add_fill" }]).ok).toBe(false)
    expect(validateBeatOperations([{ op: "rename_section", section: 0 }]).ok).toBe(false)
  })

  it("treats natural confirmations as permission to apply", () => {
    for (const words of [
      "yes", "Yes please", "go for it", "apply them", "do that", "go ahead", "make it so",
      "Go ahead.", "go ahead and implement them", "apply changes", "do it",
    ]) expect(isBeatApplyRequest(words)).toBe(true)
    for (const words of [
      "go ahead and make the chorus fuller", "make the chorus fuller", "no", "yes but softer", "do that again later",
    ]) expect(isBeatApplyRequest(words)).toBe(false)
  })
})
