/**
 * 工作流运行态数据库事务服务（T09）。
 *
 * 关键保证：
 *   - W01 / W02：提交步骤时以 `SELECT ... FROM workflow_runs ... FOR UPDATE` 串行化并发请求，
 *     未解锁返 STEP_LOCKED（409），同步骤运行中并发提交返 DUPLICATE_SUBMIT（409）。
 *   - W03：tasks.prompt 仅保存用户补充文案，绝不写入 server_prompt 或三段候选池；
 *     只有 Worker 调用 getWorkflowStepExecutionSpec 读取服务端提示词与内置参考图。
 *   - 铁律 ③ ④ ⑨：所有租户表读写走 withTenant(tenantId, ...)，积分严格三段式，资产完整溯源。
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { pruneExcessGeneratedAssetsInTx } from "./asset-store"
import { prisma, withTenant } from "./client"
import { checkMemberMonthlyQuotaInTx } from "./org-store"
import type { CompleteTaskInput, FailTaskInput, TaskAssetDTO, TaskDetailDTO } from "./task-store"

export interface WorkflowRunRecord {
  id: string
  tenantId: string
  userId: string
  workflowId: string
  title: string | null
  status: string
  currentStepId: string | null
  startedAt: Date
  finishedAt: Date | null
  stepStates: unknown
}

export interface WorkflowStepExecutionSpec {
  workflowId: string
  workflowTitle: string
  step: {
    id: string
    seq: number
    sequenceLabel: string
    title: string
    stepKind: string
    modelId: string
    modelRouteId: string
    aspectRatio: string
    imageSize: string
    generateCount: number
    dependsOn: string[]
    inputSlots: unknown
    hiddenReferenceUrls: string[]
    serverPrompt: string | null
    instruction: string | null
    sceneCandidates: string[]
    poseCandidates: string[]
  }
  allSteps: Array<{
    id: string
    dependsOn: string[]
    inputSlots: unknown
  }>
  routeMaxRef: number
}

/** Worker 专用：读取步骤执行所需的完整服务端提示词、三段池、内置参考图与 DAG 拓扑 */
export async function getWorkflowStepExecutionSpec(
  workflowId: string,
  stepId: string,
  tenantId?: string,
): Promise<WorkflowStepExecutionSpec | null> {
  const selectSpec = {
    id: true,
    title: true,
    steps: {
      orderBy: { seq: "asc" as const },
      select: {
        id: true,
        seq: true,
        sequenceLabel: true,
        title: true,
        stepKind: true,
        modelId: true,
        modelRouteId: true,
        aspectRatio: true,
        imageSize: true,
        generateCount: true,
        dependsOn: true,
        inputSlots: true,
        hiddenReferenceUrls: true,
        serverPrompt: true,
        instruction: true,
        sceneCandidates: true,
        poseCandidates: true,
      },
    },
  }
  const wf = tenantId
    ? await withTenant(tenantId, (db) =>
        db.workflow.findFirst({
          where: { id: workflowId, OR: [{ tenantId: null }, { tenantId }] },
          select: selectSpec,
        }),
      )
    : await prisma.workflow.findFirst({
        where: { id: workflowId, tenantId: null },
        select: selectSpec,
      })
  if (!wf) return null
  const target = wf.steps.find((s) => s.id === stepId)
  if (!target) return null

  const route = await prisma.modelRoute.findUnique({
    where: { id: target.modelRouteId },
    select: { capabilities: true },
  })
  const caps =
    typeof route?.capabilities === "object" && route.capabilities !== null
      ? (route.capabilities as Record<string, unknown>)
      : {}
  const routeMaxRef =
    typeof caps.maxRef === "number" && Number.isInteger(caps.maxRef) && caps.maxRef > 0
      ? caps.maxRef
      : 6

  return {
    workflowId: wf.id,
    workflowTitle: wf.title,
    step: target,
    allSteps: wf.steps.map((s) => ({
      id: s.id,
      dependsOn: s.dependsOn,
      inputSlots: s.inputSlots,
    })),
    routeMaxRef,
  }
}

/** 创建一条新的工作流运行记录 */
export async function createWorkflowRunRecord(input: {
  tenantId: string
  userId: string
  workflowId: string
  title?: string | null
  currentStepId: string | null
  initialStepStates: unknown
}): Promise<WorkflowRunRecord> {
  return withTenant(input.tenantId, (db) =>
    db.workflowRun.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        workflowId: input.workflowId,
        title: input.title ?? null,
        status: "running",
        currentStepId: input.currentStepId,
        stepStates: input.initialStepStates as Prisma.InputJsonValue,
      },
    }),
  )
}

/** 读取指定工作流运行记录及其关联的任务与产物 */
export async function getWorkflowRunWithTasks(
  tenantId: string,
  userId: string,
  workflowId: string,
  runId: string,
): Promise<{
  run: WorkflowRunRecord
  tasks: TaskDetailDTO[]
  assets: TaskAssetDTO[]
} | null> {
  return withTenant(tenantId, async (db) => {
    const run = await db.workflowRun.findFirst({
      where: { id: runId, tenantId, userId, workflowId },
    })
    if (!run) return null

    const taskIds = extractTaskIdsFromStepStates(run.stepStates)
    const tasks = taskIds.length
      ? await db.task.findMany({
          where: { id: { in: taskIds }, userId },
          orderBy: { createdAt: "desc" },
        })
      : []

    const assets = taskIds.length
      ? await db.asset.findMany({
          where: { taskId: { in: taskIds }, userId },
          orderBy: { createdAt: "asc" },
          select: { id: true, taskId: true, storageKey: true, favorite: true },
        })
      : []

    const byTask = new Map<string, TaskAssetDTO[]>()
    for (const a of assets) {
      if (!a.taskId) continue
      const list = byTask.get(a.taskId) ?? []
      list.push({ id: a.id, url: a.storageKey, favorite: a.favorite })
      byTask.set(a.taskId, list)
    }

    return {
      run,
      tasks: tasks.map((t) => ({
        id: t.id,
        status: t.status,
        workflowId: t.workflowId,
        stepId: t.stepId,
        modelId: t.modelId,
        routeId: t.routeId,
        prompt: t.prompt,
        aspectRatio: t.aspectRatio,
        imageSize: t.imageSize,
        generateCount: t.generateCount,
        pointsReserved: t.pointsReserved,
        pointsCharged: t.pointsCharged,
        errorCode: t.errorCode,
        createdAt: t.createdAt.toISOString(),
        startedAt: t.startedAt?.toISOString() ?? null,
        finishedAt: t.finishedAt?.toISOString() ?? null,
        results: byTask.get(t.id) ?? [],
      })),
      assets: assets.map((a) => ({ id: a.id, url: a.storageKey, favorite: a.favorite })),
    }
  })
}

/** 读取 Worker 所需的运行态 step_states（用于解析前置确认图与锁定参考图） */
export async function getWorkflowRunStepStates(
  tenantId: string,
  workflowRunId: string,
): Promise<unknown | null> {
  return withTenant(tenantId, async (db) => {
    const run = await db.workflowRun.findFirst({
      where: { id: workflowRunId, tenantId },
      select: { stepStates: true },
    })
    return run ? run.stepStates : null
  })
}

export interface SubmitWorkflowStepParams {
  tenantId: string
  userId: string
  workflowId: string
  stepId: string
  workflowRunId?: string
  workflowRunTitle?: string
  routeId: string
  modelId: string
  userPrompt: string
  aspectRatio: string
  imageSize: string
  generateCount: number
  userRefUrls: string[]
  pointsReserved: number
  idemKey?: string | null
  initialStepStates: unknown
  /**
   * 领域层纯函数：根据行锁后的旧 stepStates 与新 taskId 计算下一个 stepStates。
   * 规则违背时返回 { ok: false, reason }。
   */
  prepareTransition: (
    storedStepStates: unknown,
    taskId: string,
  ) =>
    | { ok: true; nextStepStates: unknown }
    | { ok: false; reason: "STEP_LOCKED" | "DUPLICATE_SUBMIT" | "STEP_NOT_FOUND" }
}

export type SubmitWorkflowStepOutcome =
  | { ok: false; reason: "RUN_NOT_FOUND" | "STEP_LOCKED" | "DUPLICATE_SUBMIT" | "STEP_NOT_FOUND" | "INSUFFICIENT_POINTS" }
  | { ok: true; duplicate: boolean; run: WorkflowRunRecord; task: TaskDetailDTO; availableAfter: number }

interface LockedWorkflowRunRow {
  id: string
  tenant_id: string
  user_id: string
  workflow_id: string
  title: string | null
  status: string
  current_step_id: string | null
  started_at: Date
  finished_at: Date | null
  step_states: unknown
}

function mapLockedRunRow(r: LockedWorkflowRunRow): WorkflowRunRecord {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    userId: r.user_id,
    workflowId: r.workflow_id,
    title: r.title,
    status: r.status,
    currentStepId: r.current_step_id,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    stepStates: r.step_states,
  }
}

/**
 * 原子提交工作流步骤（单事务：行锁 workflow_runs → DAG/并发锁检查 → 行锁 credit_accounts 预扣 → 建 task → 更新 step_states）。
 */
export async function submitWorkflowStepAtomic(
  params: SubmitWorkflowStepParams,
): Promise<SubmitWorkflowStepOutcome> {
  return withTenant(params.tenantId, async (db) => {
    // 1. 显式幂等键命中直接返回既有任务
    if (params.idemKey) {
      const existingTask = await db.task.findUnique({ where: { idemKey: params.idemKey } })
      if (existingTask && existingTask.userId === params.userId && existingTask.workflowId === params.workflowId) {
        const assets = await db.asset.findMany({
          where: { taskId: existingTask.id },
          orderBy: { createdAt: "asc" },
          select: { id: true, storageKey: true, favorite: true },
        })
        const acc = await db.creditAccount.findUnique({ where: { tenantId: params.tenantId } })
        const avail = acc && acc.balance > acc.frozen ? Number(acc.balance - acc.frozen) : 0
        const run = params.workflowRunId
          ? await db.workflowRun.findFirst({
              where: { id: params.workflowRunId, tenantId: params.tenantId, userId: params.userId },
            })
          : await db.workflowRun.findFirst({
              where: { tenantId: params.tenantId, userId: params.userId, workflowId: params.workflowId },
              orderBy: { startedAt: "desc" },
            })
        if (run) {
          return {
            ok: true as const,
            duplicate: true,
            run,
            availableAfter: avail,
            task: {
              id: existingTask.id,
              status: existingTask.status,
              workflowId: existingTask.workflowId,
              stepId: existingTask.stepId,
              modelId: existingTask.modelId,
              routeId: existingTask.routeId,
              prompt: existingTask.prompt,
              aspectRatio: existingTask.aspectRatio,
              imageSize: existingTask.imageSize,
              generateCount: existingTask.generateCount,
              pointsReserved: existingTask.pointsReserved,
              pointsCharged: existingTask.pointsCharged,
              errorCode: existingTask.errorCode,
              createdAt: existingTask.createdAt.toISOString(),
              startedAt: existingTask.startedAt?.toISOString() ?? null,
              finishedAt: existingTask.finishedAt?.toISOString() ?? null,
              results: assets.map((a) => ({ id: a.id, url: a.storageKey, favorite: a.favorite })),
            },
          }
        }
      }
    }

    // 2. 获取或新建 workflow_runs，存在时加 FOR UPDATE 行锁防止 W02 并发双跑
    let runRecord: WorkflowRunRecord
    if (params.workflowRunId) {
      const lockedRows = await db.$queryRaw<LockedWorkflowRunRow[]>`
        SELECT id, tenant_id, user_id, workflow_id, title, status, current_step_id, started_at, finished_at, step_states
        FROM workflow_runs
        WHERE id = ${params.workflowRunId}::uuid
          AND tenant_id = ${params.tenantId}::uuid
          AND user_id = ${params.userId}::uuid
          AND workflow_id = ${params.workflowId}
        FOR UPDATE
      `
      const row = lockedRows[0]
      if (!row) return { ok: false as const, reason: "RUN_NOT_FOUND" as const }
      runRecord = mapLockedRunRow(row)
    } else {
      runRecord = await db.workflowRun.create({
        data: {
          tenantId: params.tenantId,
          userId: params.userId,
          workflowId: params.workflowId,
          title: params.workflowRunTitle ?? null,
          status: "running",
          currentStepId: params.stepId,
          stepStates: params.initialStepStates as Prisma.InputJsonValue,
        },
      })
    }

    // 3. 校验 DAG 解锁与同步骤并发锁
    const taskId = randomUUID()
    const transition = params.prepareTransition(runRecord.stepStates, taskId)
    if (!transition.ok) {
      return { ok: false as const, reason: transition.reason }
    }

    // 4. 行锁积分账户并预扣（只动 frozen，不动 balance）
    const accRows = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
      SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${params.tenantId}::uuid FOR UPDATE
    `
    const acc = accRows[0]
    const need = BigInt(params.pointsReserved)
    if (!acc || acc.balance - acc.frozen < need) {
      return { ok: false as const, reason: "INSUFFICIENT_POINTS" as const }
    }

    // 成员月度额度校验（T18：超出成员月度 point_quota 拒绝生成 → 402）
    const withinQuota = await checkMemberMonthlyQuotaInTx(
      db,
      params.tenantId,
      params.userId,
      params.pointsReserved,
    )
    if (!withinQuota) {
      return { ok: false as const, reason: "INSUFFICIENT_POINTS" as const }
    }

    const nextFrozen = acc.frozen + need
    await db.creditAccount.update({
      where: { tenantId: params.tenantId },
      data: { frozen: nextFrozen },
    })

    // 5. 落任务表（prompt 仅存用户补充，refUrls 仅存用户参考图，绝不存服务端隐藏字段）
    const createdTask = await db.task.create({
      data: {
        id: taskId,
        tenantId: params.tenantId,
        userId: params.userId,
        workflowId: params.workflowId,
        stepId: params.stepId,
        routeId: params.routeId,
        modelId: params.modelId,
        prompt: params.userPrompt,
        aspectRatio: params.aspectRatio,
        imageSize: params.imageSize,
        generateCount: params.generateCount,
        refUrls: params.userRefUrls,
        status: "queued",
        pointsReserved: params.pointsReserved,
        pointsCharged: 0,
        idemKey: params.idemKey ?? null,
      },
    })

    // 6. 更新 workflow_runs 运行态（该步骤进入 running）
    const updatedRun = await db.workflowRun.update({
      where: { id: runRecord.id },
      data: {
        currentStepId: params.stepId,
        stepStates: transition.nextStepStates as Prisma.InputJsonValue,
        ...(params.workflowRunTitle ? { title: params.workflowRunTitle } : {}),
      },
    })

    return {
      ok: true as const,
      duplicate: false,
      run: updatedRun,
      availableAfter: Number(acc.balance - nextFrozen),
      task: {
        id: createdTask.id,
        status: createdTask.status,
        workflowId: createdTask.workflowId,
        stepId: createdTask.stepId,
        modelId: createdTask.modelId,
        routeId: createdTask.routeId,
        prompt: createdTask.prompt,
        aspectRatio: createdTask.aspectRatio,
        imageSize: createdTask.imageSize,
        generateCount: createdTask.generateCount,
        pointsReserved: createdTask.pointsReserved,
        pointsCharged: createdTask.pointsCharged,
        errorCode: createdTask.errorCode,
        createdAt: createdTask.createdAt.toISOString(),
        startedAt: null,
        finishedAt: null,
        results: [],
      },
    }
  })
}

/**
 * Worker 步骤成功收口（单事务：落 assets + generation_costs + 扣积分 + task=finished + step=awaiting_confirm）。
 */
export async function completeWorkflowStepWithSettlement(
  tenantId: string,
  taskId: string,
  workflowRunId: string,
  input: CompleteTaskInput,
  computeNextStepStates: (
    storedStepStates: unknown,
    createdAssets: Array<{ id: string; url: string; taskId: string }>,
  ) => unknown,
): Promise<{ alreadyTerminal: boolean; assetIds: string[] }> {
  const now = input.now ?? new Date()
  return withTenant(tenantId, async (db) => {
    const task = await db.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        userId: true,
        workflowId: true,
        stepId: true,
        status: true,
        pointsReserved: true,
        pointsCharged: true,
        refUrls: true,
      },
    })
    if (!task || task.status === "finished" || task.status === "failed" || task.status === "timeout") {
      return { alreadyTerminal: true, assetIds: [] }
    }

    const createdAssets: Array<{ id: string; url: string; taskId: string }> = []
    for (const url of input.urls) {
      const asset = await db.asset.create({
        data: {
          tenantId,
          userId: task.userId,
          taskId: task.id,
          folder: task.workflowId ? `/workflows/${task.workflowId}` : "/",
          storageKey: url,
          meta: {
            url,
            provider: input.providerId,
            model: input.modelId,
            workflowId: task.workflowId,
            stepId: task.stepId,
            workflowRunId,
            refUrls: task.refUrls,
          } as Prisma.InputJsonValue,
        },
        select: { id: true },
      })
      createdAssets.push({ id: asset.id, url, taskId: task.id })
    }

    const imagesCount = Math.max(1, input.urls.length)
    const sellPoints = task.pointsReserved
    const costPoints = Math.round(input.costCny * 10)
    await db.generationCost.create({
      data: {
        tenantId,
        taskId: task.id,
        providerId: input.providerId,
        modelId: input.modelId,
        imageSize: input.imageSize,
        images: imagesCount,
        costCny: new Prisma.Decimal(input.costCny.toFixed(4)),
        sellPoints,
        marginPoints: sellPoints - costPoints,
        latencyMs: Math.max(0, Math.round(input.latencyMs)),
      },
    })

    if (task.pointsReserved > 0 && task.pointsCharged === 0) {
      const idemKey = `consume:${task.id}`
      const existingLedger = await db.creditLedger.findUnique({ where: { idemKey }, select: { id: true } })
      if (!existingLedger) {
        const rows = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
          SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${tenantId}::uuid FOR UPDATE
        `
        const acc = rows[0]
        const reserved = BigInt(task.pointsReserved)
        if (acc && acc.frozen >= reserved && acc.balance >= reserved) {
          const nextBalance = acc.balance - reserved
          const nextFrozen = acc.frozen - reserved
          await db.creditAccount.update({
            where: { tenantId },
            data: { balance: nextBalance, frozen: nextFrozen },
          })
          await db.creditLedger.create({
            data: {
              tenantId,
              userId: task.userId,
              kind: "consume",
              delta: -reserved,
              balanceAfter: nextBalance,
              refType: "task",
              refId: task.id,
              idemKey,
              memo: "settle",
            },
          })
        }
      }
    }

    await db.task.update({
      where: { id: task.id },
      data: {
        status: "finished",
        pointsCharged: task.pointsReserved,
        providerTask: input.providerTask ?? null,
        errorCode: null,
        finishedAt: now,
      },
    })

    // 行锁更新 workflow_runs 步骤至 awaiting_confirm
    const lockedRuns = await db.$queryRaw<{ id: string; step_states: unknown }[]>`
      SELECT id, step_states FROM workflow_runs
      WHERE id = ${workflowRunId}::uuid AND tenant_id = ${tenantId}::uuid
      FOR UPDATE
    `
    const run = lockedRuns[0]
    if (run) {
      const nextStepStates = computeNextStepStates(run.step_states, createdAssets)
      await db.workflowRun.update({
        where: { id: run.id },
        data: { stepStates: nextStepStates as Prisma.InputJsonValue },
      })
    }

    // 容量策略（T11）：超 N 张自动清理最早的生成图
    await pruneExcessGeneratedAssetsInTx(db, task.userId)

    return { alreadyTerminal: false, assetIds: createdAssets.map((a) => a.id) }
  })
}

/**
 * Worker 步骤失败/超时收口（W05 单事务：task=failed|timeout + 幂等退款 + 解锁步骤回到 ready）。
 */
export async function failWorkflowStepWithRefund(
  tenantId: string,
  taskId: string,
  workflowRunId: string,
  input: FailTaskInput,
  computeNextStepStates: (storedStepStates: unknown) => unknown,
): Promise<{ alreadyTerminal: boolean; refunded: boolean }> {
  const now = input.now ?? new Date()
  return withTenant(tenantId, async (db) => {
    const task = await db.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        userId: true,
        status: true,
        pointsReserved: true,
        pointsCharged: true,
      },
    })
    if (!task || task.status === "finished" || task.status === "failed" || task.status === "timeout") {
      return { alreadyTerminal: true, refunded: false }
    }

    let refunded = false
    if (task.pointsReserved > 0 && task.pointsCharged === 0) {
      const idemKey = `refund:${task.id}`
      const existingLedger = await db.creditLedger.findUnique({ where: { idemKey }, select: { id: true } })
      if (!existingLedger) {
        const rows = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
          SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${tenantId}::uuid FOR UPDATE
        `
        const acc = rows[0]
        const reserved = BigInt(task.pointsReserved)
        if (acc && acc.frozen >= reserved) {
          await db.creditAccount.update({
            where: { tenantId },
            data: { frozen: acc.frozen - reserved },
          })
          await db.creditLedger.create({
            data: {
              tenantId,
              userId: task.userId,
              kind: "refund",
              delta: 0n,
              balanceAfter: acc.balance,
              refType: "task",
              refId: task.id,
              idemKey,
              memo: input.errorCode,
            },
          })
          refunded = true
        }
      }
    }

    await db.task.update({
      where: { id: task.id },
      data: {
        status: input.terminalStatus,
        errorCode: input.errorCode,
        finishedAt: now,
      },
    })

    const lockedRuns = await db.$queryRaw<{ id: string; step_states: unknown }[]>`
      SELECT id, step_states FROM workflow_runs
      WHERE id = ${workflowRunId}::uuid AND tenant_id = ${tenantId}::uuid
      FOR UPDATE
    `
    const run = lockedRuns[0]
    if (run) {
      const nextStepStates = computeNextStepStates(run.step_states)
      await db.workflowRun.update({
        where: { id: run.id },
        data: { stepStates: nextStepStates as Prisma.InputJsonValue },
      })
    }

    return { alreadyTerminal: false, refunded }
  })
}

/** 用户确认本步选定结果：事务加锁更新 step_states 并自动解锁下游依赖步骤 */
export async function confirmWorkflowStepAtomic(params: {
  tenantId: string
  userId: string
  workflowId: string
  workflowRunId: string
  computeConfirm: (
    storedStepStates: unknown,
  ) =>
    | { ok: true; nextStepStates: unknown; nextCurrentStepId: string | null }
    | { ok: false; code: "NOT_FOUND" | "STEP_LOCKED" | "DUPLICATE_SUBMIT" | "NO_CANDIDATE" | "ASSET_MISMATCH" }
}): Promise<
  | { ok: true; run: WorkflowRunRecord }
  | { ok: false; code: "RUN_NOT_FOUND" | "NOT_FOUND" | "STEP_LOCKED" | "DUPLICATE_SUBMIT" | "NO_CANDIDATE" | "ASSET_MISMATCH" }
> {
  return withTenant(params.tenantId, async (db) => {
    const lockedRows = await db.$queryRaw<LockedWorkflowRunRow[]>`
      SELECT id, tenant_id, user_id, workflow_id, title, status, current_step_id, started_at, finished_at, step_states
      FROM workflow_runs
      WHERE id = ${params.workflowRunId}::uuid
        AND tenant_id = ${params.tenantId}::uuid
        AND user_id = ${params.userId}::uuid
        AND workflow_id = ${params.workflowId}
      FOR UPDATE
    `
    const row = lockedRows[0]
    if (!row) return { ok: false as const, code: "RUN_NOT_FOUND" as const }

    const res = params.computeConfirm(row.step_states)
    if (!res.ok) return res

    const updated = await db.workflowRun.update({
      where: { id: row.id },
      data: {
        stepStates: res.nextStepStates as Prisma.InputJsonValue,
        currentStepId: res.nextCurrentStepId,
      },
    })
    return { ok: true as const, run: updated }
  })
}

/** 全部步骤确认后归档命名工作流运行，并将本次产出资产归入对应文件夹 */
export async function completeWorkflowRunAtomic(params: {
  tenantId: string
  userId: string
  workflowId: string
  workflowRunId: string
  title: string
  checkComplete: (storedStepStates: unknown) => boolean
}): Promise<
  | { ok: true; run: WorkflowRunRecord; folder: string }
  | { ok: false; reason: "RUN_NOT_FOUND" | "NOT_COMPLETE" }
> {
  return withTenant(params.tenantId, async (db) => {
    const lockedRows = await db.$queryRaw<LockedWorkflowRunRow[]>`
      SELECT id, tenant_id, user_id, workflow_id, title, status, current_step_id, started_at, finished_at, step_states
      FROM workflow_runs
      WHERE id = ${params.workflowRunId}::uuid
        AND tenant_id = ${params.tenantId}::uuid
        AND user_id = ${params.userId}::uuid
        AND workflow_id = ${params.workflowId}
      FOR UPDATE
    `
    const row = lockedRows[0]
    if (!row) return { ok: false as const, reason: "RUN_NOT_FOUND" as const }
    if (!params.checkComplete(row.step_states)) {
      return { ok: false as const, reason: "NOT_COMPLETE" as const }
    }

    const folder = `/workflows/${params.title}`
    const updated = await db.workflowRun.update({
      where: { id: row.id },
      data: {
        title: params.title,
        status: "completed",
        finishedAt: new Date(),
      },
    })

    const taskIds = extractTaskIdsFromStepStates(row.step_states)
    if (taskIds.length > 0) {
      await db.asset.updateMany({
        where: { taskId: { in: taskIds }, userId: params.userId },
        data: { folder },
      })
    }

    return { ok: true as const, run: updated, folder }
  })
}

/** 读取当前租户/个人空间的置顶工作流 ID 列表（存放在 tenants.config.pinnedWorkflowIds） */
export async function getPinnedWorkflowIds(tenantId: string): Promise<string[]> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { config: true },
  })
  const cfg =
    typeof tenant?.config === "object" && tenant.config !== null && !Array.isArray(tenant.config)
      ? (tenant.config as Record<string, unknown>)
      : {}
  return Array.isArray(cfg.pinnedWorkflowIds)
    ? cfg.pinnedWorkflowIds.filter((x): x is string => typeof x === "string")
    : []
}

/** 更新置顶工作流 ID 列表 */
export async function setPinnedWorkflowIds(tenantId: string, workflowIds: string[]): Promise<string[]> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { config: true },
  })
  const prevCfg =
    typeof tenant?.config === "object" && tenant.config !== null && !Array.isArray(tenant.config)
      ? (tenant.config as Record<string, unknown>)
      : {}
  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      config: { ...prevCfg, pinnedWorkflowIds: workflowIds } as Prisma.InputJsonValue,
    },
  })
  return workflowIds
}

function resolveAssetPublicUrl(storageKey: string, meta: unknown): string {
  if (typeof meta === "object" && meta !== null && !Array.isArray(meta)) {
    const u = (meta as Record<string, unknown>).url
    if (typeof u === "string" && u.trim()) return u.trim()
  }
  return storageKey
}

/** 记录用户上传的本地/对象存储素材资产（T10，走 withTenant 强制 RLS） */
export async function createUploadedAssetRecord(input: {
  id: string
  tenantId: string
  userId: string
  storageKey: string
  url: string
  folder?: string
  bytes: number
  sha256: string
  mimeType: string
  originalName?: string | null
  workflowId?: string | null
}) {
  return withTenant(input.tenantId, async (db) => {
    const created = await db.asset.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        userId: input.userId,
        taskId: null,
        folder: input.folder ?? "/uploads",
        storageKey: input.storageKey,
        bytes: BigInt(input.bytes),
        sha256: input.sha256,
        meta: {
          url: input.url,
          mimeType: input.mimeType,
          originalName: input.originalName ?? null,
          workflowId: input.workflowId ?? null,
          source: "upload",
        } as Prisma.InputJsonValue,
      },
      select: { id: true, storageKey: true, bytes: true, sha256: true, meta: true, createdAt: true },
    })
    return {
      id: created.id,
      url: resolveAssetPublicUrl(created.storageKey, created.meta),
      storageKey: created.storageKey,
      bytes: Number(created.bytes ?? 0n),
      sha256: created.sha256,
      mimeType: input.mimeType,
      createdAt: created.createdAt.toISOString(),
    }
  })
}

/** 按租户与归属用户查询单条资产详情（含本地存储路径与 MIME） */
export async function findUserAssetRecord(tenantId: string, userId: string, assetId: string) {
  return withTenant(tenantId, async (db) => {
    const row = await db.asset.findFirst({
      where: { id: assetId, userId },
      select: { id: true, storageKey: true, meta: true, folder: true },
    })
    if (!row) return null
    const metaObj =
      typeof row.meta === "object" && row.meta !== null && !Array.isArray(row.meta)
        ? (row.meta as Record<string, unknown>)
        : {}
    return {
      id: row.id,
      storageKey: row.storageKey,
      url: resolveAssetPublicUrl(row.storageKey, row.meta),
      mimeType: typeof metaObj.mimeType === "string" ? metaObj.mimeType : "image/png",
      folder: row.folder,
    }
  })
}

/**
 * 手工步骤（kind:manual）或手动上传覆盖结果原子事务（T10）：
 *   - 行锁 workflow_runs 防止与生成任务并发竞态
 *   - 支持从资产库按 assetId 选取（跨租户/不存在返 ASSET_NOT_FOUND）或按 url 创建可追溯资产
 *   - 成功后步骤直接置为 confirmed 并自动解锁下游 dependsOn 步骤
 */
export async function applyManualStepOverrideAtomic(params: {
  tenantId: string
  userId: string
  workflowId: string
  stepId: string
  workflowRunId: string
  slotId?: string
  assetId?: string
  url?: string
  computeOverride: (
    storedStepStates: unknown,
    override: { assetId: string; assetUrl: string },
  ) =>
    | { ok: true; nextStepStates: unknown; nextCurrentStepId: string | null }
    | { ok: false; code: "NOT_FOUND" | "STEP_LOCKED" | "DUPLICATE_SUBMIT" }
}): Promise<
  | { ok: true; run: WorkflowRunRecord; asset: { id: string; url: string }; source: "asset_library" | "manual_upload" }
  | { ok: false; code: "RUN_NOT_FOUND" | "ASSET_NOT_FOUND" | "NOT_FOUND" | "STEP_LOCKED" | "DUPLICATE_SUBMIT" }
> {
  return withTenant(params.tenantId, async (db) => {
    const lockedRows = await db.$queryRaw<LockedWorkflowRunRow[]>`
      SELECT id, tenant_id, user_id, workflow_id, title, status, current_step_id, started_at, finished_at, step_states
      FROM workflow_runs
      WHERE id = ${params.workflowRunId}::uuid
        AND tenant_id = ${params.tenantId}::uuid
        AND user_id = ${params.userId}::uuid
        AND workflow_id = ${params.workflowId}
      FOR UPDATE
    `
    const row = lockedRows[0]
    if (!row) return { ok: false as const, code: "RUN_NOT_FOUND" as const }

    let chosenAssetId: string
    let chosenAssetUrl: string
    let source: "asset_library" | "manual_upload"

    if (params.assetId) {
      const existing = await db.asset.findFirst({
        where: { id: params.assetId, userId: params.userId },
        select: { id: true, storageKey: true, meta: true },
      })
      if (!existing) return { ok: false as const, code: "ASSET_NOT_FOUND" as const }
      chosenAssetId = existing.id
      chosenAssetUrl = resolveAssetPublicUrl(existing.storageKey, existing.meta)
      source = "asset_library"
    } else if (params.url) {
      const created = await db.asset.create({
        data: {
          tenantId: params.tenantId,
          userId: params.userId,
          taskId: null,
          folder: `/workflows/${params.workflowId}`,
          storageKey: params.url,
          meta: {
            url: params.url,
            source: "manual-reference",
            workflowId: params.workflowId,
            stepId: params.stepId,
            workflowRunId: params.workflowRunId,
            slotId: params.slotId ?? null,
          } as Prisma.InputJsonValue,
        },
        select: { id: true },
      })
      chosenAssetId = created.id
      chosenAssetUrl = params.url
      source = "manual_upload"
    } else {
      return { ok: false as const, code: "ASSET_NOT_FOUND" as const }
    }

    const res = params.computeOverride(row.step_states, {
      assetId: chosenAssetId,
      assetUrl: chosenAssetUrl,
    })
    if (!res.ok) return res

    const updated = await db.workflowRun.update({
      where: { id: row.id },
      data: {
        stepStates: res.nextStepStates as Prisma.InputJsonValue,
        currentStepId: res.nextCurrentStepId,
      },
    })

    return {
      ok: true as const,
      run: updated,
      asset: { id: chosenAssetId, url: chosenAssetUrl },
      source,
    }
  })
}

const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function extractTaskIdsFromStepStates(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  const addUuid = (val: unknown) => {
    if (typeof val === "string" && UUID_LIKE_RE.test(val)) ids.add(val)
  }
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue
    const obj = item as Record<string, unknown>
    addUuid(obj.activeTaskId)
    addUuid(obj.lastTaskId)
    if (Array.isArray(obj.candidateAssets)) {
      for (const c of obj.candidateAssets) {
        if (typeof c === "object" && c !== null) {
          addUuid((c as Record<string, unknown>).taskId)
        }
      }
    }
  }
  return [...ids]
}
