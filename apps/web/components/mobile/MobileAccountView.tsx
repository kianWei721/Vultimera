"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { CDKEY_COPY, GENERATE_MESSAGE, GENERATE_UI_COPY, MOBILE_COPY, type SessionUser } from "@moto/shared"

export function MobileAccountView({ user }: { user: SessionUser }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function logout() {
    setPending(true)
    setError(null)
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" })
      if (!response.ok) throw new Error("logout_failed")
      router.replace("/login?next=/mobile")
      router.refresh()
    } catch {
      setError(GENERATE_MESSAGE.logoutFailed)
      setPending(false)
    }
  }

  return (
    <main className="mx-auto max-w-lg space-y-5 px-4 py-6">
      <h1 className="text-2xl font-semibold text-[#181613]">{MOBILE_COPY.account}</h1>
      <section className="cijing-glass space-y-2 rounded-2xl p-4">
        <p className="break-words text-lg font-semibold text-[#181613]">{user.nickname ?? user.email ?? user.phone}</p>
        <p className="text-sm font-medium tabular-nums text-[#9e753b]">
          {GENERATE_UI_COPY.balanceLabel} {user.pointsBalance} {GENERATE_UI_COPY.pointsUnit}
        </p>
        <p className="text-xs text-[#5f5950]">{MOBILE_COPY.sharedAccountNotice}</p>
      </section>
      <div className="flex flex-wrap gap-3 text-sm">
        <Link
          href="/account/redeem"
          className="rounded-xl border border-[#181613]/12 bg-white/80 px-3.5 py-2 font-medium text-[#181613] hover:border-[#9e753b]/50"
        >
          {CDKEY_COPY.redeemTitle}
        </Link>
        <Link
          href="/factory"
          className="rounded-xl border border-[#181613]/12 bg-white/80 px-3.5 py-2 font-medium text-[#181613] hover:border-[#9e753b]/50"
        >
          {MOBILE_COPY.desktop}
        </Link>
        <button
          type="button"
          disabled={pending}
          className="rounded-xl border border-[#181613]/12 bg-white/80 px-3.5 py-2 font-medium text-[#5f5950] hover:text-[#181613] disabled:opacity-50"
          onClick={() => void logout()}
        >
          {GENERATE_UI_COPY.logoutButton}
        </button>
      </div>
      {error ? (
        <p className="text-sm text-rose-700" role="alert">
          {error}
        </p>
      ) : null}
    </main>
  )
}
