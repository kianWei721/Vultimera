"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import type { ReactNode } from "react"
import { sanitizeNextPath } from "@moto/domain"

// 找回密码页的品牌和返回入口都只带回已校验的站内目标。
export function RecoveryLoginLink({ children, className }: { children: ReactNode; className?: string }) {
  const nextPath = sanitizeNextPath(useSearchParams().get("next"), "/generate")
  return (
    <Link className={className} href={`/login?next=${encodeURIComponent(nextPath)}`}>
      {children}
    </Link>
  )
}
