import { createHash, createHmac } from "node:crypto"
import { AppError, AUTH_UI_COPY, RECOVERY_MESSAGE } from "@moto/shared"
import { sendPnvsCode } from "./aliyun-pnvs"

const sha = (data: string) => createHash("sha256").update(data).digest("hex")
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest()

function required(key: string): string {
  const value = process.env[key]?.trim()
  if (!value) throw new AppError("UPSTREAM_ERROR", RECOVERY_MESSAGE.unavailable)
  return value
}

const templates = {
  login: { sms: "LOGIN_SMS_TEMPLATE_ID", email: "LOGIN_EMAIL_TEMPLATE_ID", subject: AUTH_UI_COPY.loginMailSubject },
  recovery: { sms: "RECOVERY_SMS_TEMPLATE_ID", email: "RECOVERY_EMAIL_TEMPLATE_ID", subject: AUTH_UI_COPY.recoveryMailSubject },
  register: { sms: "REGISTER_SMS_TEMPLATE_ID", email: "REGISTER_EMAIL_TEMPLATE_ID", subject: AUTH_UI_COPY.registerMailSubject },
}
export type CodePurpose = keyof typeof templates

// 先校验所选通道的配置，再查询账号。旧部署未指定短信供应商时沿用腾讯云。
export function verificationSender(contact: { phone: string } | { email: string }, purpose: CodePurpose) {
  if ("phone" in contact) {
    const provider = process.env.VERIFICATION_SMS_PROVIDER?.trim() ?? "tencent"
    if (provider === "aliyun") {
      const credentials = {
        id: required("ALIYUN_PNVS_ACCESS_KEY_ID"),
        secret: required("ALIYUN_PNVS_ACCESS_KEY_SECRET"),
        signName: required("ALIYUN_PNVS_SIGN_NAME"),
      }
      return (code: string) => sendPnvsCode(credentials, purpose, contact.phone, code)
    }
    // 不因配置错误或投递失败而换通道重发，避免重复发码和计费。
    if (provider !== "tencent") throw new AppError("UPSTREAM_ERROR", RECOVERY_MESSAGE.unavailable)
  }

  // 腾讯云 SendSms 2021-01-11 和 SendEmail 2020-10-02。
  const id = required("RECOVERY_TENCENT_SECRET_ID")
  const secret = required("RECOVERY_TENCENT_SECRET_KEY")
  const region = process.env.RECOVERY_TENCENT_REGION?.trim() || "ap-guangzhou"
  const sms = "phone" in contact
  const service = sms ? "sms" : "ses"
  const host = service + ".tencentcloudapi.com"
  const action = sms ? "SendSms" : "SendEmail"
  const config = templates[purpose]
  const template = required(sms ? config.sms : config.email)
  if (!/^\d+$/.test(template) || !Number.isSafeInteger(Number(template)) || Number(template) <= 0) {
    throw new AppError("UPSTREAM_ERROR", RECOVERY_MESSAGE.unavailable)
  }
  const fields = sms ? {
    PhoneNumberSet: ["+86" + contact.phone],
    SmsSdkAppId: required("RECOVERY_SMS_APP_ID"),
    SignName: required("RECOVERY_SMS_SIGN"),
    TemplateId: template,
  } : {
    Destination: [contact.email],
    FromEmailAddress: required("RECOVERY_EMAIL_FROM"),
    Subject: config.subject,
    TriggerType: 1,
  }

  return async (code: string): Promise<boolean> => {
    const body = JSON.stringify(sms
      ? { ...fields, TemplateParamSet: [code] }
      : { ...fields, Template: { TemplateID: Number(template), TemplateData: JSON.stringify({ code }) } })
    const timestamp = Math.floor(Date.now() / 1000)
    const date = new Date(timestamp * 1000).toISOString().slice(0, 10)
    const scope = date + "/" + service + "/tc3_request"
    const contentType = "application/json; charset=utf-8"
    const signedHeaders = "content-type;host;x-tc-action"
    const canonical = [
      "POST", "/", "", "content-type:" + contentType, "host:" + host,
      "x-tc-action:" + action.toLowerCase(), "", signedHeaders, sha(body),
    ].join("\n")
    const toSign = ["TC3-HMAC-SHA256", timestamp, scope, sha(canonical)].join("\n")
    const key = hmac(hmac(hmac("TC3" + secret, date), service), "tc3_request")
    const signature = hmac(key, toSign).toString("hex")
    const response = await fetch("https://" + host + "/", {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3500),
      headers: {
        "Content-Type": contentType,
        "X-TC-Action": action,
        "X-TC-Version": sms ? "2021-01-11" : "2020-10-02",
        "X-TC-Region": region,
        "X-TC-Timestamp": String(timestamp),
        Authorization: `TC3-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      },
      body,
    })
    if (!response.ok) return false
    const result = await response.json() as {
      Response?: { Error?: unknown; SendStatusSet?: { Code: string }[]; MessageId?: string }
    }
    const data = result.Response
    if (!data || data.Error) return false
    return sms ? data.SendStatusSet?.[0]?.Code === "Ok" : !!data.MessageId
  }
}
