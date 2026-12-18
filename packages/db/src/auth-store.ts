/**
 * 身份与会话的数据访问（T02）。
 *
 * users / sessions 是全局表（不挂租户 RLS，见 migrations/sql/0002_rls.sql 末尾注释），
 * 登录发生在「还不知道租户」之前，因此这里直接用 prisma；凡是租户表一律走 withTenant。
 */
import { prisma, withTenant } from "./client"

export interface IdentityRow {
  id: string
  email: string | null
  phone: string | null
  nickname: string | null
  role: string
  status: string
  permanentAccess: boolean
  accessCardPurchased: boolean
  membershipPlanId: string
}

export interface LoginCandidate extends IdentityRow {
  passwordHash: string | null
}

export interface StoredSession {
  id: string
  expiresAt: Date
  revokedAt: Date | null
  revokeReason: string | null
  user: IdentityRow
}

const identitySelect = {
  id: true,
  email: true,
  phone: true,
  nickname: true,
  role: true,
  status: true,
  permanentAccess: true,
  accessCardPurchased: true,
  membershipPlanId: true,
} as const

export async function findLoginCandidate(
  where: { email: string } | { phone: string },
): Promise<LoginCandidate | null> {
  return prisma.user.findUnique({ where, select: { ...identitySelect, passwordHash: true } })
}

/**
 * 开新会话并踢掉该用户所有旧会话（多端互踢）。
 * 先 FOR UPDATE 锁住用户行，保证并发登录时「吊销旧的 + 写新的」串行，任意时刻至多一条有效会话。
 */
export async function openExclusiveSession(input: {
  userId: string
  verified?: { passwordHash: string; role: string; contact: { email: string } | { phone: string } }
  tokenHash: string
  clientKind: string
  expiresAt: Date
  now: Date
}): Promise<{ sessionId: string; supersededCount: number }> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${input.userId}::uuid FOR UPDATE`
    // 密码在事务外校验。等锁期间若发生重置、改绑或停用，不得再签发旧凭证的会话。
    if (input.verified) {
      const { contact, passwordHash, role } = input.verified
      const current = await tx.user.findFirst({
        where: { id: input.userId, ...contact, status: "active", role, passwordHash },
        select: { id: true },
      })
      if (!current) throw new Error("INVALID_CREDENTIALS")
    }
    const { count } = await tx.session.updateMany({
      where: { userId: input.userId, revokedAt: null },
      data: { revokedAt: input.now, revokeReason: "superseded" },
    })
    const created = await tx.session.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        clientKind: input.clientKind,
        createdAt: input.now,
        expiresAt: input.expiresAt,
      },
      select: { id: true },
    })
    await tx.user.update({ where: { id: input.userId }, data: { lastLoginAt: input.now } })
    return { sessionId: created.id, supersededCount: count }
  })
}

/** 条件更新与登录签发互斥。重置仅对仍绑定原联系方式和密码的普通账号有效。 */
export async function resetPasswordAndRevokeSessions(input: {
  userId: string
  contact: { email: string } | { phone: string }
  previousHash: string
  passwordHash: string
}): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const changed = await tx.user.updateMany({
      where: {
        id: input.userId, ...input.contact, status: "active", role: "user", passwordHash: input.previousHash,
      },
      data: { passwordHash: input.passwordHash },
    })
    if (changed.count !== 1) return false
    await tx.session.updateMany({
      where: { userId: input.userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: "logged_out" },
    })
    return true
  })
}

export async function findSessionByTokenHash(tokenHash: string): Promise<StoredSession | null> {
  return prisma.session.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      revokeReason: true,
      user: { select: identitySelect },
    },
  })
}

/** 只吊销仍有效的会话；已吊销的保持原因不变（superseded 不会被 logout 覆盖） */
export async function revokeSession(
  sessionId: string,
  reason: "superseded" | "logged_out",
  now: Date,
): Promise<boolean> {
  const { count } = await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: now, revokeReason: reason },
  })
  return count > 0
}

function isUniqueConstraintError(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "P2002"
}

/**
 * 原子注册账号并创建首个会话（T03）。
 * 依赖数据库 email / phone 唯一约束，并发重复注册稳定返回 conflict: true（由上层转 409）。
 */
export async function registerUserWithSession(input: {
  contact: { email: string } | { phone: string }
  passwordHash: string
  nickname: string
  tokenHash: string
  clientKind: string
  expiresAt: Date
  now: Date
}): Promise<{ conflict: true } | { conflict: false; user: IdentityRow; sessionId: string }> {
  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: "email" in input.contact ? input.contact.email : null,
          phone: "phone" in input.contact ? input.contact.phone : null,
          passwordHash: input.passwordHash,
          nickname: input.nickname,
          role: "user",
          status: "active",
          lastLoginAt: input.now,
        },
        select: identitySelect,
      })
      const session = await tx.session.create({
        data: {
          userId: user.id,
          tokenHash: input.tokenHash,
          clientKind: input.clientKind,
          createdAt: input.now,
          expiresAt: input.expiresAt,
        },
        select: { id: true },
      })
      return { conflict: false as const, user, sessionId: session.id }
    })
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return { conflict: true }
    }
    throw err
  }
}

export interface UserWorkspaceContext {
  tenantId: string
  tenantRole: "tenant_owner" | "tenant_admin" | "designer" | "viewer" | "platform_owner"
  balance: bigint
  frozen: bigint
  availablePoints: number
}

const VALID_TENANT_ROLES = new Set<UserWorkspaceContext["tenantRole"]>([
  "platform_owner",
  "tenant_owner",
  "tenant_admin",
  "designer",
  "viewer",
])

function normalizeTenantRole(raw: string | null | undefined): UserWorkspaceContext["tenantRole"] {
  if (raw && VALID_TENANT_ROLES.has(raw as UserWorkspaceContext["tenantRole"])) {
    return raw as UserWorkspaceContext["tenantRole"]
  }
  return "designer"
}

/**
 * 为已认证用户确保个人工作空间租户与积分账户（T05）。
 * tenants 为全局表，tenant_members / credit_accounts 严格走 withTenant 满足 RLS。
 */
export async function ensurePersonalWorkspace(
  userId: string,
  nickname?: string | null,
): Promise<UserWorkspaceContext> {
  const slug = `user-${userId}`
  const tenant = await prisma.tenant.upsert({
    where: { slug },
    update: {},
    create: {
      id: userId,
      slug,
      name: nickname?.trim() || "个人工作台",
      plan: "basic",
      status: "active",
    },
    select: { id: true },
  })

  return withTenant(tenant.id, async (db) => {
    const member = await db.tenantMember.upsert({
      where: { tenantId_userId: { tenantId: tenant.id, userId } },
      update: {},
      create: { tenantId: tenant.id, userId, role: "tenant_owner" },
      select: { role: true },
    })

    const account = await db.creditAccount.upsert({
      where: { tenantId: tenant.id },
      update: {},
      create: { tenantId: tenant.id, balance: 0n, frozen: 0n },
      select: { balance: true, frozen: true },
    })

    const available = account.balance > account.frozen ? account.balance - account.frozen : 0n
    return {
      tenantId: tenant.id,
      tenantRole: normalizeTenantRole(member.role),
      balance: account.balance,
      frozen: account.frozen,
      availablePoints: Number(available),
    }
  })
}

/**
 * 解析当前用户的活跃工作空间与机构角色（T18 多组织切换）：
 *   1) 若请求显式指定 preferredTenantId（cookie / header）且用户是该机构成员，则切换到该机构
 *   2) 否则若用户已加入协作机构（tenantId !== userId），优先进入最近加入的机构
 *   3) 否则回落到个人工作空间（ensurePersonalWorkspace）
 * 选中租户后，角色与余额严格经 withTenant(targetTenantId) 在 app_rw + RLS 下读取。
 */
export async function resolveUserWorkspace(
  userId: string,
  nickname?: string | null,
  preferredTenantId?: string | null,
): Promise<UserWorkspaceContext> {
  const memberships = await prisma.tenantMember.findMany({
    where: { userId },
    orderBy: { joinedAt: "desc" },
    select: { tenantId: true, role: true },
  })

  let targetTenantId: string | null = null
  if (preferredTenantId) {
    const hit = memberships.find((m) => m.tenantId.toLowerCase() === preferredTenantId.toLowerCase())
    if (hit) targetTenantId = hit.tenantId
  }
  if (!targetTenantId) {
    const orgMember = memberships.find((m) => m.tenantId !== userId)
    if (orgMember) targetTenantId = orgMember.tenantId
  }

  if (!targetTenantId) {
    return ensurePersonalWorkspace(userId, nickname)
  }

  return withTenant(targetTenantId, async (db) => {
    const member = await db.tenantMember.findFirst({
      where: { tenantId: targetTenantId, userId },
      select: { role: true },
    })
    if (!member) {
      return ensurePersonalWorkspace(userId, nickname)
    }
    const account = await db.creditAccount.upsert({
      where: { tenantId: targetTenantId },
      update: {},
      create: { tenantId: targetTenantId, balance: 0n, frozen: 0n },
      select: { balance: true, frozen: true },
    })
    const available = account.balance > account.frozen ? account.balance - account.frozen : 0n
    return {
      tenantId: targetTenantId,
      tenantRole: normalizeTenantRole(member.role),
      balance: account.balance,
      frozen: account.frozen,
      availablePoints: Number(available),
    }
  })
}
