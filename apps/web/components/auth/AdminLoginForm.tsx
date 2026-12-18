"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useState, type FormEvent } from "react"
import { AUTH_MESSAGE, AUTH_UI_COPY } from "@moto/shared"
import { EyeIcon, EyeOffIcon } from "./AuthIcons"
import { CaptchaField } from "./CaptchaField"

export function AdminLoginForm() {
  const router = useRouter()
  const [contact, setContact] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [captchaId, setCaptchaId] = useState("")
  const [captchaCode, setCaptchaCode] = useState("")
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)

  const handleChallengeReady = useCallback((id: string) => {
    setCaptchaId(id)
  }, [])

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setErrorText(null)

    if (!contact.trim()) {
      setErrorText(AUTH_MESSAGE.contactRequired)
      return
    }
    if (!password) {
      setErrorText(AUTH_MESSAGE.passwordRequired)
      return
    }
    if (!captchaId || !captchaCode.trim()) {
      setErrorText(AUTH_MESSAGE.captchaRequired)
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch("/api/auth/admin-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contact: contact.trim(),
          password,
          captchaId,
          captchaCode: captchaCode.trim(),
          clientKind: "desktop",
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setErrorText(data.error ?? AUTH_MESSAGE.loginFailed)
        setCaptchaCode("")
        setRefreshNonce((n) => n + 1)
        return
      }
      router.push("/admin")
      router.refresh()
    } catch {
      setErrorText(AUTH_MESSAGE.loginFailed)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="w-full max-w-[520px] rounded-[36px] border border-white/10 bg-[#141414]/90 p-6 shadow-[0_28px_120px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:p-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.3em] text-white/35">{AUTH_UI_COPY.adminEyebrow}</p>
          <h2 className="mt-3 text-3xl font-semibold text-white">{AUTH_UI_COPY.adminHeading}</h2>
        </div>
        <Link
          href="/login?next=%2F"
          className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/70 transition hover:bg-white/10 hover:text-white"
        >
          {AUTH_UI_COPY.adminNormalLogin}
        </Link>
      </div>

      {errorText ? (
        <div
          role="alert"
          className="mt-5 rounded-2xl border border-rose-400/30 bg-rose-500/15 px-4 py-3 text-xs leading-5 text-rose-100"
        >
          {errorText}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <label className="mb-2 block text-sm text-white/60">{AUTH_UI_COPY.adminContactLabel}</label>
          <input
            aria-label={AUTH_UI_COPY.adminContactLabel}
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            placeholder={AUTH_UI_COPY.adminContactPlaceholder}
            autoComplete="username"
            className="w-full rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white outline-none placeholder:text-white/30 focus:border-white/25 focus:bg-white/10"
          />
        </div>

        <div>
          <label className="mb-2 block text-sm text-white/60">{AUTH_UI_COPY.passwordLabel}</label>
          <div className="relative">
            <input
              aria-label={AUTH_UI_COPY.passwordLabel}
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={AUTH_UI_COPY.adminPasswordPlaceholder}
              autoComplete="current-password"
              className="w-full rounded-2xl border border-white/10 bg-white/5 px-4 py-3 pr-12 text-sm text-white outline-none placeholder:text-white/30 focus:border-white/25 focus:bg-white/10"
            />
            <button
              type="button"
              aria-label={showPassword ? AUTH_UI_COPY.hidePasswordLabel : AUTH_UI_COPY.showPasswordLabel}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-white/50 transition hover:bg-white/10 hover:text-white"
            >
              {showPassword ? <EyeOffIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
            </button>
          </div>
        </div>

        <CaptchaField
          value={captchaCode}
          onChange={setCaptchaCode}
          onChallengeReady={handleChallengeReady}
          refreshNonce={refreshNonce}
          variant="admin"
        />

        <button
          type="submit"
          disabled={submitting}
          className="mt-2 inline-flex h-12 w-full items-center justify-center rounded-2xl bg-[#4682B4] px-4 py-3 text-sm font-semibold text-white shadow-[0_18px_40px_rgba(70,130,180,0.28)] transition hover:bg-[#5a9bd2] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? AUTH_UI_COPY.loginSubmitting : AUTH_UI_COPY.adminSubmit}
        </button>
      </form>
    </div>
  )
}
