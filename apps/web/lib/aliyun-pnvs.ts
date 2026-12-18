import { createHash, createHmac, randomUUID } from "node:crypto"
import { request } from "node:https"
import { RECOVERY_CODE_TTL, RECOVERY_COOLDOWN } from "@moto/shared"
import type { CodePurpose } from "./verification-sender"

const host = "dypnsapi.aliyuncs.com"
const algorithm = "ACS3-HMAC-SHA256"
const templateCodes: Record<CodePurpose, string> = {
  register: "100001", login: "100001", recovery: "100003",
}
type PnvsConfig = { id: string; secret: string; signName: string }

const sha256 = (data: string) => createHash("sha256").update(data).digest("hex")
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g,
  (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase())

// 按阿里云 OpenAPI V3 规范签名。该 RPC 接口的业务字段在查询串，请求体为空。
function signedHeaders(config: PnvsConfig, query: string) {
  const headers = {
    host,
    "x-acs-action": "SendSmsVerifyCode",
    "x-acs-content-sha256": sha256(""),
    "x-acs-date": new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    "x-acs-signature-nonce": randomUUID(),
    "x-acs-version": "2017-05-25",
  }
  const keys = (Object.keys(headers) as (keyof typeof headers)[]).sort()
  const names = keys.join(";")
  const canonicalHeaders = keys.map((key) => key + ":" + headers[key] + "\n").join("")
  const canonical = ["POST", "/", query, canonicalHeaders, names, headers["x-acs-content-sha256"]].join("\n")
  const signature = createHmac("sha256", config.secret).update(algorithm + "\n" + sha256(canonical)).digest("hex")
  const authorization = `${algorithm} Credential=${config.id},SignedHeaders=${names},Signature=${signature}`
  return { ...headers, authorization, accept: "application/json" }
}

export async function sendPnvsCode(config: PnvsConfig, purpose: CodePurpose, phone: string, code: string) {
  // 使用本地生成的六位码，保留前导零。有效期、用途绑定及一次性消费由本地 Redis 控制。
  const params = {
    // 只使用选定的签名，不让运营商失败触发阿里云自动改签重发。
    AutoRetry: "0",
    CodeLength: "6",
    CountryCode: "86",
    Interval: String(RECOVERY_COOLDOWN),
    PhoneNumber: phone,
    ReturnVerifyCode: "false",
    SignName: config.signName,
    TemplateCode: templateCodes[purpose],
    TemplateParam: JSON.stringify({ code, min: String(RECOVERY_CODE_TTL / 60) }),
    ValidTime: String(RECOVERY_CODE_TTL),
  }
  const query = Object.entries(params).map(([key, value]) => key + "=" + encode(value)).sort().join("&")
  // 避免 Next.js fetch 跟踪完整 URL。禁止记录查询串、供应商原始响应或异常，不跟随跳转。
  return new Promise<boolean>((resolve) => {
    const req = request({
      hostname: host, method: "POST", path: "/?" + query,
      headers: signedHeaders(config, query), signal: AbortSignal.timeout(3500),
    }, (res) => {
      let body = ""
      res.on("error", () => resolve(false))
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => {
        body += chunk
        if (body.length > 65536) {
          resolve(false)
          res.destroy()
        }
      })
      res.on("end", () => {
        try {
          const result = JSON.parse(body)
          resolve(res.statusCode === 200 && result?.Success === true && result.Code === "OK")
        } catch {
          resolve(false)
        }
      })
    })
    req.on("error", () => resolve(false))
    req.end()
  })
}
