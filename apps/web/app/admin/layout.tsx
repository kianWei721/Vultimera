import { redirect } from "next/navigation"
import type { ReactNode } from "react"
import { AdminShell } from "@/components/admin/AdminShell"
import { resolveSession } from "@/lib/session"

export const dynamic = "force-dynamic"

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session = await resolveSession()
  if (!session.authenticated || session.user.role !== "admin") {
    redirect("/admin/login")
  }
  return <AdminShell user={session.user}>{children}</AdminShell>
}
