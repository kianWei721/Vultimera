import { redirect } from "next/navigation"
import { canManageOrgMembers } from "@moto/domain"
import { listOrgInvites, listOrgMembersWithUsage } from "@moto/db"
import { resolveSession } from "@/lib/session"
import { MembersManager } from "@/components/admin/MembersManager"

export const dynamic = "force-dynamic"

export default async function AdminMembersPage() {
  const session = await resolveSession()
  if (!session.authenticated) redirect("/admin/login")
  if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) redirect("/generate")

  const [{ tenant, members }, invites] = await Promise.all([
    listOrgMembersWithUsage(session.tenantId),
    listOrgInvites(session.tenantId),
  ])

  return (
    <MembersManager
      initialTenant={tenant}
      initialMembers={members}
      initialInvites={invites}
    />
  )
}
