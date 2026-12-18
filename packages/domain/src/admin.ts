/**
 * 管理后台领域参数校验（T16）。
 */
import { ADMIN_MESSAGE, AppError, type ImageSize } from "@moto/shared"

export interface AdminUserListInput {
  page: number
  pageSize: number
  search?: string
  status?: "active" | "disabled"
}

export interface AdminUserUpdateInput {
  status?: "active" | "disabled"
  permanentAccess?: boolean
  accessCardPurchased?: boolean
  membershipPlanId?: string
  pointsDelta?: number
  adjustMemo?: string
}

export interface AdminRouteUpdateInput {
  routeId: string
  pricePoints: number
  priceOverride: Record<ImageSize, number>
  enabled?: boolean
}

export interface AdminAnnouncementCreateInput {
  title: string
  content: string
  active: boolean
}

function asRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  return raw as Record<string, unknown>
}

/** 校验用户分页参数（page ≥ 1，pageSize 上限 100） */
export function parseAdminUserListInput(raw: unknown): AdminUserListInput {
  const obj = raw === undefined || raw === null ? {} : asRecord(raw)

  const page = obj.page === undefined || obj.page === "" ? 1 : Number(obj.page)
  const pageSize = obj.pageSize === undefined || obj.pageSize === "" ? 20 : Number(obj.pageSize)
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw new AppError("INVALID_PARAM", ADMIN_MESSAGE.invalidPage)
  }

  let status: "active" | "disabled" | undefined
  if (obj.status !== undefined && obj.status !== null && obj.status !== "") {
    if (obj.status !== "active" && obj.status !== "disabled") {
      throw new AppError("INVALID_PARAM", ADMIN_MESSAGE.invalidUserStatus)
    }
    status = obj.status
  }

  const search =
    typeof obj.search === "string" && obj.search.trim()
      ? obj.search.trim().slice(0, 80)
      : undefined

  return { page, pageSize, search, status }
}

export function parseAdminUserUpdateInput(raw: unknown): AdminUserUpdateInput {
  const obj = asRecord(raw)
  const out: AdminUserUpdateInput = {}

  if ("status" in obj) {
    if (obj.status !== "active" && obj.status !== "disabled") {
      throw new AppError("INVALID_PARAM", ADMIN_MESSAGE.invalidUserStatus)
    }
    out.status = obj.status
  }
  if ("permanentAccess" in obj) {
    if (typeof obj.permanentAccess !== "boolean") throw new AppError("INVALID_PARAM")
    out.permanentAccess = obj.permanentAccess
  }
  if ("accessCardPurchased" in obj) {
    if (typeof obj.accessCardPurchased !== "boolean") throw new AppError("INVALID_PARAM")
    out.accessCardPurchased = obj.accessCardPurchased
  }
  if ("membershipPlanId" in obj) {
    if (typeof obj.membershipPlanId !== "string" || !obj.membershipPlanId.trim()) {
      throw new AppError("INVALID_PARAM")
    }
    out.membershipPlanId = obj.membershipPlanId.trim().slice(0, 40)
  }
  if ("pointsDelta" in obj) {
    const delta = obj.pointsDelta
    if (
      typeof delta !== "number" ||
      !Number.isInteger(delta) ||
      delta === 0 ||
      Math.abs(delta) > 1_000_000
    ) {
      throw new AppError("INVALID_PARAM", ADMIN_MESSAGE.invalidPointsDelta)
    }
    out.pointsDelta = delta
    out.adjustMemo =
      typeof obj.adjustMemo === "string" && obj.adjustMemo.trim()
        ? obj.adjustMemo.trim().slice(0, 120)
        : "admin_adjust"
  }

  if (Object.keys(out).length === 0) throw new AppError("INVALID_PARAM")
  return out
}

function parseNonNegInt(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 100_000) {
    throw new AppError("INVALID_PARAM", ADMIN_MESSAGE.invalidPrice)
  }
  return raw
}

export function parseAdminRouteUpdateInput(raw: unknown): AdminRouteUpdateInput {
  const obj = asRecord(raw)
  const routeId = typeof obj.routeId === "string" ? obj.routeId.trim() : ""
  if (!routeId || routeId.length > 80) throw new AppError("INVALID_PARAM")

  const pricePoints = parseNonNegInt(obj.pricePoints)
  const po =
    typeof obj.priceOverride === "object" && obj.priceOverride !== null && !Array.isArray(obj.priceOverride)
      ? (obj.priceOverride as Record<string, unknown>)
      : {}

  const priceOverride: Record<ImageSize, number> = {
    "1K": po["1K"] !== undefined ? parseNonNegInt(po["1K"]) : pricePoints,
    "2K": po["2K"] !== undefined ? parseNonNegInt(po["2K"]) : pricePoints,
    "4K": po["4K"] !== undefined ? parseNonNegInt(po["4K"]) : pricePoints,
  }

  let enabled: boolean | undefined
  if ("enabled" in obj) {
    if (typeof obj.enabled !== "boolean") throw new AppError("INVALID_PARAM")
    enabled = obj.enabled
  }

  return { routeId, pricePoints, priceOverride, enabled }
}

export function parseAdminAnnouncementInput(raw: unknown): AdminAnnouncementCreateInput {
  const obj = asRecord(raw)
  const title = typeof obj.title === "string" ? obj.title.trim() : ""
  if (!title || title.length > 120) {
    throw new AppError("INVALID_PARAM", ADMIN_MESSAGE.announcementTitleRequired)
  }
  const content = typeof obj.content === "string" ? obj.content.trim() : ""
  if (!content || content.length > 4000) {
    throw new AppError("INVALID_PARAM", ADMIN_MESSAGE.announcementContentRequired)
  }
  return {
    title,
    content,
    active: typeof obj.active === "boolean" ? obj.active : true,
  }
}
