import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api/client"
import {
  beatErrorDetail,
  beatJobFailureMessage,
  findBeatVersion,
  normalizeBeatOperations,
  type BeatSection,
  type BeatVersion,
} from "@/lib/api/beat"
import { canRestoreStagedEdits } from "@/lib/beatEdits"
import { sectionWords } from "@/components/studio/Arrangement"

function version(id: string, label = id): BeatVersion {
  return {
    id,
    project_id: "p1",
    render_url: `/${id}.mp3`,
    label,
    params: {},
    created_at: "2026-01-01T00:00:00Z",
  }
}

describe("beat job lifecycle", () => {
  it("finds only the version the job adopted and never falls back to another", () => {
    const versions = [version("new"), version("older")]
    expect(findBeatVersion(versions, "older")?.id).toBe("older")
    expect(findBeatVersion(versions, "missing")).toBeUndefined()
    expect(findBeatVersion(versions, null)).toBeUndefined()
  })

  it("surfaces the backend's detail instead of a generic fallback", () => {
    expect(beatErrorDetail(new ApiError(502, "The drums aren't playing there."), "Frank zoned out")).toBe("The drums aren't playing there.")
    expect(beatErrorDetail(new Error("That version is gone."), "Frank zoned out")).toBe("That version is gone.")
    expect(beatErrorDetail({}, "Frank couldn't load that.")).toBe("Frank couldn't load that.")
  })

  it("reports a failure after adoption as a list or playback problem", () => {
    expect(beatJobFailureMessage("job", "Too slow.")).toBe("Too slow.")
    expect(beatJobFailureMessage("list", "No connection.")).toContain("new version is in the song")
    expect(beatJobFailureMessage("list", "No connection.")).toContain("No connection.")
    expect(beatJobFailureMessage("play", "Audio blocked.")).toContain("new version is in the song")
    expect(beatJobFailureMessage("play", "Audio blocked.")).toContain("Press Play")
  })

  it("normalizes all-sections operations for the backend without dropping arrays", () => {
    expect(normalizeBeatOperations([
      { op: "remove_part", part: "bass", section: "all" },
      { op: "bigger", section: [1, 3] },
      { op: "another_song" },
    ])).toEqual([
      { op: "remove_part", part: "bass", section: null },
      { op: "bigger", section: [1, 3] },
      { op: "another_song" },
    ])
  })

  it("only restores staged edits when the version has not changed", () => {
    expect(canRestoreStagedEdits("v1", "v1")).toBe(true)
    expect(canRestoreStagedEdits("v2", "v1")).toBe(false)
    expect(canRestoreStagedEdits("v1", null)).toBe(false)
    expect(canRestoreStagedEdits(null, "v1")).toBe(false)
  })

  it("names sections safely when a new version has fewer of them", () => {
    const sections: BeatSection[] = [{
      index: 0,
      name: "chorus",
      label: "Chorus",
      bars: 4,
      energy: 0.6,
      density: 0.5,
      layers: ["drums"],
    }]
    expect(sectionWords(sections, 0)).toBe("the chorus")
    expect(sectionWords(sections, 4)).toBe("the song")
    expect(sectionWords([], -1)).toBe("the song")
  })
})
