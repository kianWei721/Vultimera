import assert from "node:assert/strict"
import { createCipheriv, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from "node:crypto"
import { createServer, type RequestListener } from "node:http"
import { createRequire } from "node:module"
import type { AddressInfo } from "node:net"
import { dirname, resolve } from "node:path"
import { ensurePersonalWorkspace, getCreditBalance, prisma, withAppRoleNoTenant, withTenant } from "../../packages/db/src"
import { RECHARGE_PLANS, SESSION_COOKIE_NAME } from "../../packages/shared/src"
import { issueToken } from "../../apps/web/lib/session-token"

const gateway = "https://api.mch.weixin.qq.com"
const nativePath = "/v3/pay/transactions/native"
const queryPrefix = "/v3/pay/transactions/out-trade-no/"
const notifyPath = "/api/payments/wechat/notify"
const ordersPath = "/api/account/recharge-orders"
const appId = "wx0123456789abcdef"
const merchantId = "1234567890"
const merchantSerial = "01AB"
const platformSerial = "PUB_KEY_ID_123"
const alipayAppId = "2026010100000001"
const alipaySellerId = "2088000000000001"
const apiKey = Buffer.from(randomBytes(24).toString("base64"), "utf8")
const merchantKeys = generateKeyPairSync("rsa", { modulusLength: 2048 })
const platformKeys = generateKeyPairSync("rsa", { modulusLength: 2048 })
const { amountCny, points } = RECHARGE_PLANS[0]
const paidTotal = amountCny * 100
const notifyUrl = "https://payments.example.test" + notifyPath

type AppOptions = { dir: string; dev: boolean; hostname: string; port: number; httpServer: ReturnType<typeof createServer> }
type App = {
  prepare(): Promise<void>
  getRequestHandler(): (...args: Parameters<RequestListener>) => Promise<void>
  close(): Promise<void>
}
type Order = { id: string; outTradeNo: string; status: string; provider: string }
type Trade = {
  appid: string
  mchid: string
  out_trade_no: string
  trade_state: string
  transaction_id: string
  amount: { total: number; currency: string }
}

function transaction(outTradeNo: string, state = "SUCCESS", total = paidTotal): Trade {
  return {
    appid: appId,
    mchid: merchantId,
    out_trade_no: outTradeNo,
    trade_state: state,
    transaction_id: "local-" + outTradeNo,
    amount: { total, currency: "CNY" },
  }
}

function signPlatformReply(body: string, timestamp = Math.floor(Date.now() / 1_000)) {
  const nonce = randomBytes(16).toString("hex")
  const data = [timestamp, nonce, body, ""].join("\n")
  return {
    "content-type": "application/json",
    "Wechatpay-Timestamp": String(timestamp),
    "Wechatpay-Nonce": nonce,
    "Wechatpay-Serial": platformSerial,
    "Wechatpay-Signature": sign("RSA-SHA256", Buffer.from(data), platformKeys.privateKey).toString("base64"),
  }
}

function makeNotification(trade: Trade) {
  const nonce = randomBytes(9).toString("base64url")
  const associatedData = "transaction"
  const cipher = createCipheriv("aes-256-gcm", apiKey, nonce)
  cipher.setAAD(Buffer.from(associatedData))
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(trade), "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64")
  return JSON.stringify({
    id: randomUUID(),
    event_type: "TRANSACTION.SUCCESS",
    resource: { algorithm: "AEAD_AES_256_GCM", ciphertext, nonce, associated_data: associatedData },
  })
}

function assertMerchantSignature(request: Request, url: URL, body: string) {
  const authorization = request.headers.get("Authorization") ?? ""
  assert.match(authorization, /^WECHATPAY2-SHA256-RSA2048 /)
  const fields = Object.fromEntries(
    Array.from(authorization.matchAll(/(\w+)="([^"]+)"/g), ([, name, value]) => [name, value]),
  )
  assert.equal(fields.mchid, merchantId)
  assert.equal(fields.serial_no, merchantSerial)
  assert.equal(request.headers.get("Wechatpay-Serial"), platformSerial)
  const data = [request.method, url.pathname + url.search, fields.timestamp, fields.nonce_str, body, ""].join("\n")
  assert.ok(verify("RSA-SHA256", Buffer.from(data), merchantKeys.publicKey, Buffer.from(fields.signature ?? "", "base64")))
}

function configurePayments() {
  const privateKey = merchantKeys.privateKey.export({ type: "pkcs8", format: "pem" }).toString()
  const publicKey = platformKeys.publicKey.export({ type: "spki", format: "pem" }).toString()
  Object.assign(process.env, {
    WECHAT_ENABLED: "false",
    WECHAT_APPID: appId,
    WECHAT_MCHID: merchantId,
    WECHAT_SERIAL_NO: merchantSerial,
    WECHAT_PRIVATE_KEY: privateKey,
    WECHAT_API_V3_KEY: apiKey.toString(),
    WECHAT_NOTIFY_URL: notifyUrl,
    WECHAT_PLATFORM_PUBLIC_KEY: publicKey,
    WECHAT_PLATFORM_SERIAL: platformSerial,
    ALIPAY_APP_ID: alipayAppId,
    ALIPAY_SELLER_ID: alipaySellerId,
    ALIPAY_PRIVATE_KEY: privateKey,
    ALIPAY_PUBLIC_KEY: publicKey,
    ALIPAY_NOTIFY_URL: "https://payments.example.test/api/payments/alipay/notify",
    ALIPAY_SANDBOX: "true",
    SESSION_SECRET: randomBytes(32).toString("hex"),
    NEXT_TELEMETRY_DISABLED: "1",
  })
}

function formPaymentSucceeded(outTradeNo: string) {
  const params = new URLSearchParams({
    app_id: alipayAppId,
    seller_id: alipaySellerId,
    notify_type: "trade_status_sync",
    out_trade_no: outTradeNo,
    total_amount: amountCny.toFixed(2),
    trade_status: "TRADE_SUCCESS",
    trade_no: "local-alipay-paid",
    sign_type: "RSA2",
  })
  const signed = [...params].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  const data = signed.map(([key, value]) => key + "=" + value).join("&")
  params.set("sign", sign("RSA-SHA256", Buffer.from(data), platformKeys.privateKey).toString("base64"))
  return params
}

async function newSession(ids: string[]) {
  const id = randomUUID()
  await prisma.user.create({ data: { id, email: "n05-" + id + "@motoidea.test", permanentAccess: true } })
  ids.push(id)
  await ensurePersonalWorkspace(id)
  const { cookieValue, tokenHash } = issueToken(process.env.SESSION_SECRET!)
  await prisma.session.create({ data: { userId: id, tokenHash, expiresAt: new Date(Date.now() + 3_600_000) } })
  return { tenantId: id, cookie: SESSION_COOKIE_NAME + "=" + cookieValue }
}

async function removeSession(tenantId: string) {
  await withTenant(tenantId, async (db) => {
    await db.auditLog.deleteMany({ where: { tenantId } })
    await db.rechargeOrder.deleteMany({ where: { tenantId } })
    await db.creditLedger.deleteMany({ where: { tenantId } })
    await db.creditAccount.deleteMany({ where: { tenantId } })
    await db.tenantMember.deleteMany({ where: { tenantId } })
  })
  await prisma.session.deleteMany({ where: { userId: tenantId } })
  await prisma.tenant.deleteMany({ where: { id: tenantId } })
  await prisma.user.deleteMany({ where: { id: tenantId } })
}

async function checkSettlement(tenantId: string, order: Order, previousBalance: bigint) {
  const after = await getCreditBalance(tenantId)
  assert.equal(after.balance - previousBalance, BigInt(points))
  const { ledger, stored } = await withTenant(tenantId, async (db) => ({
    stored: await db.rechargeOrder.findUnique({ where: { outTradeNo: order.outTradeNo } }),
    ledger: await db.creditLedger.findMany({
      where: { tenantId, kind: "recharge", refType: "recharge_order", refId: order.id },
    }),
  }))
  assert.equal(stored?.status, "paid")
  assert.ok(stored?.paidAt)
  assert.equal(ledger.length, 1)
  assert.equal(ledger[0]?.delta, BigInt(points))
}

async function main() {
  const url = process.env.N05_TEST_DATABASE_URL
  assert.ok(url, "请显式设置 N05_TEST_DATABASE_URL 并指向已初始化的本地测试库")
  const database = new URL(url)
  assert.ok(["postgresql:", "postgres:"].includes(database.protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(database.hostname),
    "N05 仅连接本机 PostgreSQL 测试库")
  process.env.DATABASE_URL = url
  configurePayments()
  if (process.platform === "win32" && !process.env.PRISMA_QUERY_ENGINE_LIBRARY) {
    // Windows 下 Next webpack 的 Prisma 查找路径可能丢失含中文的仓库目录。
    const dbRequire = createRequire(resolve("packages/db/package.json"))
    const prismaRequire = createRequire(dbRequire.resolve("@prisma/client"))
    process.env.PRISMA_QUERY_ENGINE_LIBRARY = resolve(
      dirname(prismaRequire.resolve(".prisma/client/default")), "query_engine-windows.dll.node",
    )
  }

  const upstreamOrders = new Map<string, Trade>()
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, "http://localhost")
    if (url.origin !== gateway) return nativeFetch(input, init)
    const request = new Request(input, init)
    const body = await request.text()
    assertMerchantSignature(request, url, body)
    let result: object
    if (url.pathname === nativePath && request.method === "POST") {
      const payload = JSON.parse(body)
      assert.equal(payload.mchid, merchantId)
      assert.equal(payload.appid, appId)
      assert.equal(payload.notify_url, notifyUrl)
      assert.deepEqual(payload.amount, { total: paidTotal, currency: "CNY" })
      const outTradeNo = payload.out_trade_no
      assert.match(outTradeNo, /^[0-9a-f]{32}$/)
      upstreamOrders.set(outTradeNo, transaction(outTradeNo, "NOTPAY"))
      result = { code_url: "weixin://wxpay/bizpayurl/up?pr=" + outTradeNo + "&groupid=00" }
    } else if (url.pathname.startsWith(queryPrefix) && request.method === "GET") {
      assert.equal(url.searchParams.get("mchid"), merchantId)
      const trade = upstreamOrders.get(url.pathname.slice(queryPrefix.length))
      assert.ok(trade, "查单必须匹配伪微信已创建的订单")
      result = trade
    } else {
      throw new Error("伪微信收到未预期的调用 " + request.method + " " + url.pathname)
    }
    const response = JSON.stringify(result)
    return new Response(response, { headers: signPlatformReply(response) })
  }

  const ids: string[] = []
  const appDir = resolve("apps/web")
  const next = createRequire(resolve(appDir, "package.json"))("next") as (options: AppOptions) => App
  const server = createServer()
  let app: App | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject).listen(0, "127.0.0.1", resolve)
    })
    const port = (server.address() as AddressInfo).port
    const baseUrl = "http://127.0.0.1:" + port
    app = next({ dev: true, dir: appDir, hostname: "127.0.0.1", port, httpServer: server })
    const handler = app.getRequestHandler()
    server.on("request", (req, res) => void handler(req, res))
    await app.prepare()
    const owner = await newSession(ids)
    const other = await newSession(ids)

    const request = (path: string, init?: RequestInit) =>
      nativeFetch(baseUrl + path, { ...init, redirect: "manual", signal: AbortSignal.timeout(90_000) })
    const overview = () => request("/api/account/overview", { headers: { cookie: owner.cookie } })
    const create = (paymentProvider: string) => request(ordersPath, {
      method: "POST",
      headers: { cookie: owner.cookie, "content-type": "application/json" },
      body: JSON.stringify({ amountCny, paymentProvider }),
    })
    const sync = (order: Order, cookie = owner.cookie) => request(ordersPath + "/" + order.id + "/sync",
      { method: "POST", headers: { cookie } })
    const notify = (body: string, headers = signPlatformReply(body)) => request(notifyPath, { method: "POST", headers, body })

    const disabled = await overview()
    assert.equal(disabled.status, 200)
    assert.deepEqual((await disabled.json()).payment, { alipayEnabled: true, wechatEnabled: false })
    const noWechat = await create("wechat")
    assert.equal(noWechat.status, 422)
    assert.match((await noWechat.json()).error, /微信支付未开通，请使用支付宝/)
    assert.equal(upstreamOrders.size, 0)
    console.log("✓ 微信关闭时 overview 隐藏、下单明确返回 422，支付宝仍可用")

    const originalBalance = (await getCreditBalance(owner.tenantId)).balance
    const alipay = await create("alipay")
    assert.equal(alipay.status, 201)
    const alipayResult = await alipay.json()
    assert.match(alipayResult.order.outTradeNo, /^[0-9a-f]{64}$/)
    const checkout = new URL(alipayResult.paymentUrl)
    assert.ok(checkout.hostname.endsWith(".alipaydev.com"))
    const alipayReply = await request("/api/payments/alipay/notify", {
      method: "POST", body: formPaymentSucceeded(alipayResult.order.outTradeNo),
    })
    assert.equal(alipayReply.status, 200)
    assert.equal(await alipayReply.text(), "success")
    await checkSettlement(owner.tenantId, alipayResult.order, originalBalance)
    console.log("✓ 支付宝维持 64 位单号、下单链接和真实签名回调入账")

    process.env.WECHAT_ENABLED = "true"
    const ready = await overview()
    assert.equal(ready.status, 200)
    assert.equal((await ready.json()).payment.wechatEnabled, true)
    const createWechat = async () => {
      const response = await create("wechat")
      const result = await response.json()
      assert.equal(response.status, 201, JSON.stringify(result))
      const order = result.order as Order
      assert.match(order.outTradeNo, /^[0-9a-f]{32}$/)
      assert.equal(order.outTradeNo, order.id.replaceAll("-", ""))
      assert.equal(order.provider, "wechat")
      assert.equal(result.codeUrl, "weixin://wxpay/bizpayurl/up?pr=" + order.outTradeNo + "&groupid=00")
      return order
    }

    const order = await createWechat()
    const beforeNotify = (await getCreditBalance(owner.tenantId)).balance
    assert.equal((await notify("x".repeat(65 * 1024))).status, 400)
    const body = makeNotification(transaction(order.outTradeNo))
    const headers = signPlatformReply(body)
    assert.equal((await notify(body + " ", headers)).status, 401)
    assert.equal((await notify(body, signPlatformReply(body, Math.floor(Date.now() / 1_000) - 301))).status, 401)
    const wrongOrder = makeNotification(transaction(randomUUID().replaceAll("-", "")))
    assert.equal((await notify(wrongOrder)).status, 403)
    const wrongAmount = makeNotification(transaction(order.outTradeNo, "SUCCESS", paidTotal + 1))
    const rejected = await notify(wrongAmount)
    assert.equal(rejected.status, 403)
    assert.equal((await rejected.json()).code, "FAIL")
    assert.equal((await getCreditBalance(owner.tenantId)).balance, beforeNotify)
    assert.equal(await withAppRoleNoTenant((db) => db.rechargeOrder.count()), 0)
    assert.equal((await sync(order, other.cookie)).status, 404)
    const audit = await withTenant(owner.tenantId, (db) =>
      db.auditLog.findFirst({ where: { tenantId: owner.tenantId, action: "payment.notify.rejected", target: order.id } }),
    )
    assert.ok(audit, "金额不匹配必须记录审计")
    console.log("✓ 微信 Native 32 位单号，篡改或超时 401，错单或错额 403，跨租户查单 404")

    process.env.WECHAT_ENABLED = "false"
    const replay = await Promise.all([notify(body, headers), notify(body, headers)])
    assert.deepEqual(replay.map((response) => response.status), [204, 204])
    assert.equal((await notify(body, headers)).status, 204)
    assert.equal((await notify(wrongAmount)).status, 403)
    await checkSettlement(owner.tenantId, order, beforeNotify)
    console.log("✓ 签名合法通知并发两次和随后重投均 204，订单 paid、到账 " + points + " 积分，只写一条流水")

    process.env.WECHAT_ENABLED = "true"
    const queryOrder = await createWechat()
    const beforeQuery = (await getCreditBalance(owner.tenantId)).balance
    const pending = await sync(queryOrder)
    assert.equal(pending.status, 200)
    assert.equal((await pending.json()).order.status, "pending")
    upstreamOrders.set(queryOrder.outTradeNo, transaction(queryOrder.outTradeNo, "SUCCESS", paidTotal + 1))
    const rejectedQuery = await sync(queryOrder)
    assert.equal(rejectedQuery.status, 502)
    assert.equal((await getCreditBalance(owner.tenantId)).balance, beforeQuery)
    upstreamOrders.set(queryOrder.outTradeNo, transaction(queryOrder.outTradeNo))
    const paid = await sync(queryOrder)
    assert.equal(paid.status, 200)
    const paidResult = await paid.json()
    assert.equal(paidResult.order.status, "paid")
    assert.equal(paidResult.overview.pointsBalance, Number(beforeQuery + BigInt(points)))
    await checkSettlement(owner.tenantId, queryOrder, beforeQuery)

    const closedOrder = await createWechat()
    upstreamOrders.set(closedOrder.outTradeNo, transaction(closedOrder.outTradeNo, "CLOSED"))
    const closed = await sync(closedOrder)
    assert.equal(closed.status, 200)
    assert.equal((await closed.json()).order.status, "closed")
    assert.equal((await getCreditBalance(owner.tenantId)).balance, beforeQuery + BigInt(points))
    console.log("✓ 签名查单覆盖 NOTPAY、错额、SUCCESS 到账及 CLOSED 关单")
    console.log("微信支付本地 HTTP 与 PostgreSQL 集成验收通过")
  } finally {
    globalThis.fetch = nativeFetch
    const closed = new Promise<void>((resolve) => server.close(() => resolve()))
    server.closeAllConnections()
    try {
      await Promise.all([closed, app?.close()])
    } finally {
      try {
        for (const id of ids) await removeSession(id)
      } finally {
        await prisma.$disconnect()
      }
    }
  }
}

main().then(
  () => process.stdout.write("", () => process.exit(0)),
  (error) => {
    console.error(error)
    process.stderr.write("", () => process.exit(1))
  },
)
