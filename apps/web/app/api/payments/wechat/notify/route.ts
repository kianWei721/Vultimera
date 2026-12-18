import { AppError, RECHARGE_COPY } from "@moto/shared"
import { processWechatNotify } from "@/lib/recharge"
import { MAX_WECHAT_NOTIFY_BYTES } from "@/lib/wechat-pay"

async function readNotifyBody(req: Request) {
  if (Number(req.headers.get("content-length")) > MAX_WECHAT_NOTIFY_BYTES) {
    throw new AppError("INVALID_PARAM")
  }
  if (!req.body) return Buffer.alloc(0)

  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.byteLength
      if (size > MAX_WECHAT_NOTIFY_BYTES) {
        void reader.cancel().catch(() => undefined)
        throw new AppError("INVALID_PARAM")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
}

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()
    if (contentType !== "application/json") throw new AppError("INVALID_PARAM")
    await processWechatNotify(req.headers, await readNotifyBody(req))
    return new Response(null, { status: 204 })
  } catch (error) {
    const status = error instanceof AppError ? error.status : 500
    if (!(error instanceof AppError)) console.error("[wechat-notify] 微信充值通知处理失败")
    return Response.json({ code: "FAIL", message: RECHARGE_COPY.wechatNotifyRejected }, { status })
  }
}
