/**
 * 生成任务的数据库流转与结算/退款（T06）。
 *
 * 铁律 ③：tasks / assets / generation_costs / credit_accounts / credit_ledger 全部为 RLS 租户表，
 * 每次读写必须走 withTenant(tenantId, ...)，禁止裸 prisma 查询。
 * 铁律 ④：先改 credit_accounts 再插 credit_ledger，且带幂等键，满足 DB 触发器 ledger_balance_check。
 */
import { Prisma } from "@prisma/client"
import { pruneExcessGeneratedAssetsInTx } from "./asset-store"
import { withTenant } from "./client"
import { checkMemberMonthlyQuotaInTx } from "./org-store"

export interface TaskSnapshot {
  id: string
  tenantId: string
  userId: string
  workflowId: string | null
  stepId: string | null
  status: string
  pointsReserved: number
  pointsCharged: number
  errorCode: string | null
  refUrls: unknown
}

export async function findTaskById(tenantId: string, taskId: string): Promise<TaskSnapshot | null> {
  return withTenant(tenantId, (db) =>
    db.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        tenantId: true,
        userId: true,
        workflowId: true,
        stepId: true,
        status: true,
        pointsReserved: true,
        pointsCharged: true,
        errorCode: true,
        refUrls: true,
      },
    }),
  )
}

/** 推进任务非终态状态（queued → preparing → submitting → running → saving → downloadingResult） */
export async function markTaskProgress(
  tenantId: string,
  taskId: string,
  status: "preparing" | "submitting" | "running" | "saving" | "downloadingResult",
  extra?: { startedAt?: Date; providerTask?: string },
): Promise<boolean> {
  return withTenant(tenantId, async (db) => {
    const { count } = await db.task.updateMany({
      where: {
        id: taskId,
        status: { notIn: ["finished", "failed", "timeout"] },
      },
      data: {
        status,
        ...(extra?.startedAt ? { startedAt: extra.startedAt } : {}),
        ...(extra?.providerTask ? { providerTask: extra.providerTask } : {}),
      },
    })
    return count > 0
  })
}

export interface CompleteTaskInput {
  providerId: string
  modelId: string
  imageSize: string
  urls: string[]
  costCny: number
  latencyMs: number
  providerTask?: string
  now?: Date
}

/**
 * 任务成功收口（单事务 + 幂等）：
 *   1) 写 assets（带 taskId / workflowId / stepId / refUrls 溯源，铁律 ⑨）
 *   2) 写 generation_costs（回写成本与毛利）
 *   3) 积分三段式结算：frozen -= x, balance -= x + credit_ledger(consume, delta=-x, idemKey=consume:{taskId})
 *   4) 更新 tasks.status = "finished"
 */
export async function completeTaskWithSettlement(
  tenantId: string,
  taskId: string,
  input: CompleteTaskInput,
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

    const assetIds: string[] = []
    for (const url of input.urls) {
      const asset = await db.asset.create({
        data: {
          tenantId,
          userId: task.userId,
          taskId: task.id,
          folder: "/",
          storageKey: url,
          meta: {
            url,
            provider: input.providerId,
            model: input.modelId,
            workflowId: task.workflowId,
            stepId: task.stepId,
            refUrls: task.refUrls,
          } as Prisma.InputJsonValue,
        },
        select: { id: true },
      })
      assetIds.push(asset.id)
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

    // 容量策略（T11）：超 N 张自动清理最早的生成图
    await pruneExcessGeneratedAssetsInTx(db, task.userId)

    return { alreadyTerminal: false, assetIds }
  })
}

export interface FailTaskInput {
  terminalStatus: "failed" | "timeout"
  errorCode: string
  now?: Date
}

/**
 * 任务失败/超时收口（单事务 + 幂等退款）：
 *   - 写 tasks.status = failed|timeout、error_code、finished_at
 *   - 若 pointsReserved > 0 且 pointsCharged === 0：解冻 frozen，balance 不变，写 refund(delta=0, idemKey=refund:{taskId})
 */
export async function failTaskWithRefund(
  tenantId: string,
  taskId: string,
  input: FailTaskInput,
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
          const nextFrozen = acc.frozen - reserved
          await db.creditAccount.update({
            where: { tenantId },
            data: { frozen: nextFrozen },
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

    return { alreadyTerminal: false, refunded }
  })
}

export interface ReserveAndCreateTaskInput {
  tenantId: string
  userId: string
  routeId: string
  modelId: string
  prompt: string
  aspectRatio: string
  imageSize: string
  generateCount: number
  refUrls: string[]
  pointsReserved: number
  workflowId?: string | null
  stepId?: string | null
  templateId?: string | null
  idemKey?: string | null
}

export interface TaskAssetDTO {
  id: string
  url: string
  favorite: boolean
}

export interface TaskDetailDTO {
  id: string
  status: string
  workflowId: string | null
  stepId: string | null
  modelId: string
  routeId: string
  prompt: string | null
  aspectRatio: string | null
  imageSize: string | null
  generateCount: number
  pointsReserved: number
  pointsCharged: number
  errorCode: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  results: TaskAssetDTO[]
}

/**
 * 原子预扣积分并创建 queued 任务（T05，铁律 ④：提交只动 frozen，不动 balance）。
 * 幂等命中时，仅向原提交用户返回既有任务，防止重复扣分与重复入队。
 */
export async function reserveAndCreateTask(
  input: ReserveAndCreateTaskInput,
): Promise<
  | { ok: false; reason: "INSUFFICIENT_POINTS" | "DUPLICATE_SUBMIT" }
  | { ok: true; duplicate: boolean; task: TaskDetailDTO; availableAfter: number }
> {
  return withTenant(input.tenantId, async (db) => {
    // 先锁积分账户，让同租户并发提交在查重前串行，避免重复冻结或撞唯一索引。
    const rows = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
      SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${input.tenantId}::uuid FOR UPDATE
    `
    const acc = rows[0]

    if (input.idemKey) {
      const existing = await db.task.findUnique({
        where: { idemKey: input.idemKey, tenantId: input.tenantId },
      })
      if (existing) {
        if (existing.userId !== input.userId) {
          return { ok: false as const, reason: "DUPLICATE_SUBMIT" as const }
        }
        const assets = await db.asset.findMany({
          where: { taskId: existing.id },
          orderBy: { createdAt: "asc" },
          select: { id: true, storageKey: true, favorite: true },
        })
        const avail = acc && acc.balance > acc.frozen ? Number(acc.balance - acc.frozen) : 0
        return {
          ok: true as const,
          duplicate: true,
          availableAfter: avail,
          task: {
            id: existing.id,
            status: existing.status,
            workflowId: existing.workflowId,
            stepId: existing.stepId,
            modelId: existing.modelId,
            routeId: existing.routeId,
            prompt: existing.templateId ? null : existing.prompt,
            aspectRatio: existing.aspectRatio,
            imageSize: existing.imageSize,
            generateCount: existing.generateCount,
            pointsReserved: existing.pointsReserved,
            pointsCharged: existing.pointsCharged,
            errorCode: existing.errorCode,
            createdAt: existing.createdAt.toISOString(),
            startedAt: existing.startedAt?.toISOString() ?? null,
            finishedAt: existing.finishedAt?.toISOString() ?? null,
            results: assets.map((a) => ({ id: a.id, url: a.storageKey, favorite: a.favorite })),
          },
        }
      }
    }

    const need = BigInt(input.pointsReserved)
    if (!acc || acc.balance - acc.frozen < need) {
      return { ok: false as const, reason: "INSUFFICIENT_POINTS" as const }
    }

    // 成员月度额度校验（T18：超出成员月度 point_quota 拒绝生成 → 402）
    const withinQuota = await checkMemberMonthlyQuotaInTx(
      db,
      input.tenantId,
      input.userId,
      input.pointsReserved,
    )
    if (!withinQuota) {
      return { ok: false as const, reason: "INSUFFICIENT_POINTS" as const }
    }

    const nextFrozen = acc.frozen + need
    await db.creditAccount.update({
      where: { tenantId: input.tenantId },
      data: { frozen: nextFrozen },
    })

    const created = await db.task.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        workflowId: input.workflowId ?? null,
        stepId: input.stepId ?? null,
        routeId: input.routeId,
        modelId: input.modelId,
        prompt: input.prompt,
        aspectRatio: input.aspectRatio,
        imageSize: input.imageSize,
        generateCount: input.generateCount,
        refUrls: input.refUrls,
        templateId: input.templateId ?? null,
        status: "queued",
        pointsReserved: input.pointsReserved,
        pointsCharged: 0,
        idemKey: input.idemKey ?? null,
      },
    })

    return {
      ok: true as const,
      duplicate: false,
      availableAfter: Number(acc.balance - nextFrozen),
      task: {
        id: created.id,
        status: created.status,
        workflowId: created.workflowId,
        stepId: created.stepId,
        modelId: created.modelId,
        routeId: created.routeId,
        // 模板任务保存的是完整服务端指令，客户端任务信息须隐藏正文。
        prompt: created.templateId ? null : created.prompt,
        aspectRatio: created.aspectRatio,
        imageSize: created.imageSize,
        generateCount: created.generateCount,
        pointsReserved: created.pointsReserved,
        pointsCharged: created.pointsCharged,
        errorCode: created.errorCode,
        createdAt: created.createdAt.toISOString(),
        startedAt: null,
        finishedAt: null,
        results: [],
      },
    }
  }).catch((error: unknown) => {
    // RLS 隐藏其他租户的任务和冲突索引字段。任务主键由服务端生成，唯一业务键是 idemKey。
    if (input.idemKey && error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002" && error.meta?.modelName === "Task") {
      const target = error.meta.target
      if (target === null || (Array.isArray(target) && target.includes("idem_key"))) {
        return { ok: false as const, reason: "DUPLICATE_SUBMIT" as const }
      }
    }
    throw error
  })
}

/** 按租户与归属用户查询单条任务及其产物（GET /api/tasks/[id]） */
export async function getTaskWithAssets(
  tenantId: string,
  userId: string,
  taskId: string,
): Promise<TaskDetailDTO | null> {
  return withTenant(tenantId, async (db) => {
    const task = await db.task.findFirst({ where: { id: taskId, userId } })
    if (!task) return null
    const assets = await db.asset.findMany({
      where: { taskId: task.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, storageKey: true, favorite: true },
    })
    return {
      id: task.id,
      status: task.status,
      workflowId: task.workflowId,
      stepId: task.stepId,
      modelId: task.modelId,
      routeId: task.routeId,
      prompt: task.templateId ? null : task.prompt,
      aspectRatio: task.aspectRatio,
      imageSize: task.imageSize,
      generateCount: task.generateCount,
      pointsReserved: task.pointsReserved,
      pointsCharged: task.pointsCharged,
      errorCode: task.errorCode,
      createdAt: task.createdAt.toISOString(),
      startedAt: task.startedAt?.toISOString() ?? null,
      finishedAt: task.finishedAt?.toISOString() ?? null,
      results: assets.map((a) => ({ id: a.id, url: a.storageKey, favorite: a.favorite })),
    }
  })
}

/** 查询当前用户最近任务与产物（供 /api/bootstrap?view=generate|full 快照使用） */
export async function listRecentUserTasks(
  tenantId: string,
  userId: string,
  limit = 20,
): Promise<{ tasks: TaskDetailDTO[]; assets: TaskAssetDTO[] }> {
  return withTenant(tenantId, async (db) => {
    const tasks = await db.task.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: limit,
    })
    const taskIds = tasks.map((t) => t.id)
    const [taskAssets, recentAssets] = await Promise.all([
      taskIds.length
        ? db.asset.findMany({
            where: { taskId: { in: taskIds } },
            orderBy: { createdAt: "desc" },
            select: { id: true, taskId: true, storageKey: true, favorite: true, meta: true },
          })
        : Promise.resolve([]),
      db.asset.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: limit * 2,
        select: { id: true, taskId: true, storageKey: true, favorite: true, meta: true },
      }),
    ])

    const pickUrl = (storageKey: string, meta: unknown): string => {
      if (typeof meta === "object" && meta !== null && !Array.isArray(meta)) {
        const u = (meta as Record<string, unknown>).url
        if (typeof u === "string" && u.trim()) return u.trim()
      }
      return storageKey
    }

    const byTask = new Map<string, TaskAssetDTO[]>()
    for (const a of taskAssets) {
      if (!a.taskId) continue
      const list = byTask.get(a.taskId) ?? []
      list.push({ id: a.id, url: pickUrl(a.storageKey, a.meta), favorite: a.favorite })
      byTask.set(a.taskId, list)
    }

    return {
      tasks: tasks.map((t) => ({
        id: t.id,
        status: t.status,
        workflowId: t.workflowId,
        stepId: t.stepId,
        modelId: t.modelId,
        routeId: t.routeId,
        prompt: t.templateId ? null : t.prompt,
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
      assets: recentAssets.map((a) => ({
        id: a.id,
        url: pickUrl(a.storageKey, a.meta),
        favorite: a.favorite,
      })),
    }
  })
}
