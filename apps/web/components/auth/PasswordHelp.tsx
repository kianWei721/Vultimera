"use client"

import { useContext, useEffect, useRef, useState, type FormEvent } from "react"
import { isRecoveryContact } from "@moto/domain"
import {
  AUTH_MESSAGE, AUTH_UI_COPY, PASSWORD_MIN_LENGTH, RECOVERY_COOLDOWN, RECOVERY_MESSAGE,
} from "@moto/shared"
import { authCopy, AuthLocaleContext, authNotice } from "./authCopy"
import { ContactIcon, EyeIcon, EyeOffIcon, LockIcon, ShieldCheckIcon } from "./AuthIcons"
import { CaptchaField } from "./CaptchaField"
import { RecoveryLoginLink } from "./RecoveryLoginLink"
import { normalizeAuthContact } from "./normalizeAuthContact"
import styles from "./AuthForm.module.css"

type Method = "phone" | "email"
type Step = "identity" | "password" | "done"
type Action = "send" | "verify" | "reset"

function NewPassword({ label, value, onChange }: {
  label: string; value: string; onChange: (value: string) => void
}) {
  const copy = authCopy[useContext(AuthLocaleContext)]
  const [visible, setVisible] = useState(false)
  return (
    <div className={styles.field}>
      <LockIcon />
      <input type={visible ? "text" : "password"} autoComplete="new-password" value={value}
        placeholder={label} aria-label={label} onChange={(e) => onChange(e.target.value)} />
      <button type="button" aria-pressed={visible}
        aria-label={visible ? copy.hidePasswordLabel : copy.showPasswordLabel} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </div>
  )
}

export function PasswordHelp() {
  const locale = useContext(AuthLocaleContext)
  const copy = authCopy[locale]
  const [method, setMethod] = useState<Method>("phone")
  const [step, setStep] = useState<Step>("identity")
  const [contact, setContact] = useState("")
  const [code, setCode] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [challenge, setChallenge] = useState(false)
  const [sentTo, setSentTo] = useState("")
  const [consumed, setConsumed] = useState("")
  const [seconds, setSeconds] = useState(0)
  const [busy, setBusy] = useState<Action | null>(null)
  const [error, setError] = useState("")
  const captchaId = useRef("")
  const verifyBox = useRef<HTMLDivElement>(null)
  const codeField = useRef<HTMLInputElement>(null)
  const address = normalizeAuthContact(contact).toLowerCase()
  const phone = method === "phone"
  const label = phone ? copy.recoveryPhoneInput : copy.recoveryEmailInput
  const valid = isRecoveryContact(address) && phone === !address.includes("@")
  const sent = sentTo !== "" && sentTo === address
  const waiting = sent && seconds > 0
  const needsNewCode = consumed !== "" && consumed === address

  useEffect(() => {
    if (challenge) verifyBox.current?.querySelector("button")?.focus()
  }, [challenge])

  useEffect(() => {
    if (!seconds) return
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000)
    return () => clearTimeout(timer)
  }, [seconds])

  function restart() {
    setChallenge(false)
    setCode("")
    setPassword("")
    setConfirm("")
    setStep("identity")
    setError("")
  }

  function requestCode() {
    if (busy || waiting) return
    if (!valid) return setError(RECOVERY_MESSAGE.invalidContact)
    setError("")
    setChallenge(true)
    verifyBox.current?.querySelector("button")?.focus()
  }

  async function submit(action: Action, fields: Record<string, string>) {
    if (busy) return
    setBusy(action)
    setError("")
    try {
      const result = await fetch("/api/auth/password-recovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, contact: address, ...fields }),
      })
      const data = await result.json()
      if (!result.ok) {
        if (data.error === RECOVERY_MESSAGE.expired) restart()
        setError(data.error || RECOVERY_MESSAGE.failed)
        return
      }
      if (action === "send" && data.accepted) {
        setCode("")
        setSentTo(address)
        setConsumed("")
        setSeconds(RECOVERY_COOLDOWN)
        codeField.current?.focus()
      } else if (action === "verify" && data.verified) {
        setCode("")
        setConsumed(address)
        setStep("password")
      } else if (action === "reset" && data.success) {
        setPassword("")
        setConfirm("")
        setContact("")
        setSentTo("")
        setConsumed("")
        setSeconds(0)
        setStep("done")
      } else setError(RECOVERY_MESSAGE.failed)
    } catch {
      setError(RECOVERY_MESSAGE.failed)
    } finally {
      setBusy(null)
      setChallenge(false)
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (step === "identity") {
      if (!valid) return setError(RECOVERY_MESSAGE.invalidContact)
      if (needsNewCode || (!code && !sent)) return requestCode()
      if (!/^\d{6}$/.test(code)) return setError(RECOVERY_MESSAGE.codeRequired)
      void submit("verify", { code })
    } else if (step === "password") {
      if (password.length < PASSWORD_MIN_LENGTH) return setError(AUTH_MESSAGE.passwordTooShort)
      if (password.length > 128) return setError(RECOVERY_MESSAGE.tooLong)
      if (password !== confirm) return setError(RECOVERY_MESSAGE.mismatch)
      void submit("reset", { password })
    }
  }

  if (step === "done") return (
    <div className={styles.recovered}>
      <div role="status">
        <ShieldCheckIcon />
        <h2>{copy.recoveryDone}</h2>
        <p>{copy.recoverySuccess}</p>
      </div>
      <RecoveryLoginLink className={styles.submit}>{copy.toLoginButton}</RecoveryLoginLink>
    </div>
  )

  return (
    <>
      {step === "identity" && (
        <div role="group" aria-label={copy.recoveryMethod} className={styles.tabs}>
          {(["phone", "email"] as const).map((key) => (
            <button key={key} type="button" aria-pressed={method === key} disabled={!!busy} onClick={() => {
              if (key === method) return
              restart()
              setContact("")
              setMethod(key)
            }}>
              {key === "phone" ? copy.recoveryPhone : copy.recoveryEmail}
            </button>
          ))}
        </div>
      )}
      <form className={`${styles.form} ${styles.recovery}`} onSubmit={handleSubmit} noValidate>
        {step === "identity" ? (
          <>
            <div className={styles.field}>
              {phone ? <ContactIcon /> : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="3" strokeWidth="1.4" />
                  <path d="m4 7 8 6 8-6" strokeLinejoin="round" />
                </svg>
              )}
              <input aria-label={label} placeholder={label} type={phone ? "tel" : "email"}
                autoComplete={phone ? "tel" : "email"} value={contact} readOnly={!!busy}
                onChange={(e) => {
                  setContact(e.target.value)
                  if (normalizeAuthContact(e.target.value).toLowerCase() === address) return
                  setChallenge(false)
                  setCode("")
                  setError("")
                }} />
            </div>
            <div className={styles.field}>
              <ShieldCheckIcon />
              <input aria-label={copy.recoveryCode} placeholder={copy.recoveryCode} ref={codeField}
                autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} readOnly={!!busy || needsNewCode}
                onChange={(e) => { setCode(e.target.value.replace(/\D/g, "")); setError("") }} />
              <button type="button" disabled={!!busy || waiting || challenge} onClick={requestCode}>
                {busy === "send" ? copy.recoverySending : waiting ? copy.recoveryWait(seconds)
                  : sent ? copy.recoveryResend : copy.recoverySend}
              </button>
            </div>
            {challenge && (
              <div ref={verifyBox}>
                <CaptchaField value="" variant="login" locale={locale} refreshNonce={0}
                  onChallengeReady={(id) => { captchaId.current = id }}
                  onChange={(proof) => {
                    if (proof && captchaId.current) {
                      void submit("send", { captchaId: captchaId.current, captchaCode: proof })
                    }
                  }} />
              </div>
            )}
            <p className={styles.hint} role="status">
              {challenge && !busy ? authNotice(locale, AUTH_UI_COPY.humanVerifyRequired, "login")
                : needsNewCode ? copy.recoveryNewCode : sent ? copy.recoverySent : copy.recoveryHint}
            </p>
          </>
        ) : (
          <>
            <p className={styles.verified} role="status"><ShieldCheckIcon />{copy.recoveryVerified}</p>
            <input type="hidden" autoComplete="username" value={address} />
            <fieldset disabled={!!busy} className={styles.form}>
              <NewPassword label={copy.recoveryPassword(PASSWORD_MIN_LENGTH)} value={password} onChange={setPassword} />
              <NewPassword label={copy.recoveryConfirm} value={confirm} onChange={setConfirm} />
            </fieldset>
            <button type="button" className={styles.restart} disabled={!!busy} onClick={restart}>{copy.recoveryRestart}</button>
          </>
        )}
        {error && <p role="alert" className={styles.notice}>{authNotice(locale, error, "login")}</p>}
        <button className={styles.submit} type="submit" disabled={!!busy || challenge || (step === "identity" && needsNewCode)}>
          {step === "password" ? (busy ? copy.recoverySaving : copy.recoverySubmit)
            : (busy === "verify" ? copy.recoveryChecking : copy.recoveryVerify)}
        </button>
      </form>
      <p className={`${styles.register} ${styles.back}`}>
        <RecoveryLoginLink>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M17 10H3m6-6-6 6 6 6" /></svg>
          {copy.toLoginButton}
        </RecoveryLoginLink>
      </p>
    </>
  )
}
