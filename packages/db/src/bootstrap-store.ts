/**
 * /api/bootstrap 数据库只读查询（T04）。
 *
 * 安全红线：
 *   - 只查询全局公开元数据表（model_routes、系统 workflows/workflow_steps）
 *   - 显式白名单 select，从数据库层就物理隔离：
 *       1) 不查 model_routes.cost_per_image
 *       2) 不查 workflow_steps.server_prompt / instruction / scene_candidates / pose_candidates
 */
import { prisma } from "./client"

export interface PublicModelRouteRow {
  id: string
  modelId: string
  label: string
  capabilities: unknown
  pricePoints: number
  priceOverride: unknown
}

/** 从 model_routes 读取启用的对外线路（显式不查 costPerImage） */
export async function listPublicModelRoutes(): Promise<PublicModelRouteRow[]> {
  return prisma.modelRoute.findMany({
    where: { enabled: true },
    select: {
      id: true,
      modelId: true,
      label: true,
      capabilities: true,
      pricePoints: true,
      priceOverride: true,
    },
    orderBy: { id: "asc" },
  })
}

/** 读取已发布的系统工作流与步骤公开元数据（显式不查服务端提示词列） */
export async function listPublicSystemWorkflows() {
  return prisma.workflow.findMany({
    where: { tenantId: null, status: "published" },
    orderBy: [{ sortWeight: "desc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      subtitle: true,
      summary: true,
      coverImage: true,
      demoVideo: true,
      sortWeight: true,
      unlockPricePoints: true,
      steps: {
        orderBy: { seq: "asc" },
        select: {
          id: true,
          seq: true,
          sequenceLabel: true,
          title: true,
          summary: true,
          visiblePrompt: true,
          hasServerPrompt: true,
          allowUserPromptInput: true,
          stepKind: true,
          modelId: true,
          modelRouteId: true,
          aspectRatio: true,
          imageSize: true,
          generateCount: true,
          dependsOn: true,
          qualityLabel: true,
        },
      },
    },
  })
}
