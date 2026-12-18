"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import qrcode from "qrcode-generator"
import {
  ERROR_MESSAGE,
  GENERATE_UI_COPY,
  RECHARGE_COPY,
  RECHARGE_PLANS,
  type RechargeOrderDTO,
  type SessionUser,
} from "@moto/shared"
import { WorkspaceHeader } from "@/components/workspace/WorkspaceHeader"
import { PorcelainBackdrop } from "@/components/ui/PorcelainBackdrop"
import { TiltCard } from "@/components/ui/TiltCard"

type PaymentProvider = "alipay" | "wechat"
type AlipayCheckout = { paymentUrl: string; qrCodeUrl: string; order: RechargeOrderDTO }
type WechatCheckout = { codeUrl: string; order: RechargeOrderDTO }
type Checkout = AlipayCheckout | WechatCheckout
const WECHAT_CHECK_ATTEMPTS = 6
const WECHAT_CHECK_INTERVAL_MS = 2_000

function WechatQr({ codeUrl }: { codeUrl: string }) {
  const dataUrl = useMemo(() => {
    const code = qrcode(0, "M")
    code.addData(codeUrl)
    code.make()
    return code.createDataURL(6)
  }, [codeUrl])

  return <img src={dataUrl} width={240} height={240} className="h-auto w-60 max-w-full rounded-lg bg-white" alt={RECHARGE_COPY.wechatQrTitle} />
}

type SyncResult = { order: RechargeOrderDTO; overview: { pointsBalance: number } }

const buttonClass = "rounded-xl border border-[#9e753b]/40 bg-[#9e753b]/12 px-3.5 py-2 text-xs font-semibold text-[#855f2a] transition hover:bg-[#9e753b]/20 disabled:opacity-50"

function orderLabel(status: string) {
  if (status === "paid") return RECHARGE_COPY.paid
  if (status === "closed") return RECHARGE_COPY.closed
  return RECHARGE_COPY.pending
}

async function readResponse<T>(response: Response): Promise<T> {
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const error = data && typeof data === "object" && "error" in data ? data.error : null
    throw new Error(typeof error === "string" ? error : ERROR_MESSAGE.INTERNAL)
  }
  return data as T
}

export function RechargeView({
  user,
  initialOrders,
  alipayEnabled,
  wechatEnabled,
  allowed,
  embedded = false,
}: {
  user: SessionUser
  initialOrders: RechargeOrderDTO[]
  alipayEnabled: boolean
  wechatEnabled: boolean
  allowed: boolean
  embedded?: boolean
}) {
  const [orders, setOrders] = useState(initialOrders)
  const [points, setPoints] = useState(user.pointsBalance)
  const [checkout, setCheckout] = useState<Checkout | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ error?: boolean; message: string } | null>(null)
  const linkInput = useRef<HTMLInputElement>(null)
  const activeCheck = useRef<AbortController | null>(null)
  const blocked = allowed ? (alipayEnabled || wechatEnabled ? null : ERROR_MESSAGE.PAYMENT_UNAVAILABLE) : ERROR_MESSAGE.NO_ACCESS_PERMISSION

  useEffect(() => () => activeCheck.current?.abort(), [])

  async function createOrder(amountCny: number, paymentProvider: PaymentProvider) {
    setBusy(true)
    setFeedback(null)
    try {
      const response = await fetch("/api/account/recharge-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountCny, paymentProvider }),
      })
      const result = await readResponse<Checkout>(response)
      setCheckout(result)
      setOrders((current) => [result.order, ...current].slice(0, 20))
    } catch (error) {
      setFeedback({ error: true, message: error instanceof Error ? error.message : ERROR_MESSAGE.INTERNAL })
    } finally {
      setBusy(false)
    }
  }

  async function sync(id: string, provider: string) {
    if (activeCheck.current) return
    const controller = new AbortController()
    activeCheck.current = controller
    const { signal } = controller
    const attempts = provider === "wechat" ? WECHAT_CHECK_ATTEMPTS : 1
    setBusy(true)
    setFeedback(null)
    try {
      for (let attempt = 0; attempt < attempts && !signal.aborted; attempt++) {
        const response = await fetch("/api/account/recharge-orders/" + id + "/sync", { method: "POST", signal })
        const { order, overview } = await readResponse<SyncResult>(response)
        if (signal.aborted) return
        setPoints(overview.pointsBalance)
        setOrders((current) => current.map((item) => item.id === order.id ? order : item))
        setCheckout((current) => current?.order.id === order.id ? { ...current, order } : current)
        if (order.status !== "pending" || attempt === attempts - 1) {
          setFeedback({ message: orderLabel(order.status) })
          return
        }
        await new Promise<void>((resolve) => setTimeout(resolve, WECHAT_CHECK_INTERVAL_MS))
      }
    } catch (error) {
      if (!signal.aborted) {
        setFeedback({ error: true, message: error instanceof Error ? error.message : ERROR_MESSAGE.INTERNAL })
      }
    } finally {
      activeCheck.current = null
      if (!signal.aborted) setBusy(false)
    }
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      setFeedback({ message: RECHARGE_COPY.linkCopied })
    } catch {
      linkInput.current?.focus()
      linkInput.current?.select()
      setFeedback({ message: RECHARGE_COPY.copyFallback })
    }
  }

  return (
    <div
      className={
        embedded
          ? "min-w-0 text-[#181613]"
          : "relative isolate min-h-screen bg-[#f7f4ee] text-[#181613]"
      }
    >
      {!embedded ? <PorcelainBackdrop intensity="subtle" /> : null}
      {!embedded && <WorkspaceHeader user={user} pointsBalance={points} />}
      <main className="relative z-10 mx-auto max-w-5xl space-y-7 px-4 py-8 sm:px-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="cijing-serif text-3xl font-semibold text-[#181613]">{RECHARGE_COPY.title}</h1>
          {embedded && (
            <p className="text-sm font-semibold tabular-nums text-[#9e753b]">
              {GENERATE_UI_COPY.balanceLabel} {points} {GENERATE_UI_COPY.pointsUnit}
            </p>
          )}
        </div>
        {blocked && (
          <p role="status" className="rounded-xl border border-[#a45e16]/25 bg-[#a45e16]/10 px-4 py-2.5 text-xs text-[#7d470e]">
            {blocked}
          </p>
        )}
        <section className="grid gap-4 sm:grid-cols-3">
          {RECHARGE_PLANS.map((plan) => (
            <TiltCard key={plan.amountCny} strength={4} className="cijing-glass space-y-3 rounded-2xl p-5">
              <h2 className="font-mono text-2xl font-semibold tabular-nums text-[#181613]">
                {plan.points} <span className="text-sm font-normal text-[#5f5950]">{GENERATE_UI_COPY.pointsUnit}</span>
              </h2>
              <p className="text-xs font-medium text-[#246a55]">
                {RECHARGE_COPY.bonus} {plan.bonusPoints} {GENERATE_UI_COPY.pointsUnit}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy || !allowed || !alipayEnabled}
                  className={buttonClass}
                  onClick={() => void createOrder(plan.amountCny, "alipay")}
                >
                  {RECHARGE_COPY.buy} · {plan.amountCny} {RECHARGE_COPY.yuan}
                </button>
                {wechatEnabled && (
                  <button
                    type="button"
                    disabled={busy || Boolean(blocked)}
                    className="cijing-cta rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                    onClick={() => void createOrder(plan.amountCny, "wechat")}
                  >
                    {RECHARGE_COPY.wechatBuy} · {plan.amountCny} {RECHARGE_COPY.yuan}
                  </button>
                )}
              </div>
            </TiltCard>
          ))}
        </section>
        {feedback && (
          <p
            role={feedback.error ? "alert" : "status"}
            className={
              feedback.error
                ? "rounded-xl border border-rose-500/25 bg-rose-50 px-4 py-2.5 text-xs text-rose-800"
                : "rounded-xl border border-[#246a55]/30 bg-[#246a55]/10 px-4 py-2.5 text-xs text-[#1f5d4a]"
            }
          >
            {feedback.message}
          </p>
        )}
        {checkout?.order.status === "pending" && "paymentUrl" in checkout && (
          <section className="cijing-glass flex flex-wrap gap-5 rounded-2xl p-5">
            <iframe title={RECHARGE_COPY.qrTitle} src={checkout.qrCodeUrl} referrerPolicy="no-referrer" className="h-[320px] w-[260px] max-w-full rounded-xl border border-[#181613]/10 bg-white" />
            <div className="min-w-0 flex-1 space-y-3">
              <input ref={linkInput} aria-label={RECHARGE_COPY.copyLink} readOnly value={checkout.paymentUrl} className="cijing-inset w-full rounded-xl px-3 py-2 text-xs text-[#181613]" />
              <div className="flex flex-wrap gap-2">
                <a className={buttonClass} href={checkout.paymentUrl} target="_blank" rel="noreferrer">{RECHARGE_COPY.cashier}</a>
                <button className={buttonClass} type="button" onClick={() => void copyLink(checkout.paymentUrl)}>{RECHARGE_COPY.copyLink}</button>
                <button className="cijing-cta rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50" type="button" disabled={busy} onClick={() => void sync(checkout.order.id, "alipay")}>{busy ? RECHARGE_COPY.checking : RECHARGE_COPY.check}</button>
              </div>
            </div>
          </section>
        )}
        {checkout?.order.status === "pending" && "codeUrl" in checkout && (
          <section className="cijing-glass flex flex-wrap items-start gap-5 rounded-2xl p-5">
            <WechatQr codeUrl={checkout.codeUrl} />
            <div className="min-w-0 flex-1 space-y-3">
              <p className="text-sm font-medium text-[#181613]">{RECHARGE_COPY.wechatScan} · {checkout.order.amountCny} {RECHARGE_COPY.yuan}</p>
              <button className="cijing-cta rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50" type="button" disabled={busy} onClick={() => void sync(checkout.order.id, "wechat")}>
                {busy ? RECHARGE_COPY.checking : RECHARGE_COPY.wechatCheck}
              </button>
            </div>
          </section>
        )}
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-[#181613]">{RECHARGE_COPY.recent}</h2>
          {orders.length === 0 && <p className="text-xs text-[#5f5950]">{RECHARGE_COPY.empty}</p>}
          <ul className="space-y-2">
            {orders.map((order) => (
              <li key={order.id} className="cijing-glass flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs">
                <div className="flex flex-wrap gap-3">
                  <span className="font-mono font-semibold tabular-nums text-[#181613]">{order.amountCny} {RECHARGE_COPY.yuan} · {order.points} {GENERATE_UI_COPY.pointsUnit}</span>
                  <span className="text-[#5f5950]">{orderLabel(order.status)}</span>
                </div>
                {order.status === "pending" && (order.provider === "alipay" || checkout?.order.id !== order.id) && (
                  <div className="flex flex-wrap gap-2">
                    {order.provider === "alipay" && (
                      <a className={buttonClass} href={`/api/payments/redirect/${order.id}`} target="_blank" rel="noreferrer">{RECHARGE_COPY.cashier}</a>
                    )}
                    <button className={buttonClass} type="button" disabled={busy} onClick={() => void sync(order.id, order.provider)}>
                      {order.provider === "wechat" ? RECHARGE_COPY.wechatCheck : RECHARGE_COPY.check}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  )
}
