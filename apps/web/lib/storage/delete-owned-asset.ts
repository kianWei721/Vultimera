import { deleteUserAsset, getUserAssetDetail } from "@moto/db"
import { removeFile } from "./index"

export async function deleteOwnedAsset(tenantId: string, userId: string, assetId: string): Promise<boolean> {
  const asset = await getUserAssetDetail(tenantId, userId, assetId)
  if (!asset) return false
  // 先删除可重试的存储对象，上游故障时保留数据库记录。
  if (asset.storageKey.startsWith("tenants/")) await removeFile(tenantId, asset.storageKey)
  return (await deleteUserAsset(tenantId, userId, assetId)).deleted
}
