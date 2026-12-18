/**
 * 线路健康度与生成成本核算存储服务（T21，铺垫 T25 毛利报表）。
 *
 * 铁律 ③：generation_costs 为强制 RLS 表，读写一律走 withTenant(tenantId, ...)。
 * model_providers 为全局线路配置表，用于记录各供应商健康分。
 */
import { prisma, withTenant } from "./client"

const DEFAULT_PROVIDERS = [
  {
    id: "ark",
    label: "火山方舟 Ark",
    kind: "cn",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    authType: "bearer",
  },
  {
    id: "dashscope",
    label: "阿里云通义万相 DashScope",
    kind: "cn",
    baseUrl: "https://dashscope.aliyuncs.com",
    authType: "bearer",
  },
  {
    id: "kling",
    label: "快手可灵 Kling",
    kind: "cn",
    baseUrl: "https://api-beijing.klingai.com",
    authType: "jwt_hs256",
  },
  {
    id: "hunyuan",
    label: "腾讯混元 Hunyuan",
    kind: "cn",
    baseUrl: "https://api.hunyuan.cloud.tencent.com/v1",
    authType: "bearer",
  },
  {
    id: "relay",
    label: "中转兜底线路",
    kind: "relay",
    baseUrl: "https://relay.invalid/v1",
    authType: "bearer",
  },
] as const

/** 幂等灌入国产四家 + 中转线路元数据 */
export async function ensureCnModelProviders(): Promise<void> {
  for (const p of DEFAULT_PROVIDERS) {
    await prisma.modelProvider.upsert({
      where: { id: p.id },
      create: {
        id: p.id,
        label: p.label,
        kind: p.kind,
        baseUrl: p.baseUrl,
        authType: p.authType,
        enabled: true,
        healthScore: 100,
      },
      update: {},
    })
  }
}

/** 回写线路健康分（0–100，熔断置 0，成功恢复 100） */
export async function updateProviderHealthScore(
  providerId: string,
  healthScore: number,
): Promise<void> {
  const clamped = Math.max(0, Math.min(100, Math.round(healthScore)))
  await prisma.modelProvider
    .updateMany({
      where: { id: providerId },
      data: { healthScore: clamped },
    })
    .catch(() => {})
}

export interface GenerationCostRow {
  id: string
  taskId: string
  providerId: string
  modelId: string
  imageSize: string | null
  images: number
  costCny: number
  sellPoints: number
  marginPoints: number
  latencyMs: number | null
  createdAt: string
}

/** 查询当前租户最近的生成成本与毛利流水（严格 withTenant + RLS） */
export async function listTenantGenerationCosts(
  tenantId: string,
  limit = 100,
): Promise<GenerationCostRow[]> {
  return withTenant(tenantId, async (db) => {
    const rows = await db.generationCost.findMany({
      where: { tenantId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
    })
    return rows.map((r) => ({
      id: r.id.toString(),
      taskId: r.taskId,
      providerId: r.providerId,
      modelId: r.modelId,
      imageSize: r.imageSize,
      images: r.images,
      costCny: Number(r.costCny),
      sellPoints: r.sellPoints,
      marginPoints: r.marginPoints,
      latencyMs: r.latencyMs,
      createdAt: r.createdAt.toISOString(),
    }))
  })
}
