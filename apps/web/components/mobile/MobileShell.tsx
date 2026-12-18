import Link from "next/link"
import { MOBILE_COPY } from "@moto/shared"
import type { ReactNode } from "react"
import { CijingLogo } from "@/components/ui/CijingLogo"
import { PorcelainBackdrop } from "@/components/ui/PorcelainBackdrop"

const tabs = ["assets", "workbench", "account", "recharge"] as const
export type MobileTab = (typeof tabs)[number]

export function mobileTab(value: string | string[] | undefined): MobileTab {
  return tabs.find((tab) => tab === value) ?? "workbench"
}

export function mobileHref(tab: MobileTab) {
  return tab === "workbench" ? "/mobile" : `/mobile?tab=${tab}`
}

export function MobileShell({ tab, children }: { tab: MobileTab; children: ReactNode }) {
  return (
    <div className="relative isolate min-h-dvh overflow-x-hidden bg-[#f7f4ee] pb-[calc(4.75rem+env(safe-area-inset-bottom))] text-[#181613]">
      <PorcelainBackdrop intensity="subtle" />
      <header className="relative z-10 border-b border-[#181613]/10 bg-white/80 px-4 py-3 backdrop-blur-xl">
        <Link href="/mobile" className="inline-flex items-center">
          <CijingLogo size={22} />
        </Link>
      </header>
      <div className="relative z-10">{children}</div>
      <nav
        aria-label={MOBILE_COPY.navigation}
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-[#181613]/10 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
      >
        {tabs.map((item) => (
          <Link
            key={item}
            href={mobileHref(item)}
            prefetch={false}
            aria-current={item === tab ? "page" : undefined}
            className={`flex min-h-14 items-center justify-center px-1 text-xs sm:text-sm transition ${
              item === tab
                ? "bg-[#9e753b]/12 font-semibold text-[#855f2a]"
                : "text-[#5f5950] hover:text-[#181613]"
            }`}
          >
            {MOBILE_COPY[item]}
          </Link>
        ))}
      </nav>
    </div>
  )
}
