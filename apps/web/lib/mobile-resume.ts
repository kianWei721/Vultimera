/**
 * 移动端工作流进度本地续跑缓存（T15，PRD §4.3 / §4.6）。
 * 按租户+用户隔离存储 key，刷新或切后台回来后恢复原工作流、runId 与步骤。
 */
export interface MobileResumeSnapshot {
  workflowId: string
  runId: string
  stepId: string | null
  savedAt: string
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function readMobileResume(
  storage: Pick<StorageLike, "getItem"> | null | undefined,
  key: string | undefined,
): MobileResumeSnapshot | null {
  if (!storage || !key) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof parsed.workflowId !== "string" ||
      !parsed.workflowId ||
      typeof parsed.runId !== "string" ||
      !parsed.runId
    ) {
      return null
    }
    return {
      workflowId: parsed.workflowId,
      runId: parsed.runId,
      stepId: typeof parsed.stepId === "string" && parsed.stepId ? parsed.stepId : null,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

export function writeMobileResume(
  storage: Pick<StorageLike, "setItem"> | null | undefined,
  key: string | undefined,
  snapshot: Omit<MobileResumeSnapshot, "savedAt"> & { savedAt?: string },
): void {
  if (!storage || !key) return
  try {
    const payload: MobileResumeSnapshot = {
      workflowId: snapshot.workflowId,
      runId: snapshot.runId,
      stepId: snapshot.stepId ?? null,
      savedAt: snapshot.savedAt ?? new Date().toISOString(),
    }
    storage.setItem(key, JSON.stringify(payload))
  } catch {
    // ignore storage quota/privacy mode failures
  }
}

export function clearMobileResume(
  storage: Pick<StorageLike, "removeItem"> | null | undefined,
  key: string | undefined,
): void {
  if (!storage || !key) return
  try {
    storage.removeItem(key)
  } catch {
    // ignore
  }
}
