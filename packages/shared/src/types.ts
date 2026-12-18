import type { AspectRatio, ImageSize, InputSlotSourceMode, StepStatus, StoreCategoryId, TaskStatus } from "./constants"

export type Role = "platform_owner" | "tenant_owner" | "tenant_admin" | "designer" | "viewer"

export interface SessionUser {
  id: string
  email: string | null
  phone: string | null
  nickname: string | null
  role: "user" | "admin"
  tenantId: string | null
  tenantRole: Role | null
  pointsBalance: number
}

export interface ModelRoute {
  id: string
  providerId: string
  modelId: string
  label: string
  pricePoints: number
  priceOverride: Record<ImageSize, number>
  capabilities: { t2i: boolean; imageEdit: boolean; maxRef: number }
}

export interface PromptRecovery {
  instruction: string | null
  instructionReused?: boolean
  sceneCandidates: string[]
  poseCandidates: string[]
  composed: boolean
}

export interface WorkflowStepSpec {
  stepId: string
  index: number
  sequence: string
  title: string
  stepKind: "generate" | "manual"
  modelId: string
  modelRouteId: string
  aspectRatio: AspectRatio
  imageSize: ImageSize
  generateCount: number
  dependsOn: string[]
  inputSlots: string[]
  visiblePrompt: string
  hasServerPrompt: boolean
  /** 只存在于服务端，绝不下发前端 */
  serverPrompt: string | null
  recovered: PromptRecovery
  confidence: "high" | "reused" | "scene-only"
}

export interface TaskDTO {
  id: string
  status: TaskStatus
  stepId?: string
  pointsReserved: number
  pointsCharged: number
  results: { id: string; url: string; favorite: boolean }[]
}

export interface WorkflowInputSlot {
  id: string
  label: string
  helper?: string
  required: boolean
  sourceMode: InputSlotSourceMode
  allowUserUpload: boolean
  allowAssetLibrarySelection: boolean
  defaultReferenceUrls?: string[] | null
  defaultOutputStepId?: string | null
}

export interface StepState {
  stepId: string
  status: StepStatus
  chosenAssetUrl: string | null
}

export interface StepCandidateAsset {
  id: string
  url: string
  taskId: string
}

export interface StepRuntimeState extends StepState {
  chosenAssetId: string | null
  activeTaskId: string | null
  lastTaskId: string | null
  lastTaskStatus: TaskStatus | null
  lastErrorCode: string | null
  candidateAssets: StepCandidateAsset[]
  confirmedAt: string | null
}

export interface LockedStepReference {
  sourceStepId: string
  url: string
  assetId: string | null
  slotId?: string
}

export interface WorkflowRunDTO {
  id: string
  workflowId: string
  title: string | null
  status: "running" | "completed"
  currentStepId: string | null
  startedAt: string
  finishedAt: string | null
  stepStates: StepRuntimeState[]
  lockedReferencesByStep: Record<string, LockedStepReference[]>
  complete: boolean
}

export interface AssetItemDTO {
  id: string
  taskId: string | null
  folder: string
  url: string
  favorite: boolean
  width: number | null
  height: number | null
  bytes: number | null
  workflowId: string | null
  stepId: string | null
  workflowRunId: string | null
  category: "portrait" | "outfit" | "scene" | null
  createdAt: string
}
export interface StoreProductDTO {
  id: string
  code: string
  title: string
  categoryId: StoreCategoryId
  description: string | null
  coverImage: string | null
  basePricePoints: number
  proPricePoints: number
  /** 交付张数 */
  baseAssetCount?: number
  proAssetCount?: number
  baseAssetUrls?: string[]
  proAssetUrls?: string[]
}

export interface StorePurchaseDTO {
  productId: string
  productCode: string
}

export interface BeautyStoreDTO {
  categories: { id: StoreCategoryId; label: string; availableCount: number }[]
  activeCategoryId: StoreCategoryId
  refreshKey: string
  nextRefreshAt: string
  backgroundMedia: { url: string; type: string }[]
  backgroundVideos: string[]
  products: StoreProductDTO[]
  purchases: StorePurchaseDTO[]
}

export interface RechargeOrderDTO {
  id: string
  amountCny: number
  points: number
  bonusPoints: number
  provider: string
  status: string
  outTradeNo: string
  paidAt: string | null
  createdAt: string
}

export type CdkeyKind = "points" | "workflow"
export type CdkeyRedeemDTO =
  | { kind: "points"; value: number; granted: number }
  | { kind: "workflow"; value: number; granted: string[] }

export interface CdkeyRecordDTO {
  id: string
  batchId: string
  code: string
  kind: string
  value: number
  workflowIds: string[]
  maxUses: number
  usedCount: number
  expiresAt: string | null
  revokedAt: string | null
}
