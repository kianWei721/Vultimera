import { redirect } from "next/navigation"
import { canManageOrgMembers } from "@moto/domain"
import { listPayoutRecords } from "@moto/db"
import { resolveSession } from "@/lib/session"
import { PayoutsManager } from "@/components/admin/PayoutsManager"

export const dynamic = "force-dynamic"

export default async function AdminPayoutsPage() {
  const session = await resolveSession()
  if (!session.authenticated) redirect("/admin/login")
  if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) redirect("/generate")

  const payouts = await listPayoutRecords(session.tenantId)
  return <PayoutsManager initialItems={payouts} />
}
