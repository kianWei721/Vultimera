"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useState } from "react"
import { GENERATE_MESSAGE, GENERATE_UI_COPY, RECHARGE_COPY, type SessionUser } from "@moto/shared"
import { CijingLogo } from "@/components/ui/CijingLogo"
import { CoinsIcon, LogOutIcon, XIcon } from "@/components/ui/Icons"

interface WorkspaceHeaderProps {
  user: SessionUser | null
  pointsBalance: number
}

const NAV_ITEMS = [
  { href: "/generate", label: GENERATE_UI_COPY.navGenerate },
  { href: "/factory", label: GENERATE_UI_COPY.navFactory },
  { href: "/assets", label: GENERATE_UI_COPY.navAssets },
  { href: "/beauty-store", label: GENERATE_UI_COPY.navStore },
] as const

export function WorkspaceHeader({ user, pointsBalance }: WorkspaceHeaderProps) {
  const pathname = usePathname()
  const router = useRouter()
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutErr, setLogoutErr] = useState<string | null>(null)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  async function handleLogout() {
    setLoggingOut(true)
    setLogoutErr(null)
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" })
      if (!res.ok) throw new Error("logout_failed")
      router.push("/login")
      router.refresh()
    } catch {
      setLogoutErr(GENERATE_MESSAGE.logoutFailed)
    } finally {
      setLoggingOut(false)
    }
  }

  const displayName = user?.nickname ?? user?.email ?? user?.phone ?? ""
  const initialChar = displayName ? displayName.slice(0, 1).toUpperCase() : "U"

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0F17]/75 backdrop-blur-2xl">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex h-full items-center gap-8">
          <Link
            href="/generate"
            className="rounded-md transition hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
          >
            <CijingLogo size={24} />
          </Link>

          <nav className="hidden h-full items-center gap-1 md:flex" aria-label={GENERATE_UI_COPY.navGenerate}>
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`)
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={
                    active
                      ? "relative flex h-full items-center px-3.5 text-sm font-medium text-white after:absolute after:inset-x-3 after:bottom-0 after:h-[2px] after:bg-[#38BDF8] after:shadow-[0_0_10px_rgba(56,189,248,0.85)]"
                      : "relative flex h-full items-center px-3.5 text-sm text-[#94A3B8] transition hover:text-white"
                  }
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          {logoutErr ? <span className="text-xs text-[#FCA5A5]">{logoutErr}</span> : null}

          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs backdrop-blur-md">
            <CoinsIcon size={14} className="text-[#E2B979]" />
            <span className="font-semibold tabular-nums text-[#E2B979]">{pointsBalance}</span>
            <span className="text-[#94A3B8]">{GENERATE_UI_COPY.pointsUnit}</span>
            {user ? (
              <>
                <span className="h-3 w-px bg-white/15" aria-hidden="true" />
                <Link
                  href="/account/recharge"
                  className="font-medium text-white transition hover:text-[#7DD3FC]"
                >
                  {RECHARGE_COPY.title}
                </Link>
              </>
            ) : null}
          </div>

          {user ? (
            <div className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-1 pr-3 text-xs text-[#CBD5E1] sm:flex">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#38BDF8]/15 text-[11px] font-semibold text-[#7DD3FC]">
                {initialChar}
              </span>
              <span className="max-w-[120px] truncate text-[#F8FAFC]">{displayName}</span>
            </div>
          ) : null}

          <button
            type="button"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
            title={GENERATE_UI_COPY.logoutButton}
            aria-label={GENERATE_UI_COPY.logoutButton}
            className="hidden h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#94A3B8] transition hover:border-white/20 hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] disabled:opacity-45 sm:inline-flex"
          >
            <LogOutIcon size={15} />
          </button>

          <button
            type="button"
            aria-label={GENERATE_UI_COPY.navMenuToggle}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-white md:hidden"
          >
            {mobileMenuOpen ? (
              <XIcon size={17} />
            ) : (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path strokeLinecap="round" d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {mobileMenuOpen ? (
        <div className="border-t border-white/10 bg-[#0B0F17]/95 px-4 py-3 backdrop-blur-2xl md:hidden">
          <div className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`)
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={
                    active
                      ? "rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-3 py-2.5 text-sm font-medium text-[#7DD3FC]"
                      : "rounded-lg px-3 py-2.5 text-sm text-[#94A3B8] hover:bg-white/[0.05] hover:text-white"
                  }
                >
                  {item.label}
                </Link>
              )
            })}
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              className="mt-1 flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2.5 text-left text-sm text-[#94A3B8] hover:bg-white/[0.05]"
            >
              <LogOutIcon size={15} />
              <span>{GENERATE_UI_COPY.logoutButton}</span>
            </button>
          </div>
        </div>
      ) : null}
    </header>
  )
}
