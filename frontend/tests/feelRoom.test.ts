import { describe, expect, it, vi } from "vitest"
import { ApiError, api } from "@/lib/api/client"
import {
  feelConversationSummary,
  feelErrorDetail,
  feelJobFailureMessage,
  feelQuestionPending,
  feelWaveformFailureMessage,
  generateTexture,
  mergeFeelFingerprint,
  saveFingerprint,
  sendFeelMessage,
} from "@/lib/api/feel"
import { keepsPlaybackRound, type Track } from "@/store/audio"
import type { MusicalFingerprint } from "@/types/project"

const track = (id: string, url: string): Track => ({ id, url, label: id, material: "feel" })

describe("feel room", () => {
  it("keeps a measured key when the model suggests another", () => {
    const before = { key: "A minor", mode: "minor" as const, key_from_hum: true, genre_proximity: ["rainy"] }
    const after = mergeFeelFingerprint(before, {
      key: "F major", mode: "major", genre_proximity: ["late night", "rainy"], tempo_bpm: 72,
    })
    expect(after.key).toBe("A minor")
    expect(after.mode).toBe("minor")
    expect(after.genre_proximity).toEqual(["rainy", "late night"])
    expect(after.tempo_bpm).toBe(72)
  })

  it("lets a newly confirmed tune set the key", () => {
    const after = mergeFeelFingerprint({ key: "A minor", mode: "minor" }, {
      key: "D major", mode: "major", key_from_tune: true,
    })
    expect(after.key).toBe("D major")
    expect(after.mode).toBe("major")
  })

  it("summarizes what changed instead of copying the last reply", () => {
    const first = feelConversationSummary(null, { brightness: 0.2, density: 0.3 }, "Direction 4")
    expect(first).toContain("kept Direction 4")
    expect(first).toContain("darker")
    expect(first).toContain("simpler")
    expect(feelConversationSummary(first, { brightness: 0.2 })).toBe(first)
  })

  it("names the real failure, including a finished session", () => {
    expect(feelErrorDetail(new ApiError(401, "Signed out"), "try again")).toContain("Sign in again")
    expect(feelErrorDetail(new ApiError(422, "That key is already settled."), "try again")).toBe("That key is already settled.")
    expect(feelErrorDetail(new ApiError(502, "Drums stopped."), "try again")).toBe("Drums stopped.")
    expect(feelErrorDetail(new Error("Network down."), "try again")).toBe("Network down.")
    expect(feelErrorDetail({}, "try again")).toBe("try again")
  })

  it("keeps saved sounds useful when their shape or job fails", () => {
    expect(feelJobFailureMessage("Too slow.")).toContain("Too slow.")
    expect(feelJobFailureMessage(null)).toBe("The sound didn't finish. Want me to try again?")
    expect(feelWaveformFailureMessage(null)).toContain("You can still play it")
    expect(feelQuestionPending("  ")).toBe(false)
    expect(feelQuestionPending("Which should lead?")).toBe(true)
  })

  it("keeps a direction's place in the round only for the same sound", () => {
    expect(keepsPlaybackRound(track("d1", "/a.wav"), track("d1", "/a.wav"), true)).toBe(true)
    expect(keepsPlaybackRound(track("d1", "/a.wav"), track("d1", "/a.wav"), false)).toBe(false)
    expect(keepsPlaybackRound(track("d1", "/a.wav"), track("d2", "/a.wav"), true)).toBe(false)
  })

  it("sends the kept direction and an explicit new take to the backend", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({} as never)
    await sendFeelMessage("p1", "darker", { key: "A minor" }, [], "tex-9")
    expect(post).toHaveBeenCalledWith("/projects/p1/feel/conversation", expect.objectContaining({ texture_id: "tex-9" }))
    await generateTexture("p1", { key: "A minor" }, "fp-2", true)
    expect(post).toHaveBeenLastCalledWith(
      "/projects/p1/feel/texture",
      expect.objectContaining({ fingerprint_id: "fp-2", new_variation: true }),
    )
    await saveFingerprint("p1", {} as MusicalFingerprint, "summary", true)
    expect(post).toHaveBeenLastCalledWith(
      "/projects/p1/feel/fingerprint",
      expect.objectContaining({ approved: true, conversation_summary: "summary" }),
    )
    post.mockRestore()
  })
})
