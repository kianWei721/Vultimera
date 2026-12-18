import { PrismaClient } from "@prisma/client"

const TENANT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 租户隔离第二道防线（铁律 ③）：
 *   1) 校验 tenantId 为合法 UUID，杜绝 SQL 注入与空上下文
 *   2) SET LOCAL ROLE app_rw 切到无 SUPERUSER / 无 BYPASSRLS 的应用角色，强制触发 PostgreSQL RLS
 *   3) 参数化 SELECT set_config('app.tenant_id', $1, true) 注入当前事务租户上下文
 *
 * 如果未设 app.tenant_id（见 withAppRoleNoTenant），RLS fail-closed 返回 0 行，绝不串数据。
 */
export const prisma = new PrismaClient()

export async function withTenant<T>(
  tenantId: string,
  fn: (db: PrismaClient) => Promise<T>,
): Promise<T> {
  if (!TENANT_UUID_RE.test(tenantId)) {
    throw new Error("INVALID_TENANT_ID")
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE app_rw")
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
    return fn(tx as unknown as PrismaClient)
  })
}

/**
 * 以应用角色 app_rw 执行查询但不设置 app.tenant_id（供 T04 隔离测试验证 fail-closed 0 行）。
 */
export async function withAppRoleNoTenant<T>(
  fn: (db: PrismaClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE app_rw")
    await tx.$executeRaw`SELECT set_config('app.tenant_id', '', true)`
    return fn(tx as unknown as PrismaClient)
  })
}
