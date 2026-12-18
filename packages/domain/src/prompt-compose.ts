import type { WorkflowStepSpec } from "@moto/shared"

/**
 * 提示词三段拼接。
 *
 * 顺序绝对不可改 —— 生成工作流依赖「主指令在前，场景姿态在后」：
 *   ① instruction  主指令：换哪个部位、保哪些特征（图一/图二 指令）
 *   ② scene        场景：在哪、什么机位、什么光
 *   ③ pose         姿态：人物怎么坐、什么动作
 *
 * 每一步的候选池是固定的，用 seed 保证同一任务重跑得到同一组合（幂等 / 可复现）。
 */

export interface ComposeInput {
  step: Pick<WorkflowStepSpec, "recovered">
  /** 用户补充的提示词，拼在最末 */
  userPrompt?: string | null
  /** 固定种子，通常用 task id，保证可复现 */
  seed: string
}

/** 稳定伪随机：同一 seed 永远取到同一条 */
function pickStable<T>(pool: readonly T[], seed: string, salt: string): T | null {
  if (pool.length === 0) return null
  let h = 2166136261
  const s = seed + "|" + salt
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return pool[Math.abs(h) % pool.length] ?? null
}

export function composePrompt({ step, userPrompt, seed }: ComposeInput): string {
  const { recovered } = step
  const parts: string[] = []

  if (recovered.instruction) parts.push(recovered.instruction)

  const scene = pickStable(recovered.sceneCandidates, seed, "scene")
  if (scene) parts.push(scene)

  const pose = pickStable(recovered.poseCandidates, seed, "pose")
  if (pose) parts.push(pose)

  if (userPrompt && userPrompt.trim()) parts.push(userPrompt.trim())

  return parts.join("\n\n")
}

/**
 * 服务端最终注入：systemPrompt + composePrompt 的结果。
 * systemPrompt 永不下发前端。
 */
export function buildServerPayload(
  systemPrompt: string | null,
  composed: string,
): string {
  const sys = systemPrompt?.trim() ?? ""
  if (!sys) return composed
  if (!composed) return sys
  return `${sys}\n\n${composed}`
}

export interface WorkflowPromptAssemblyInput {
  systemPrompt: string | null
  instruction: string | null
  sceneCandidates: readonly string[]
  poseCandidates: readonly string[]
  userPrompt?: string | null
  seed: string
}

/**
 * 工作流步骤完整服务端提示词装配（铁律 ① + W03）：
 *   systemPrompt → 主指令(instruction) → 场景(scene) → 姿态(pose) → 用户补充(userPrompt)
 * 顺序绝对不可改，仅在 Worker 服务端调用。
 */
export function assembleWorkflowPrompt(input: WorkflowPromptAssemblyInput): string {
  const composed = composePrompt({
    step: {
      recovered: {
        instruction: input.instruction,
        sceneCandidates: [...input.sceneCandidates],
        poseCandidates: [...input.poseCandidates],
        composed: true,
      },
    },
    userPrompt: input.userPrompt,
    seed: input.seed,
  })
  return buildServerPayload(input.systemPrompt, composed)
}

export interface AssembleReferencesInput {
  /** 后台内置参考图（用户不可见），必须排在最前（W04 / PRD §6.2 #3） */
  hiddenReferenceUrls?: readonly string[]
  /** 上一步已确认并自动锁定的输出图 */
  lockedStepReferenceUrls?: readonly string[]
  /** 用户本步上传或从资产库选取的参考图 */
  userReferenceUrls?: readonly string[]
  /** 线路支持的最大参考图数（可选裁剪上限，优先保留前置内置图与锁定图） */
  maxRef?: number
}

/**
 * 参考图组装（严格保序去重）：
 *   hiddenReferenceUrls → lockedStepReferenceUrls → userReferenceUrls
 */
export function assembleStepReferences(input: AssembleReferencesInput): string[] {
  const ordered = [
    ...(input.hiddenReferenceUrls ?? []),
    ...(input.lockedStepReferenceUrls ?? []),
    ...(input.userReferenceUrls ?? []),
  ]
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of ordered) {
    const url = raw.trim()
    if (!url || seen.has(url)) continue
    seen.add(url)
    result.push(url)
    if (input.maxRef !== undefined && result.length >= input.maxRef) break
  }
  return result
}
