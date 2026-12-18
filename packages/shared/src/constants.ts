/**
 * 业务常量。全部来自实测，改动需同步 PRD。
 */

/** 10 积分 = 1 元 */
export const POINTS_PER_CNY = 10
export const DEFAULT_IMAGE_POINTS = 20
export const DEFAULT_VIDEO_POINTS = 120

export const ASPECT_RATIOS = [
  "1:1", "9:16", "16:9", "3:4", "4:3", "2:3", "3:2", "5:4", "4:5", "21:9",
] as const
export type AspectRatio = (typeof ASPECT_RATIOS)[number]

/** 短边像素 */
export const IMAGE_SIZES = { "1K": 1024, "2K": 1536, "4K": 2160 } as const
export type ImageSize = keyof typeof IMAGE_SIZES

/** 单张上传上限 15MB（实测文案：单张图片不能超过 15M） */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024

/** 允许上传的图片 MIME 白名单（T10） */
export const ALLOWED_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number]

/** 每个账号默认保留最近生成的图片上限（T11，可通过 MAX_USER_GENERATED_ASSETS 环境变量覆写） */
export const DEFAULT_MAX_GENERATED_ASSETS = 200

/** 资产库文件夹维度（PRD §4.4） */
export const ASSET_FOLDER_GROUPS = ["all", "workflows", "store", "personal"] as const
export type AssetFolderGroup = (typeof ASSET_FOLDER_GROUPS)[number]

export const STORE_CATEGORY_IDS = ["nose", "eyes", "lifting", "neck", "chin", "forehead", "brow", "body"] as const
export type StoreCategoryId = (typeof STORE_CATEGORY_IDS)[number]
export const STORE_TIERS = ["base", "pro"] as const
export type StoreTier = (typeof STORE_TIERS)[number]
export const DEFAULT_STORE_BASE_POINTS = 298

/** 置顶上限 */
export const MAX_PINNED_WORKFLOWS = 6

/** 会话 cookie 名与有效期（HttpOnly Cookie 会话，非 JWT） */
export const SESSION_COOKIE_NAME = "moto_session"
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

/** 登录和找回密码共用有效期、重发间隔和尝试次数。仅改密签发短时凭证。 */
export const RECOVERY_CODE_TTL = 300
export const RECOVERY_GRANT_TTL = 300
export const RECOVERY_COOLDOWN = 60
export const RECOVERY_ATTEMPTS = 5

/**
 * GET /api/auth/session 的 reason 枚举。
 * PRD §4.1：五态 superseded / expired / disabled / missing_cookie / invalid（前端文案表）
 *          + 接口签名里的 logged_out（cookie 对应的会话已主动退出）
 */
export const SESSION_INVALID_REASONS = [
  "missing_cookie",
  "invalid",
  "expired",
  "superseded",
  "disabled",
  "logged_out",
] as const
export type SessionInvalidReason = (typeof SESSION_INVALID_REASONS)[number]

/** sessions.revoke_reason 的取值 */
export const SESSION_REVOKE_REASONS = ["superseded", "logged_out"] as const
export type SessionRevokeReason = (typeof SESSION_REVOKE_REASONS)[number]

export const CLIENT_KINDS = ["desktop", "mobile"] as const
export type ClientKind = (typeof CLIENT_KINDS)[number]

/** 图形验证码与登录防爆破参数（T03） */
export const CAPTCHA_LENGTH = 4
export const CAPTCHA_TTL_SECONDS = 300
export const PASSWORD_MIN_LENGTH = 6
export const AUTH_RATE_LIMIT_MAX_ATTEMPTS = 5
export const AUTH_RATE_LIMIT_WINDOW_SECONDS = 60

/** /api/bootstrap 视图枚举（T04） */
export const BOOTSTRAP_VIEWS = ["generate", "assets", "minimal", "full"] as const
export type BootstrapView = (typeof BOOTSTRAP_VIEWS)[number]

export const DEFAULT_MODEL_ID = "gemini-nano-banana-2"
export const DEFAULT_ASPECT_RATIO: AspectRatio = "16:9"
export const DEFAULT_IMAGE_SIZE: ImageSize = "2K"
export const MAX_GENERATE_COUNT = 4

/** 队列与熔断/重试常量（T06） */
export const GENERATION_QUEUE_NAME = "generation"
export const WORKER_RETRY_ATTEMPTS = 3
export const WORKER_RETRY_BACKOFF_MS = 2_000
export const CIRCUIT_BREAKER_THRESHOLD = 3
export const CIRCUIT_BREAKER_COOLDOWN_MS = 60_000
export const TASK_MIN_TIMEOUT_MS = 360_000

/** 公开尺寸选项表（供前端选择器直接渲染） */
export const IMAGE_SIZE_OPTIONS = [
  { id: "1K" as const, label: "1K", shortSide: IMAGE_SIZES["1K"] },
  { id: "2K" as const, label: "2K", shortSide: IMAGE_SIZES["2K"] },
  { id: "4K" as const, label: "4K", shortSide: IMAGE_SIZES["4K"] },
] as const

/**
 * 公开模型与线路常量表（来源：PRD §1.2）。
 * 安全红线：绝不包含上游采购成本 costPerImage / provider 密钥。
 */
export interface PublicModelRoute {
  id: string
  label: string
  pricePoints: number
  priceOverride: Record<ImageSize, number>
  maxRef: number
}

export interface PublicModelOption {
  id: string
  label: string
  defaultAspectRatio: AspectRatio
  defaultImageSize: ImageSize
  routes: readonly PublicModelRoute[]
}

export const DEFAULT_MODEL_CATALOG: readonly PublicModelOption[] = [
  {
    id: "gpt-image-2",
    label: "推理模型(特价)",
    defaultAspectRatio: "16:9",
    defaultImageSize: "2K",
    routes: [
      {
        id: "reasoning-special-main",
        label: "推理模型(特价)",
        pricePoints: 12,
        priceOverride: { "1K": 12, "2K": 12, "4K": 12 },
        maxRef: 4,
      },
    ],
  },
  {
    id: "gpt-image-2-full",
    label: "推理模型Pro",
    defaultAspectRatio: "16:9",
    defaultImageSize: "2K",
    routes: [
      {
        id: "reasoning-pro-main",
        label: "推理模型Pro",
        pricePoints: 15,
        priceOverride: { "1K": 15, "2K": 15, "4K": 30 },
        maxRef: 4,
      },
    ],
  },
  {
    id: "gemini-nano-banana-2",
    label: "影像模型",
    defaultAspectRatio: "16:9",
    defaultImageSize: "2K",
    routes: [
      {
        id: "beauty-main",
        label: "影像模型",
        pricePoints: 16,
        priceOverride: { "1K": 16, "2K": 16, "4K": 22 },
        maxRef: 6,
      },
    ],
  },
  {
    id: "gemini-nano-banana-2-low",
    label: "影像模型Pro",
    defaultAspectRatio: "16:9",
    defaultImageSize: "2K",
    routes: [
      {
        id: "beauty-pro-main",
        label: "影像模型Pro",
        pricePoints: 16,
        priceOverride: { "1K": 16, "2K": 16, "4K": 30 },
        maxRef: 6,
      },
    ],
  },
] as const

/** 生成任务的 7 个状态 */
export const TASK_STATUS = [
  "queued",            // 排队中：等待生成通道
  "preparing",         // 正在准备参考图：客户端压图
  "submitting",        // 正在提交模型
  "running",           // 生成中
  "saving",            // 正在保存资产
  "downloadingResult", // 正在下载结果
  "finished",          // 完成
] as const
export const TASK_TERMINAL = ["finished", "failed", "timeout"] as const
export type TaskStatus = (typeof TASK_STATUS)[number] | "failed" | "timeout"

/** 工作流步骤状态机 */
export const STEP_STATUS = ["locked", "ready", "running", "awaiting_confirm", "confirmed"] as const
export type StepStatus = (typeof STEP_STATUS)[number]

/** 工作流状态与步骤/输入槽枚举（T08） */
export const WORKFLOW_STATUSES = ["published", "draft", "coming_soon", "archived"] as const
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number]

export const WORKFLOW_STEP_KINDS = ["generate", "manual"] as const
export type WorkflowStepKind = (typeof WORKFLOW_STEP_KINDS)[number]

export const INPUT_SLOT_SOURCE_MODES = ["user-upload", "asset-library", "both"] as const
export type InputSlotSourceMode = (typeof INPUT_SLOT_SOURCE_MODES)[number]

/** 素材分类（实测） */
export const ASSET_CATEGORY = {
  portrait: "我的形象",
  outfit: "我的服装",
  scene: "我的场景",
} as const

/** 充值套餐（实测，赠送比例随金额上升） */
export const RECHARGE_PLANS = [
  { amountCny: 100, points: 1100, bonusPoints: 100 },
  { amountCny: 200, points: 2400, bonusPoints: 400 },
  { amountCny: 500, points: 6000, bonusPoints: 1000 },
] as const

/** RBAC 五角色常量表（T18，严禁散落在路由或组件里） */
export const TENANT_ROLES = [
  "platform_owner",
  "tenant_owner",
  "tenant_admin",
  "designer",
  "viewer",
] as const
export type TenantRole = (typeof TENANT_ROLES)[number]

/** 机构内可分配成员角色（不含平台级 platform_owner） */
export const ORG_MEMBER_ROLES = ["tenant_owner", "tenant_admin", "designer", "viewer"] as const
export type OrgMemberRole = (typeof ORG_MEMBER_ROLES)[number]

/** 邀请码可授予角色 */
export const ORG_INVITE_ROLES = ["tenant_admin", "designer", "viewer"] as const
export type OrgInviteRole = (typeof ORG_INVITE_ROLES)[number]

/** 具有成员与机构管理权限的角色 */
export const ORG_MANAGER_ROLES: readonly TenantRole[] = [
  "platform_owner",
  "tenant_owner",
  "tenant_admin",
] as const

/** 允许发起 AI 生图的角色（viewer 仅只读） */
export const ORG_GENERATE_ROLES: readonly TenantRole[] = [
  "platform_owner",
  "tenant_owner",
  "tenant_admin",
  "designer",
] as const

export const ROLE_RANK: Record<TenantRole, number> = {
  viewer: 1,
  designer: 2,
  tenant_admin: 3,
  tenant_owner: 4,
  platform_owner: 5,
}

export const TENANT_COOKIE_NAME = "moto_tenant"

/** 分销与提现常量（T23 / T24，PRD §8.3） */
export const DISTRIBUTION_RATES = {
  1: 0.15,
  2: 0.05,
  3: 0.02,
} as const
export const DISTRIBUTION_ATTRIBUTION_DAYS = 30
export const DISTRIBUTION_SETTLEMENT_DAYS = 7
export const MIN_PAYOUT_POINTS = 100

export const DISTRIBUTOR_STATUSES = ["pending", "active", "rejected", "suspended"] as const
export type DistributorStatus = (typeof DISTRIBUTOR_STATUSES)[number]

export const COMMISSION_STATUSES = ["frozen", "settled", "canceled"] as const
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number]

export const PAYOUT_STATUSES = ["requested", "approved", "rejected", "paid"] as const
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number]

/**
 * 按 (比例, 尺寸) 算实际宽高，64 对齐。
 */
export function computeWH(ratio: AspectRatio | string, size: ImageSize | string): { w: number; h: number } {
  const [aRaw, bRaw] = ratio.split(":")
  const a = Number(aRaw), b = Number(bRaw)
  const s = IMAGE_SIZES[size as ImageSize] ?? 1536
  let w: number, h: number
  if (a <= b) { w = s; h = Math.round((s * b) / a) }
  else { h = s; w = Math.round((s * a) / b) }
  const align = (v: number) => Math.max(512, Math.floor(v / 64) * 64)
  return { w: align(w), h: align(h) }
}
