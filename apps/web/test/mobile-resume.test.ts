import { describe, expect, it } from "vitest"
import {
  clearMobileResume,
  readMobileResume,
  writeMobileResume,
  type StorageLike,
} from "../lib/mobile-resume"

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v)
    },
    removeItem: (k) => {
      map.delete(k)
    },
  }
}

describe("mobile-resume localStorage persistence (T15)", () => {
  const KEY = "moto_mobile_run_v1:t1:u1"

  it("saves and restores workflowId, runId, and active stepId across reloads", () => {
    const storage = makeMemoryStorage()
    writeMobileResume(storage, KEY, {
      workflowId: "facelift-case",
      runId: "11111111-1111-1111-1111-111111111111",
      stepId: "facelift-step-2",
    })

    const restored = readMobileResume(storage, KEY)
    expect(restored?.workflowId).toBe("facelift-case")
    expect(restored?.runId).toBe("11111111-1111-1111-1111-111111111111")
    expect(restored?.stepId).toBe("facelift-step-2")

    clearMobileResume(storage, KEY)
    expect(readMobileResume(storage, KEY)).toBeNull()
  })

  it("returns null gracefully for corrupt JSON or missing fields", () => {
    const storage = makeMemoryStorage()
    storage.setItem(KEY, "{corrupt")
    expect(readMobileResume(storage, KEY)).toBeNull()

    storage.setItem(KEY, JSON.stringify({ workflowId: "only-wf" }))
    expect(readMobileResume(storage, KEY)).toBeNull()
  })
})
