import { redirect } from "next/navigation"
import { listAdminCdkeyBatches, listAdminCdkeys, listPublishedSystemWorkflows } from "@moto/db"
import { CDKEY_COPY } from "@moto/shared"
import { AdminCdkeyView } from "@/components/cdkey/AdminCdkeyView"
import { toCdkeyRecord } from "@/lib/cdkey"
import { resolveSession } from "@/lib/session"

export const dynamic = "force-dynamic"

export default async function AdminCdkeysPage() {
  const session = await resolveSession()
  if (!session.authenticated || session.user.role !== "admin") redirect("/admin/login")
  const [batches, workflows] = await Promise.all([
    listAdminCdkeyBatches(session.tenantId),
    listPublishedSystemWorkflows(),
  ])
  const keys = batches[0] ? await listAdminCdkeys(session.tenantId, batches[0]) : []
  return (
    <main className="mx-auto min-h-screen max-w-5xl space-y-6 px-4 py-8 text-white">
      <h1 className="text-2xl font-semibold">{CDKEY_COPY.manageTitle}</h1>
      <AdminCdkeyView
        initialRecords={keys.map(toCdkeyRecord)}
        initialBatches={batches}
        workflows={workflows.map(({ id, title }) => ({ id, title }))}
      />
    </main>
  )
}
