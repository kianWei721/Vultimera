import { createHash } from "node:crypto"

/** 系统商品按编号共用稳定主键，避免后台新建与灌种并发时写出重复商品。 */
export function systemStoreProductId(code: string): string {
  const hex = createHash("sha1").update(`store:${code}`).digest("hex")
  return [hex.slice(0, 8), hex.slice(8, 12), `5${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`, hex.slice(20, 32)].join("-")
}
