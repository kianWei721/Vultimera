import { redirect } from "next/navigation"
import { buildDistributorShortLink, canManageOrgMembers } from "@moto/domain"
import { listDistributorsWithStats } from "@moto/db"
import { resolveSession } from "@/lib/session"
import { DistributorsManager } from "@/components/admin/DistributorsManager"

export const dynamic = "force-dynamic"

export default async function AdminDistributorsPage() {
  const session = await resolveSession()
  if (!session.authenticated) redirect("/admin/login")
  if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) redirect("/generate")

  const rows = await listDistributorsWithStats(session.tenantId)
  const items = rows.map((d) => ({
    ...d,
    shortLink: buildDistributorShortLink(d.code),
  }))

  return <DistributorsManager initialItems={items} />
}
