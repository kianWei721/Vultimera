/**
 * 把 seed/workflow-steps.json 灌进 workflows / workflow_steps。
 * 幂等：按 id / (workflowId, seq) upsert，可重复执行；不覆盖后台已手工填写的 serverPrompt。
 *
 * 用法：
 *   pnpm seed:workflows
 *   pnpm --filter @moto/db seed:dry
 */
import "./load-env"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()
const HERE = dirname(fileURLToPath(import.meta.url))

interface SeedStep {
  stepId: string
  index: number
  sequence: string
  title: string
  stepKind: string
  modelId: string
  modelRouteId: string
  aspectRatio: string
  imageSize: string
  generateCount: number
  dependsOn: string[]
  inputSlots: string[]
  visiblePrompt: string
  hasServerPrompt: boolean
  serverPrompt: string | null
  confidence: string
  recovered: {
    instruction: string | null
    sceneCandidates: string[]
    poseCandidates: string[]
    composed: boolean
  }
}

interface SeedWorkflow {
  id: string
  title: string
  theme: string
  builtInVersion: string | null
  stepCount: number
  steps: SeedStep[]
}

interface SeedFile {
  meta: Record<string, unknown>
  scenePool: unknown[]
  posePool: unknown[]
  workflows: SeedWorkflow[]
}

interface SeedInputSlot {
  id: string
  label: string
  required: boolean
  sourceMode: "both"
  allowUserUpload: boolean
  allowAssetLibrarySelection: boolean
  defaultOutputStepId: string | null
}

const MODEL_LABELS: Record<string, string> = {
  "gemini-nano-banana-2": "影像模型",
  "gemini-nano-banana-2-low": "影像模型Pro",
  "gpt-image-2": "推理模型(特价)",
  "gpt-image-2-full": "推理模型Pro",
}

const SPECIAL_STEP3_KEYS = new Set([
  "nose-beauty-case:nose-step-3",
  "double-eyelid-case:double-eyelid-step-3",
  "forehead-lift-case:forehead-lift-step-3",
  "mantou-lift-case:mantou-lift-step-3",
])

const DRY = process.argv.includes("--dry")

function formatQualityLabel(step: SeedStep): string {
  const modelLabel = MODEL_LABELS[step.modelId] ?? step.modelId
  return `${modelLabel} · ${step.aspectRatio} · ${step.imageSize} · ${step.generateCount ?? 1}张`
}

function inferDefaultOutputStepId(label: string, wfSteps: readonly SeedStep[], currentIndex: number): string | null {
  const m = label.match(/STEP\s*(\d+)/i)
  if (!m) return null
  const refSeq = Number(m[1])
  if (!Number.isInteger(refSeq) || refSeq >= currentIndex) return null
  const target = wfSteps.find((s) => s.index === refSeq)
  return target ? target.stepId : null
}

function buildInputSlots(step: SeedStep, wfSteps: readonly SeedStep[]): SeedInputSlot[] {
  const labels = Array.isArray(step.inputSlots) ? step.inputSlots : []
  return labels.map((label, idx) => ({
    id: `slot-${idx + 1}`,
    label,
    required: true,
    sourceMode: "both",
    allowUserUpload: true,
    allowAssetLibrarySelection: true,
    defaultOutputStepId: inferDefaultOutputStepId(label, wfSteps, step.index),
  }))
}

function validateSeedWorkflows(workflows: readonly SeedWorkflow[]): {
  steps: number
  noInstr: number
  totalSlots: number
  withDeps: number
} {
  let steps = 0
  let noInstr = 0
  let totalSlots = 0
  let withDeps = 0

  for (const wf of workflows) {
    const stepIds = new Set(wf.steps.map((s) => s.stepId))
    const adj = new Map<string, string[]>()

    for (const s of wf.steps) {
      steps++
      if (!s.recovered?.instruction) noInstr++
      if (!s.recovered?.sceneCandidates?.length || !s.recovered?.poseCandidates?.length) {
        throw new Error(`提示词场景/姿态池缺失 @ ${wf.id}/${s.stepId}`)
      }
      if (!s.recovered.composed) {
        throw new Error(`步骤未达成可组合状态 (composed=false) @ ${wf.id}/${s.stepId}`)
      }
      const sampleComposed = [
        s.recovered.instruction,
        s.recovered.sceneCandidates[0],
        s.recovered.poseCandidates[0],
      ]
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .join("\n\n")
      if (!sampleComposed.trim()) {
        throw new Error(`三段拼接结果为空 @ ${wf.id}/${s.stepId}`)
      }
      totalSlots += (s.inputSlots ?? []).length
      if ((s.dependsOn ?? []).length > 0) withDeps++

      for (const k of [
        "stepId",
        "sequence",
        "title",
        "modelId",
        "modelRouteId",
        "aspectRatio",
        "imageSize",
        "visiblePrompt",
      ] as const) {
        if ((s as unknown as Record<string, unknown>)[k] === undefined) {
          throw new Error(`缺字段 ${k} @ ${wf.id}/${s.stepId}`)
        }
      }

      for (const dep of s.dependsOn ?? []) {
        if (dep === s.stepId || !stepIds.has(dep)) {
          throw new Error(`非法依赖 ${dep} @ ${wf.id}/${s.stepId}`)
        }
      }
      adj.set(s.stepId, s.dependsOn ?? [])
    }

    // DAG 无环校验
    const color = new Map<string, 0 | 1 | 2>()
    const visit = (node: string) => {
      color.set(node, 1)
      for (const dep of adj.get(node) ?? []) {
        const c = color.get(dep) ?? 0
        if (c === 1) throw new Error(`检测到环形依赖 @ ${wf.id}/${node} -> ${dep}`)
        if (c === 0) visit(dep)
      }
      color.set(node, 2)
    }
    for (const id of stepIds) {
      if ((color.get(id) ?? 0) === 0) visit(id)
    }
  }

  return { steps, noInstr, totalSlots, withDeps }
}

async function main() {
  const path = join(HERE, "../seed/workflow-steps.json")
  const data = JSON.parse(readFileSync(path, "utf8")) as SeedFile

  console.log(`[seed] ${data.workflows.length} 个工作流 / ${data.meta.totalSteps} 步${DRY ? "（dry-run，不写库）" : ""}`)

  const stats = validateSeedWorkflows(data.workflows)

  if (DRY) {
    console.log(
      `[seed] dry-run 通过：${stats.steps} 步（含主指令 ${stats.steps - stats.noInstr} 步，无主指令 ${stats.noInstr} 步靠场景+姿态；` +
        `${stats.withDeps} 步含 DAG 依赖；${stats.totalSlots} 个输入槽）`,
    )
    return
  }

  for (const [wfIdx, wf] of data.workflows.entries()) {
    const sortWeight = (data.workflows.length - wfIdx) * 10
    await prisma.workflow.upsert({
      where: { id: wf.id },
      create: {
        id: wf.id,
        tenantId: null, // 系统工作流
        title: wf.title,
        subtitle: wf.theme,
        status: "published",
        builtInVersion: wf.builtInVersion,
        sortWeight,
        unlockPricePoints: 0,
      },
      update: {
        title: wf.title,
        subtitle: wf.theme,
        builtInVersion: wf.builtInVersion,
      },
    })

    for (const [i, step] of wf.steps.entries()) {
      const seq = step.index ?? i + 1
      const basePayload = {
        workflowId: wf.id,
        seq,
        sequenceLabel: step.sequence,
        title: step.title,
        visiblePrompt: step.visiblePrompt,
        hasServerPrompt: step.hasServerPrompt,
        stepKind: step.stepKind ?? "generate",
        modelId: step.modelId,
        modelRouteId: step.modelRouteId,
        aspectRatio: step.aspectRatio,
        imageSize: step.imageSize,
        generateCount: step.generateCount ?? 1,
        dependsOn: step.dependsOn ?? [],
        inputSlots: buildInputSlots(step, wf.steps) as unknown as object,
        requiresSpecialHandling: SPECIAL_STEP3_KEYS.has(`${wf.id}:${step.stepId}`),
        qualityLabel: formatQualityLabel(step),
        // 提示词三段（主指令可能为 null，scene-only 步骤靠场景+姿态）
        instruction: step.recovered?.instruction ?? null,
        sceneCandidates: step.recovered?.sceneCandidates ?? [],
        poseCandidates: step.recovered?.poseCandidates ?? [],
        recoveryConfidence: step.confidence,
      }

      await prisma.workflowStep.upsert({
        where: { workflowId_seq: { workflowId: wf.id, seq } },
        create: {
          id: step.stepId,
          ...basePayload,
          // serverPrompt 服务端专用：种子为空时写 null
          serverPrompt: step.serverPrompt ?? null,
        },
        update: {
          ...basePayload,
          // 若后台已手工维护 serverPrompt，重复跑 seed 不覆盖
          ...(step.serverPrompt !== null && step.serverPrompt !== undefined
            ? { serverPrompt: step.serverPrompt }
            : {}),
        },
      })
    }

    const noInstruction = wf.steps.filter((s) => !s.recovered?.instruction).length
    console.log(
      `  ✓ ${wf.id.padEnd(34)} ${wf.steps.length} 步` +
        (noInstruction ? `（${noInstruction} 步无主指令，靠场景+姿态）` : ""),
    )
  }

  const [wfTotal, stepTotal, instrTotal] = await Promise.all([
    prisma.workflow.count({ where: { tenantId: null } }),
    prisma.workflowStep.count(),
    prisma.workflowStep.count({ where: { instruction: { not: null } } }),
  ])
  console.log(
    `[seed] 完成：系统工作流 ${wfTotal} 条，workflow_steps 共 ${stepTotal} 行` +
      `（composed=${stepTotal}/${stepTotal}，主指令 ${instrTotal} 步，scene-only ${stepTotal - instrTotal} 步，输入槽 ${stats.totalSlots} 个）`,
  )
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
