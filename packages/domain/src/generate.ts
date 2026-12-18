/**
 * 单次生成任务（/api/generate）业务规则（纯函数，T05）。
 *
 * 严格校验顺序（铁律 ⑧）：参数 → 鉴权 → 权限 → 积分。
 */
import type { ImageSize, PublicModelOption, PublicModelRoute } from "@moto/shared"

export interface GenerateAccessFlags {
  role: string
  permanentAccess: boolean
  accessCardPurchased: boolean
  membershipPlanId: string
}

/**
 * 权限判定：管理员、永久权限、权限卡或有效会员均可使用生成功能。
 */
export function hasGenerateAccess(flags: GenerateAccessFlags): boolean {
  if (flags.role === "admin") return true
  if (flags.permanentAccess) return true
  if (flags.accessCardPurchased) return true
  if (flags.membershipPlanId && flags.membershipPlanId !== "none") return true
  return false
}

export function resolveGenerateRoute(
  catalog: readonly PublicModelOption[],
  modelId: string,
  routeId: string,
): { model: PublicModelOption; route: PublicModelRoute } | null {
  const model = catalog.find((m) => m.id === modelId)
  if (!model) return null
  const route = model.routes.find((r) => r.id === routeId)
  if (!route) return null
  return { model, route }
}

export function calculateGeneratePoints(
  route: Pick<PublicModelRoute, "pricePoints" | "priceOverride">,
  imageSize: ImageSize,
  generateCount: number,
): number {
  const unit = route.priceOverride[imageSize] ?? route.pricePoints
  return Math.max(0, Math.round(unit) * Math.max(1, Math.trunc(generateCount)))
}
