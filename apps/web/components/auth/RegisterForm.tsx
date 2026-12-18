"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useContext, useState, type FormEvent } from "react"
import { AUTH_MESSAGE, AUTH_UI_COPY, PASSWORD_MIN_LENGTH, RECOVERY_MESSAGE, type ClientKind } from "@moto/shared"
import { isVerificationContact, sanitizeNextPath } from "@moto/domain"
import { ContactIcon, EyeIcon, EyeOffIcon, LockIcon, UserIcon } from "./AuthIcons"
import { useContactCode } from "./useContactCode"
import { normalizeAuthContact } from "./normalizeAuthContact"
import { authCopy, authNotice, AuthLocaleContext, policyHref } from "./authCopy"
import styles from "./AuthForm.module.css"

function detectClientKind(): ClientKind {
  return typeof window !== "undefined" && window.innerWidth < 768 ? "mobile" : "desktop"
}

export function RegisterForm() {
  const locale = useContext(AuthLocaleContext)
  const copy = authCopy[locale]
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextRaw = searchParams.get("next")
  const nextPath = sanitizeNextPath(nextRaw, "/mobile")

  const [nickname, setNickname] = useState("")
  const [contactInput, setContactInput] = useState("")
  const contact = normalizeAuthContact(contactInput)
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [successText, setSuccessText] = useState<string | null>(null)

  const { field, code, captchaId, busy, challenge, sent, clearCode, codeInput } =
    useContactCode("register", contact, submitting || !!successText, setErrorText)

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || challenge) return
    setErrorText(null)

    if (!nickname.trim()) {
      setErrorText(AUTH_MESSAGE.nicknameRequired)
      return
    }
    if (!contact) {
      setErrorText(AUTH_MESSAGE.contactRequired)
      return
    }
    if (!isVerificationContact(contact)) {
      setErrorText(AUTH_MESSAGE.contactInvalid)
      return
    }
    if (!password) {
      setErrorText(AUTH_MESSAGE.passwordRequired)
      return
    }
    if (password.length < PASSWORD_MIN_LENGTH) {
      setErrorText(AUTH_MESSAGE.passwordTooShort)
      return
    }
    if (!accepted) {
      setErrorText(AUTH_MESSAGE.agreementRequired)
      return
    }

    if (!captchaId) {
      setErrorText(AUTH_UI_COPY.registerCodeRequired)
      return
    }
    if (code.length !== 6) {
      setErrorText(RECOVERY_MESSAGE.codeRequired)
      codeInput.current?.focus()
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          nickname: nickname.trim(),
          contact,
          password,
          captchaId,
          captchaCode: code,
          clientKind: detectClientKind(),
          agreement: { accepted: true },
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setErrorText(data.error ?? AUTH_MESSAGE.registerFailed)
        if (data.error === RECOVERY_MESSAGE.invalidCode) codeInput.current?.select()
        return
      }
      setSuccessText(AUTH_MESSAGE.registerRedirect)
      router.push(nextPath)
      router.refresh()
    } catch {
      setErrorText(AUTH_MESSAGE.registerFailed)
    } finally {
      setSubmitting(false)
    }
  }

  const loginHref = `/login?next=${encodeURIComponent(nextPath)}`

  const message = errorText || successText || (challenge && AUTH_UI_COPY.humanVerifyRequired)
  const notice = message ? authNotice(locale, message, "register") : sent && copy.registerCodeSent

  return (
    <div className={styles.registration}>
      {notice && (
        <p role={errorText ? "alert" : "status"} className={styles.notice}>
          {notice}
        </p>
      )}

      <form onSubmit={handleSubmit} className={styles.form} noValidate>
        <div className={styles.field}>
          <UserIcon />
          <input
            aria-label={copy.nicknameLabel}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder={copy.nicknamePlaceholder}
            autoComplete="nickname"
            readOnly={busy}
          />
        </div>

        <div className={styles.field}>
          <ContactIcon />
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

        {field}

        <div className={styles.field}>
          <LockIcon />
          <input
            aria-label={copy.passwordLabel}
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={copy.registerPassword(PASSWORD_MIN_LENGTH)}
            autoComplete="new-password"
            readOnly={busy}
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

        <label className={styles.agreement}>
          <input
            type="checkbox"
            checked={accepted}
            disabled={busy}
            onChange={(e) => setAccepted(e.target.checked)}
          />
          <span>
            {copy.agreementPrefix}{" "}
            <Link target="_blank" prefetch={false} href={policyHref("terms", locale)}>{copy.agreementTerms}</Link>
            {copy.agreementSeparator}
            <Link target="_blank" prefetch={false} href={policyHref("privacy", locale)}>{copy.agreementPrivacy}</Link>
            {" "}{copy.agreementAnd}{" "}
            <Link target="_blank" prefetch={false} href={policyHref("ai-guidelines", locale)}>{copy.agreementAiGuidelines}</Link>
            {copy.agreementSuffix}
          </span>
        </label>

        <button type="submit" disabled={busy || challenge} className={styles.submit}>
          {submitting ? copy.registerSubmitting : copy.registerSubmit}
        </button>
      </form>

      <p className={styles.register}>
        {copy.existingAccountPrefix}
        <Link href={loginHref}>{copy.toLoginButton}</Link>
      </p>
    </div>
  )
}
