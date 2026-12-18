"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useState, type ReactNode } from "react"
import { ADMIN_STORE_COPY, ADMIN_TEMPLATE_COPY, ADMIN_UI_COPY, type SessionUser } from "@moto/shared"
import { CijingLogo } from "@/components/ui/CijingLogo"
import { PorcelainBackdrop } from "@/components/ui/PorcelainBackdrop"
import { LogOutIcon, XIcon } from "@/components/ui/Icons"

const ADMIN_NAV_GROUPS = [
  {
    id: "overview",
    items: [
      { href: "/admin", label: ADMIN_UI_COPY.navOverview, exact: true },
      { href: "/admin/reports", label: ADMIN_UI_COPY.navReports, exact: false },
    ],
  },
  {
    id: "content",
    items: [
      { href: "/admin/workflows", label: ADMIN_UI_COPY.navWorkflows, exact: false },
      { href: "/admin/templates", label: ADMIN_TEMPLATE_COPY.title, exact: false },
      { href: "/admin/store", label: ADMIN_STORE_COPY.title, exact: false },
      { href: "/admin/announcements", label: ADMIN_UI_COPY.navAnnouncements, exact: false },
    ],
  },
  {
    id: "commerce",
    items: [
      { href: "/admin/users", label: ADMIN_UI_COPY.navUsers, exact: false },
      { href: "/admin/members", label: ADMIN_UI_COPY.navMembers, exact: false },
      { href: "/admin/pricing", label: ADMIN_UI_COPY.navPricing, exact: false },
      { href: "/admin/cdkeys", label: ADMIN_UI_COPY.navCdkeys, exact: false },
    ],
  },
  {
    id: "distribution",
    items: [
      { href: "/admin/distributors", label: ADMIN_UI_COPY.navDistributors, exact: false },
      { href: "/admin/payouts", label: ADMIN_UI_COPY.navPayouts, exact: false },
    ],
  },
] as const

export function AdminShell({ user, children }: { user: SessionUser; children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const [loggingOut, setLoggingOut] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await fetch("/api/auth/logout", { method: "POST" })
      router.replace("/admin/login")
      router.refresh()
    } finally {
      setLoggingOut(false)
    }
  }

  const navContent = (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {ADMIN_NAV_GROUPS.map((group, groupIdx) => (
        <div key={group.id} className={groupIdx > 0 ? "border-t border-white/[0.07] pt-4" : ""}>
          <div className="space-y-1">
            {group.items.map((item) => {
              const active = item.exact ? pathname === item.href : pathname.startsWith(item.href)
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setDrawerOpen(false)}
                  className={
                    active
                      ? "flex items-center rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-3 py-2 text-sm font-medium text-[#BAE6FD]"
                      : "flex items-center rounded-xl border border-transparent px-3 py-2 text-sm text-[#94A3B8] transition hover:bg-white/[0.05] hover:text-white"
                  }
                >
                  {item.label}
                </Link>
              )
            })}
          </div>
        </div>
      ))}
    </nav>
  )

  return (
    <div className="relative isolate flex min-h-screen bg-[#07090E] text-[#F8FAFC]">
      <PorcelainBackdrop intensity="subtle" />

      {/* 左侧 240px 固定通透玻璃侧边栏 */}
      <aside className="cijing-glass sticky top-0 z-20 hidden h-screen w-[240px] shrink-0 flex-col border-y-0 border-l-0 lg:flex">
        <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
          <Link href="/admin" className="inline-flex items-center gap-2">
            <CijingLogo size={22} />
          </Link>
          <span className="rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2 py-0.5 text-[10px] font-medium text-[#7DD3FC]">
            {ADMIN_UI_COPY.brandSuffix}
          </span>
        </div>

        {navContent}

        <div className="space-y-2 border-t border-white/10 p-3 text-xs">
          <Link
            href="/generate"
            className="flex w-full items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-[#CBD5E1] transition hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
          >
            {ADMIN_UI_COPY.backToWorkspace}
          </Link>
          <div className="flex items-center justify-between gap-2 px-1 pt-1">
            <span className="truncate text-[#94A3B8]">{user.nickname ?? user.email ?? user.phone}</span>
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              title={ADMIN_UI_COPY.logout}
              aria-label={ADMIN_UI_COPY.logout}
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#94A3B8] transition hover:text-white disabled:opacity-50"
            >
              <LogOutIcon size={14} />
            </button>
          </div>
        </div>
      </aside>

      {/* 小屏移动端抽屉 */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-50 flex bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setDrawerOpen(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="cijing-elevated flex h-full w-[260px] flex-col"
          >
            <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
              <CijingLogo size={22} />
              <button
                type="button"
                aria-label="关闭导航"
                onClick={() => setDrawerOpen(false)}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-[#94A3B8]"
              >
                <XIcon size={16} />
              </button>
            </div>
            {navContent}
          </div>
        </div>
      ) : null}

      {/* 右侧主内容区 */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-white/[0.08] bg-[#0B0F17]/75 px-4 backdrop-blur-2xl lg:hidden">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="打开导航"
              onClick={() => setDrawerOpen(true)}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-white"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path strokeLinecap="round" d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            <CijingLogo size={22} />
          </div>
          <Link
            href="/generate"
            className="rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs text-[#CBD5E1]"
          >
            {ADMIN_UI_COPY.backToWorkspace}
          </Link>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  )
}
