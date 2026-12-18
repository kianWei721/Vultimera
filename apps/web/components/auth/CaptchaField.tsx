"use client"

import { useEffect, useId, useRef, useState } from "react"
import { AUTH_UI_COPY } from "@moto/shared"
import { LOGIN_MARK_SRC, VultimeraLogo } from "@/components/ui/VultimeraLogo"
import { authCopy, type AuthLocale } from "./authCopy"

interface CaptchaFieldProps {
  value: string
  onChange: (value: string) => void
  onChallengeReady: (captchaId: string) => void
  refreshNonce: number
  variant?: "glass" | "admin" | "login"
  locale?: AuthLocale
}

type VerifyState = "idle" | "verifying" | "verified" | "error"

function hasLeadingZeroBits(bytes: Uint8Array, bits: number): boolean {
  const fullBytes = Math.floor(bits / 8)
  const remBits = bits % 8
  for (let i = 0; i < fullBytes; i++) {
    if (bytes[i] !== 0) return false
  }
  if (remBits > 0) {
    const mask = 0xff << (8 - remBits)
    if (((bytes[fullBytes] ?? 0) & mask) !== 0) return false
  }
  return true
}

/** 浏览器原生 Web Crypto 真实求解 16-bit SHA-256 PoW（分片让出主线程，无虚假动画） */
async function solvePow(salt: string, difficulty: number, signal: AbortSignal): Promise<string> {
  const encoder = new TextEncoder()
  let nonce = 0
  const batchSize = 400

  while (!signal.aborted) {
    for (let i = 0; i < batchSize; i++) {
      const candidate = nonce.toString(36)
      const data = encoder.encode(`${salt}:${candidate}`)
      const hashBuf = await crypto.subtle.digest("SHA-256", data)
      if (hasLeadingZeroBits(new Uint8Array(hashBuf), difficulty)) {
        return candidate
      }
      nonce++
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  throw new Error("aborted")
}

export function CaptchaField({
  onChange,
  onChallengeReady,
  refreshNonce,
  variant,
  locale = "zh-CN",
}: CaptchaFieldProps) {
  const isLogin = variant === "login"
  const copy = authCopy[locale]
  const [state, setState] = useState<VerifyState>("idle")
  const abortRef = useRef<AbortController | null>(null)
  const ringGradId = useId().replace(/:/g, "")

  useEffect(() => {
    if (refreshNonce === 0) return
    abortRef.current?.abort()
    setState("idle")
    onChallengeReady("")
    onChange("")
  }, [refreshNonce, onChallengeReady, onChange])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  async function handleStartVerify() {
    if (state === "verifying" || state === "verified") return

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setState("verifying")
    onChallengeReady("")
    onChange("")

    try {
      const challengeRes = await fetch("/api/captcha?mode=pow", {
        cache: "no-store",
        signal: controller.signal,
      })
      if (!challengeRes.ok) throw new Error("challenge_failed")
      const challenge = (await challengeRes.json()) as {
        captchaId?: string
        salt?: string
        difficulty?: number
      }
      if (!challenge.captchaId || !challenge.salt || typeof challenge.difficulty !== "number") {
        throw new Error("challenge_invalid")
      }

      const nonce = await solvePow(challenge.salt, challenge.difficulty, controller.signal)
      if (controller.signal.aborted) return

      const verifyRes = await fetch("/api/captcha", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ captchaId: challenge.captchaId, nonce }),
        signal: controller.signal,
      })
      if (!verifyRes.ok) throw new Error("verify_failed")
      const issued = (await verifyRes.json()) as { captchaId?: string; captchaCode?: string }
      if (!issued.captchaId || !issued.captchaCode) throw new Error("token_invalid")

      if (controller.signal.aborted) return
      onChallengeReady(issued.captchaId)
      onChange(issued.captchaCode)
      setState("verified")
    } catch {
      if (controller.signal.aborted) return
      onChallengeReady("")
      onChange("")
      setState("error")
    }
  }

  const stateLabel = {
    idle: copy.humanVerifyIdle,
    verifying: copy.humanVerifyChecking,
    verified: copy.humanVerifySuccess,
    error: copy.humanVerifyFailed,
  }[state]
  const stateClass = isLogin ? {
    idle: "border-black/20 bg-white/25 hover:bg-white/50",
    verifying: "cursor-wait border-black/30 bg-white/40",
    verified: "cursor-default border-emerald-800/30 bg-emerald-50/60",
    error: "border-red-800/30 bg-red-50/70 hover:border-red-800/50",
  }[state] : {
    idle: "cursor-pointer border-[#38BDF8]/18 bg-[#071122]/85 hover:border-[#38BDF8]/45 hover:bg-[#0A182E]/90",
    verifying: "cursor-wait border-[#38BDF8]/40 bg-[#0A1C33]/75",
    verified: "cursor-default border-[#34D399]/35 bg-[#0A2226]/70",
    error: "cursor-pointer border-[#F87171]/40 bg-[#23121C]/70 hover:border-[#F87171]/60",
  }[state]

  return (
    <button
      type="button"
      onClick={() => void handleStartVerify()}
      disabled={state === "verifying"}
      aria-live="polite"
      aria-label={isLogin ? stateLabel : AUTH_UI_COPY.captchaLabel}
      className={`group relative flex w-full items-center justify-between overflow-hidden rounded-xl border px-3.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]/50 ${
        isLogin ? "min-h-[50px] gap-2 py-2 text-[#29282f]" : "h-12"
      } ${stateClass}`}
    >
      {/* 左侧状态指示器 + 文案 */}
      <span className="relative z-10 flex items-center gap-3">
        {state === "verifying" ? (
          <span className="relative flex h-6 w-6 items-center justify-center">
            <svg
              width="24"
              height="24"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
              className="animate-spin"
              style={{ animationDuration: "1s" }}
            >
              <defs>
                <linearGradient id={`pow-ring-${ringGradId}`} x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor={isLogin ? "#29282f" : "#38BDF8"} />
                  <stop offset="100%" stopColor={isLogin ? "#29282f" : "#38BDF8"} stopOpacity="0.1" />
                </linearGradient>
              </defs>
              <circle cx="14" cy="14" r="11.5" stroke="rgba(148,184,218,0.18)" strokeWidth="2" />
              <path
                d="M14 2.5A11.5 11.5 0 1 1 3.7 19.2"
                stroke={`url(#pow-ring-${ringGradId})`}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke={isLogin ? "currentColor" : "#E2E8F0"}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="absolute"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          </span>
        ) : state === "verified" ? (
          <span className={`flex h-6 w-6 items-center justify-center rounded-full border ${isLogin ? "border-emerald-800/70 text-emerald-800" : "border-[#34D399]/70 bg-[#34D399]/15 text-[#34D399]"}`}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </span>
        ) : (
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border-[1.6px] transition-colors ${
              state === "error"
                ? "border-[#F87171]/80 bg-[#F87171]/10"
                : isLogin
                  ? "border-black/50 bg-white/40 group-hover:border-black"
                  : "border-[#38BDF8]/65 bg-[#38BDF8]/8 group-hover:border-[#7DD3FC]"
            }`}
          />
        )}

        <span
          className={`text-sm font-medium ${
            state === "verified"
              ? (isLogin ? "text-emerald-900" : "text-[#6EE7B7]")
              : state === "error"
                ? (isLogin ? "text-red-900" : "text-[#FCA5A5]")
                : (isLogin ? "text-current" : "text-[#E2E8F0]")
          }`}
        >
          {stateLabel}
        </span>
      </span>

      {/* 右侧 Vultimera 品牌徽标 */}
      <VultimeraLogo
        size={isLogin ? 19 : 16}
        logoSrc={isLogin ? LOGIN_MARK_SRC : undefined}
        className={isLogin ? "shrink-0 !gap-1.5" : ""}
        nameClassName={isLogin ? "!text-xs !tracking-normal !text-[#444349] max-[379px]:hidden" : "text-xs font-medium text-[#94A3B8]"}
      />
    </button>
  )
}
