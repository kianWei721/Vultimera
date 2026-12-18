"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useCallback, useContext, useEffect, useRef, useState, type FormEvent } from "react"
import {
  AUTH_MESSAGE,
  AUTH_UI_COPY,
  RECOVERY_MESSAGE,
  SESSION_REASON_MESSAGE,
  type ClientKind,
  type SessionInvalidReason,
} from "@moto/shared"
import { isVerificationContact, sanitizeNextPath } from "@moto/domain"
import { UserIcon, EyeIcon, EyeOffIcon, LockIcon } from "./AuthIcons"
import { useContactCode } from "./useContactCode"
import { normalizeAuthContact } from "./normalizeAuthContact"
import { CaptchaField } from "./CaptchaField"
import { authCopy, authNotice, AuthLocaleContext } from "./authCopy"
import styles from "./AuthForm.module.css"

const rememberedContactKey = "vultimera.rememberedContact"

function storeContact(contact: string) {
  try {
    if (contact) localStorage.setItem(rememberedContactKey, contact)
    else localStorage.removeItem(rememberedContactKey)
  } catch {
    // 禁用本地存储时仍允许正常登录。
  }
}

function detectClientKind(): ClientKind {
  return typeof window !== "undefined" && window.innerWidth < 768 ? "mobile" : "desktop"
}

type LoginTab = "password" | "code"

export function LoginForm() {
  const locale = useContext(AuthLocaleContext)
  const copy = authCopy[locale]
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextPath = sanitizeNextPath(searchParams.get("next"), "/generate")
  const reasonParam = searchParams.get("reason")
  const sessionBanner =
    reasonParam && Object.prototype.hasOwnProperty.call(SESSION_REASON_MESSAGE, reasonParam)
      ? SESSION_REASON_MESSAGE[reasonParam as SessionInvalidReason]
      : null

  const [activeTab, setActiveTab] = useState<LoginTab>("password")
  const [contactInput, setContactInput] = useState("")
  const contact = normalizeAuthContact(contactInput)
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [captchaId, setCaptchaId] = useState("")
  const [captchaCode, setCaptchaCode] = useState("")
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)
  const passwordMode = activeTab === "password"
  const { code, field, codeInput, busy, sent, challenge, clearCode, cancelChallenge } =
    useContactCode("login", contact, submitting, setErrorText)
  const [remember, setRemember] = useState(false)
  const [showVerification, setShowVerification] = useState(false)
  const verification = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      const saved = localStorage.getItem(rememberedContactKey)
      if (saved) {
        setContactInput((current) => current || saved)
        setRemember(true)
      }
    } catch {
      // 无法读取时保持空白。
    }
  }, [])

  useEffect(() => {
    if (showVerification) verification.current?.querySelector("button")?.focus()
  }, [showVerification])

  function resetVerification() {
    setCaptchaCode("")
    setCaptchaId("")
    setRefreshNonce((n) => n + 1)
  }

  const handleChallengeReady = useCallback((id: string) => {
    setCaptchaId(id)
    if (id) {
      setErrorText((message) =>
        message === AUTH_UI_COPY.humanVerifyRequired || message === AUTH_UI_COPY.humanVerifyExpired
          ? null
          : message,
      )
    }
  }, [])

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || (!passwordMode && challenge)) return
    setErrorText(null)

    if (!contact) {
      setErrorText(AUTH_MESSAGE.contactRequired)
      return
    }
    if (!passwordMode && !isVerificationContact(contact)) {
      setErrorText(RECOVERY_MESSAGE.invalidContact)
      return
    }
    if (!passwordMode && code.length !== 6) {
      setErrorText(RECOVERY_MESSAGE.codeRequired)
      return
    }
    if (passwordMode && !password) {
      setErrorText(AUTH_MESSAGE.passwordRequired)
      return
    }
    if (passwordMode && (!captchaId || !captchaCode.trim())) {
      setShowVerification(true)
      setErrorText(AUTH_UI_COPY.humanVerifyRequired)
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch(passwordMode ? "/api/auth/login" : "/api/auth/code-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contact,
          ...(passwordMode ? { password, captchaId, captchaCode: captchaCode.trim() } : { action: "login", code }),
          clientKind: detectClientKind(),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        // 登录和图形验证码共用服务端校验，点击式验证需要给出对应的重试提示。
        const needsVerification =
          data.error === AUTH_MESSAGE.captchaExpired || data.error === AUTH_MESSAGE.captchaInvalid
        setErrorText(needsVerification ? AUTH_UI_COPY.humanVerifyExpired : data.error ?? AUTH_MESSAGE.loginFailed)
        if (passwordMode) resetVerification()
        else codeInput.current?.select()
        return
      }
      if (remember) storeContact(contact)
      router.push(nextPath)
      router.refresh()
    } catch {
      if (passwordMode) resetVerification()
      setErrorText(AUTH_MESSAGE.loginFailed)
    } finally {
      setSubmitting(false)
    }
  }

  const registerHref = `/register?next=${encodeURIComponent(nextPath)}`
  const recoveryHref = `/forgot-password?next=${encodeURIComponent(nextPath)}`
  const message = errorText || (challenge && AUTH_UI_COPY.humanVerifyRequired)
  const notice = message ? authNotice(locale, message, "login")
    : !passwordMode && sent ? copy.loginCodeSent
    : sessionBanner && authNotice(locale, sessionBanner, "login")

  return (
    <>
      <div role="group" aria-label={copy.loginHeading} className={styles.tabs}>
        {(["password", "code"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            aria-pressed={activeTab === tab}
            disabled={busy}
            onClick={() => {
              if (tab === activeTab) return
              setActiveTab(tab)
              setErrorText(null)
              cancelChallenge()
            }}
          >
            {tab === "password" ? copy.loginTabPassword : copy.loginTabSms}
          </button>
        ))}
      </div>

      {notice && (
        <p role={errorText ? "alert" : "status"} className={styles.notice}>
          {notice}
        </p>
      )}

      <form onSubmit={handleSubmit} noValidate className={styles.form}>
        <div className={styles.field}>
          <UserIcon />
          <input
            aria-label={copy.contactLabel}
            value={contactInput}
            onChange={(e) => {
              setContactInput(e.target.value)
              if (normalizeAuthContact(e.target.value) !== contact) clearCode()
            }}
            placeholder={copy.contactLabel}
            autoComplete="username"
            readOnly={busy}
          />
        </div>

        {passwordMode ? (
          <div className={styles.field}>
            <LockIcon />
            <input
              aria-label={copy.passwordLabel}
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={copy.passwordPlaceholder}
              autoComplete="current-password"
              readOnly={submitting}
            />
            <button
              type="button"
              aria-label={showPassword ? copy.hidePasswordLabel : copy.showPasswordLabel}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>
        ) : field}

        {showVerification && (
          <div ref={verification} hidden={!passwordMode}>
            <CaptchaField
              value={captchaCode}
              onChange={setCaptchaCode}
              onChallengeReady={handleChallengeReady}
              refreshNonce={refreshNonce}
              variant="login"
              locale={locale}
            />
          </div>
        )}

        <div className={styles.options}>
          <label>
            <input
              type="checkbox"
              checked={remember}
              disabled={busy}
              onChange={(e) => {
                setRemember(e.target.checked)
                if (!e.target.checked) storeContact("")
              }}
            />
            {copy.rememberAccount}
          </label>
          {passwordMode && (submitting
            ? <span>{copy.forgotPasswordButton}</span>
            : <Link href={recoveryHref}>{copy.forgotPasswordButton}</Link>
          )}
        </div>

        <button type="submit" disabled={busy || challenge} className={styles.submit}>
          {submitting ? copy.loginSubmitting : copy.loginSubmit}
        </button>
      </form>

      <p className={styles.register}>
        {copy.noAccountPrefix}
        <Link href={registerHref}>{copy.registerNow}</Link>
      </p>
    </>
  )
}
