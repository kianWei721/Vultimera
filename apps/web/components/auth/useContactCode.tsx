"use client"

import { useContext, useEffect, useRef, useState } from "react"
import { isVerificationContact } from "@moto/domain"
import { AUTH_MESSAGE, RECOVERY_MESSAGE } from "@moto/shared"
import { ShieldCheckIcon } from "./AuthIcons"
import { CaptchaField } from "./CaptchaField"
import { authCopy, AuthLocaleContext } from "./authCopy"
import styles from "./AuthForm.module.css"

type Delivery = { contact: string; retryAt: number; captchaId?: string }

/** 登录和注册共用交互。注册还必须提交本次发码标识，人机验证凭证只用于发码。 */
export function useContactCode(
  purpose: "login" | "register", contact: string, submitting: boolean, setError: (error: string | null) => void,
) {
  const locale = useContext(AuthLocaleContext)
  const copy = authCopy[locale]
  const [code, setCode] = useState("")
  const [challenge, setChallenge] = useState(false)
  const [sending, setSending] = useState(false)
  const [delivery, setDelivery] = useState<Delivery | null>(null)
  const [seconds, setSeconds] = useState(0)
  const proofId = useRef("")
  const verification = useRef<HTMLDivElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const busy = submitting || sending
  const registration = purpose === "register"
  const sent = delivery?.contact === contact.trim().toLowerCase()
  const waiting = sent && seconds > 0
  const counting = seconds > 0

  useEffect(() => {
    if (challenge) verification.current?.querySelector("button")?.focus()
  }, [challenge])

  useEffect(() => {
    if (!delivery || !counting) return
    const timer = window.setInterval(() => {
      setSeconds(Math.max(0, Math.ceil((delivery.retryAt - Date.now()) / 1000)))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [delivery, counting])

  function requestCode() {
    if (busy || challenge || waiting) return
    if (!isVerificationContact(contact)) {
      setError(registration ? AUTH_MESSAGE.contactInvalid : RECOVERY_MESSAGE.invalidContact)
      return
    }
    setError(null)
    setChallenge(true)
  }

  async function sendCode(proof: string) {
    if (!proof || !proofId.current || busy || !challenge) return
    setChallenge(false)
    setSending(true)
    setError(null)
    try {
      const res = await fetch(registration ? "/api/auth/register-code" : "/api/auth/code-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(!registration && { action: "send" }),
          contact: contact.trim(), captchaId: proofId.current, captchaCode: proof,
        }),
      })
      const data = await res.json() as { accepted?: boolean; retryAfter?: number; captchaId?: string; error?: string }
      if (!res.ok || !data.accepted || !data.retryAfter || (registration && !data.captchaId)) {
        setError(data.error ?? RECOVERY_MESSAGE.failed)
        return
      }
      setCode("")
      setDelivery({
        contact: contact.trim().toLowerCase(), retryAt: Date.now() + data.retryAfter * 1000, captchaId: data.captchaId,
      })
      setSeconds(data.retryAfter)
      codeInput.current?.focus()
    } catch {
      setError(RECOVERY_MESSAGE.failed)
    } finally {
      setSending(false)
    }
  }

  function clearCode() {
    setCode("")
    setChallenge(false)
    setError(null)
  }

  const field = (
    <>
      <div className={styles.field}>
        <ShieldCheckIcon />
        <input
          ref={codeInput} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
          aria-label={copy.loginCodePlaceholder} placeholder={copy.loginCodePlaceholder}
          value={code} readOnly={busy}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, ""))
            setChallenge(false)
            setError(null)
          }}
        />
        <button type="button" disabled={busy || waiting || challenge} onClick={requestCode}>
          {sending ? copy.recoverySending : waiting ? copy.recoveryWait(seconds)
            : sent ? copy.recoveryResend : copy.recoverySend}
        </button>
      </div>
      {challenge && (
        <div ref={verification}>
          <CaptchaField value="" variant="login" locale={locale} refreshNonce={0}
            onChallengeReady={(id) => { proofId.current = id }}
            onChange={(proof) => { void sendCode(proof) }} />
        </div>
      )}
    </>
  )

  return {
    field, code, codeInput, busy, challenge, sent, clearCode,
    cancelChallenge: () => setChallenge(false),
    captchaId: sent ? delivery.captchaId : undefined,
  }
}
