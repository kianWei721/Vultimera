import { randomBytes, randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { withTenant } from "./client"
import { creditAccountBalanceInTx } from "./credit-store"

const publishedCatalog = { tenantId: null, status: "published" }
type Identity = { tenantId: string; userId: string }
type BatchInput = {
  kind: "points" | "workflow"
  count: number
  value: number
  workflowIds: string[]
  maxUses: number
  expiresAt: Date | null
}

async function arePublishedWorkflows(db: Prisma.TransactionClient, ids: string[]) {
  return ids.length > 0 && await db.workflow.count({
    where: { ...publishedCatalog, id: { in: ids } },
  }) === ids.length
}

export function createCdkeyBatch(tenantId: string, input: BatchInput) {
  return withTenant(tenantId, async (db) => {
    if (input.kind === "workflow" && !await arePublishedWorkflows(db, input.workflowIds)) return null
    const batchId = randomUUID()
    const { count, ...configuration } = input
    await db.cdkey.createMany({
      data: Array.from({ length: count }, () => ({
        ...configuration,
        batchId,
        code: randomBytes(16).toString("hex").toUpperCase(),
      })),
    })
    return batchId
  })
}

export function listAdminCdkeys(tenantId: string, batchId?: string) {
  return withTenant(tenantId, (db) => db.cdkey.findMany({
    where: batchId ? { batchId } : {},
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: batchId ? undefined : 100,
  }))
}

export function listAdminCdkeyBatches(tenantId: string) {
  return withTenant(tenantId, async (db) => {
    const batches = await db.cdkey.groupBy({
      by: ["batchId"],
      _max: { createdAt: true },
      orderBy: [{ _max: { createdAt: "desc" } }, { batchId: "desc" }],
    })
    return batches.map(({ batchId }) => batchId)
  })
}

export function revokeCdkey(tenantId: string, id: string) {
  return withTenant(tenantId, async (db) => {
    await db.cdkey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } })
    return db.cdkey.findUnique({ where: { id } })
  })
}

export async function redeemCdkey(identity: Identity, code: string) {
  try {
    return await withTenant(identity.tenantId, async (db) => {
      // 全平台共享兑换码额度。作废和所有兑换争用同一行锁。
      const [locked] = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM cdkeys WHERE code = ${code} FOR UPDATE
      `
      if (!locked) throw new Error("NOT_FOUND")
      const key = await db.cdkey.findUniqueOrThrow({ where: { id: locked.id } })
      // 唯一约束先识别重复提交。后续任一校验失败均回滚本条记录。
      const redemption = await db.cdkeyRedemption.create({
        data: { ...identity, cdkeyId: key.id },
        select: { id: true },
      })
      if (key.revokedAt || (key.expiresAt && key.expiresAt <= new Date()) || key.usedCount >= key.maxUses) {
        throw new Error("CDKEY_UNAVAILABLE")
      }

      if (key.kind === "points") {
        if (key.value <= 0) throw new Error("CDKEY_UNAVAILABLE")
        const credit = await creditAccountBalanceInTx(db, {
          ...identity,
          kind: "grant",
          points: key.value,
          idemKey: `cdkey:${key.code}:${identity.userId}`,
          refType: "cdkey",
          refId: key.id,
        })
        if (credit.duplicate) throw new Error("CDKEY_USED")
        await db.cdkey.update({ where: { id: key.id }, data: { usedCount: { increment: 1 } } })
        return { kind: "points" as const, value: key.value, granted: key.value }
      }

      const workflowIds = [...new Set(key.workflowIds)].sort()
      if (key.kind !== "workflow" || !workflowIds.length) {
        throw new Error("CDKEY_UNAVAILABLE")
      }
      // 防止验证通过后、授权写入前被管理员取消发布或删除。
      const published = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM workflows
        WHERE tenant_id IS NULL AND status = 'published' AND id IN (${Prisma.join(workflowIds)})
        ORDER BY id FOR SHARE
      `
      if (published.length !== workflowIds.length) throw new Error("CDKEY_UNAVAILABLE")
      const granted = await db.workflowGrant.createManyAndReturn({
        data: workflowIds.map((workflowId) => ({ ...identity, workflowId, redemptionId: redemption.id })),
        skipDuplicates: true,
        select: { workflowId: true },
      })
      if (!granted.length) throw new Error("CDKEY_WORKFLOWS_ALREADY_GRANTED")
      await db.cdkey.update({ where: { id: key.id }, data: { usedCount: { increment: 1 } } })
      return { kind: "workflow" as const, value: key.value, granted: granted.map(({ workflowId }) => workflowId).sort() }
    })
  } catch (error) {
    // 全局唯一键还能识别 RLS 隐藏的历史租户记录。
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new Error("CDKEY_USED")
    }
    throw error
  }
}

export function listGrantedWorkflowIds(identity: Identity) {
  return withTenant(identity.tenantId, async (db) => {
    const grants = await db.workflowGrant.findMany({
      where: { ...identity, workflow: publishedCatalog },
      select: { workflowId: true },
    })
    return grants.map(({ workflowId }) => workflowId)
  })
}

export function hasWorkflowGrant(identity: Identity, workflowId: string) {
  return withTenant(identity.tenantId, async (db) => Boolean(await db.workflowGrant.findFirst({
    where: { ...identity, workflowId, workflow: publishedCatalog },
    select: { workflowId: true },
  })))
}
