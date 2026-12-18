/**
 * 资产库领域纯逻辑：参数校验、文件夹分类、容量自动清理规划与 DTO 映射（T11）。
 */
import {
  ASSET_CATEGORY,
  ASSET_MESSAGE,
  AppError,
  DEFAULT_MAX_GENERATED_ASSETS,
  GENERATE_MESSAGE,
  UPLOAD_MESSAGE,
  type AssetFolderGroup,
  type AssetItemDTO,
} from "@moto/shared"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PERSONAL_CATEGORIES = Object.keys(ASSET_CATEGORY) as Array<keyof typeof ASSET_CATEGORY>

export type PersonalAssetCategory = keyof typeof ASSET_CATEGORY

export function isValidAssetUuid(id: string | undefined): id is string {
  return typeof id === "string" && UUID_RE.test(id)
}

export function resolveMaxGeneratedAssets(rawEnv = process.env.MAX_USER_GENERATED_ASSETS): number {
  const n = Number(rawEnv)
  if (Number.isInteger(n) && n > 0 && n <= 10_000) return n
  return DEFAULT_MAX_GENERATED_ASSETS
}

export interface AssetPatchInput {
  favorite?: boolean
  folder?: string
}

export function parseAssetPatchInput(raw: unknown): AssetPatchInput {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM", ASSET_MESSAGE.invalidPatch)
  }
  const obj = raw as Record<string, unknown>
  const out: AssetPatchInput = {}

  if ("favorite" in obj) {
    if (typeof obj.favorite !== "boolean") {
      throw new AppError("INVALID_PARAM", ASSET_MESSAGE.invalidPatch)
    }
    out.favorite = obj.favorite
  }

  if ("folder" in obj) {
    if (typeof obj.folder !== "string") {
      throw new AppError("INVALID_PARAM", ASSET_MESSAGE.invalidPatch)
    }
    const cleaned = obj.folder.trim().replace(/\\/g, "/")
    if (!cleaned || cleaned.length > 80 || cleaned.includes("..")) {
      throw new AppError("INVALID_PARAM", ASSET_MESSAGE.invalidPatch)
    }
    out.folder = cleaned.startsWith("/") ? cleaned : `/${cleaned}`
  }

  if (out.favorite === undefined && out.folder === undefined) {
    throw new AppError("INVALID_PARAM", ASSET_MESSAGE.invalidPatch)
  }
  return out
}

export interface PersonalReferenceCreateInput {
  category: PersonalAssetCategory
  assetId?: string
  url?: string
}

export function parsePersonalReferenceCreateInput(raw: unknown): PersonalReferenceCreateInput {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  const obj = raw as Record<string, unknown>
  const catRaw = typeof obj.category === "string" ? obj.category.trim() : ""
  if (!PERSONAL_CATEGORIES.includes(catRaw as PersonalAssetCategory)) {
    throw new AppError("INVALID_PARAM", ASSET_MESSAGE.invalidCategory)
  }

  let assetId: string | undefined
  if (obj.assetId !== undefined && obj.assetId !== null && obj.assetId !== "") {
    if (typeof obj.assetId !== "string" || !isValidAssetUuid(obj.assetId.trim())) {
      throw new AppError("INVALID_PARAM", UPLOAD_MESSAGE.assetNotFound)
    }
    assetId = obj.assetId.trim()
  }

  let url: string | undefined
  if (obj.url !== undefined && obj.url !== null && obj.url !== "") {
    if (typeof obj.url !== "string") {
      throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.invalidRefUrl)
    }
    const trimmed = obj.url.trim()
    const valid =
      trimmed.startsWith("/library/") ||
      trimmed.startsWith("/api/uploads/") ||
      trimmed.startsWith("http://") ||
      trimmed.startsWith("https://")
    if (!valid) throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.invalidRefUrl)
    url = trimmed
  }

  if (!assetId && !url) {
    throw new AppError("INVALID_PARAM", UPLOAD_MESSAGE.sourceRequired)
  }

  return { category: catRaw as PersonalAssetCategory, assetId, url }
}

/** 根据目录与来源将资产归类到前端四大文件夹维度 */
export function classifyAssetFolderGroup(
  folder: string,
  taskId: string | null,
): Exclude<AssetFolderGroup, "all"> | "generated" {
  if (folder.startsWith("/workflows/")) return "workflows"
  if (folder.startsWith("/store/")) return "store"
  if (folder.startsWith("/personal/") || (folder === "/uploads" && taskId === null)) {
    return "personal"
  }
  return "generated"
}

export function extractPersonalCategory(folder: string, meta: unknown): PersonalAssetCategory | null {
  if (folder.startsWith("/personal/")) {
    const seg = folder.slice("/personal/".length).split("/")[0]
    if (seg && PERSONAL_CATEGORIES.includes(seg as PersonalAssetCategory)) {
      return seg as PersonalAssetCategory
    }
  }
  if (typeof meta === "object" && meta !== null && !Array.isArray(meta)) {
    const c = (meta as Record<string, unknown>).category
    if (typeof c === "string" && PERSONAL_CATEGORIES.includes(c as PersonalAssetCategory)) {
      return c as PersonalAssetCategory
    }
  }
  return null
}

/**
 * 容量自动清理规划（PRD §4.4）：
 *   - 仅统计并清理生成图片（taskId !== null），不误删用户手动上传的个人素材与商城已购图
 *   - 按时间由新到旧保留前 maxGenerated 张，返回需要清理的最早资产 ID 列表
 */
export function planGeneratedAssetCleanup(
  items: readonly { id: string; taskId: string | null; createdAt: Date | string }[],
  maxGenerated: number,
): string[] {
  if (!Number.isInteger(maxGenerated) || maxGenerated <= 0) return []
  const generated = items.filter((item) => item.taskId !== null)
  if (generated.length <= maxGenerated) return []

  const sortedNewestFirst = [...generated].sort((a, b) => {
    const ta = new Date(a.createdAt).getTime()
    const tb = new Date(b.createdAt).getTime()
    if (tb !== ta) return tb - ta
    return b.id.localeCompare(a.id)
  })
  return sortedNewestFirst.slice(maxGenerated).map((x) => x.id)
}

export interface RawAssetRow {
  id: string
  taskId: string | null
  folder: string
  storageKey: string
  width: number | null
  height: number | null
  bytes: bigint | number | null
  favorite: boolean
  meta: unknown
  createdAt: Date
}

export function toAssetItemDTO(row: RawAssetRow): AssetItemDTO {
  const meta =
    typeof row.meta === "object" && row.meta !== null && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {}
  const url =
    typeof meta.url === "string" && meta.url.trim() ? meta.url.trim() : row.storageKey

  return {
    id: row.id,
    taskId: row.taskId,
    folder: row.folder,
    url,
    favorite: row.favorite,
    width: row.width,
    height: row.height,
    bytes: row.bytes === null ? null : Number(row.bytes),
    workflowId: typeof meta.workflowId === "string" ? meta.workflowId : null,
    stepId: typeof meta.stepId === "string" ? meta.stepId : null,
    workflowRunId: typeof meta.workflowRunId === "string" ? meta.workflowRunId : null,
    category: extractPersonalCategory(row.folder, row.meta),
    createdAt: row.createdAt.toISOString(),
  }
}
