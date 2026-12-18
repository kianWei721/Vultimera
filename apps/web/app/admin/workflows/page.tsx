import { listAdminWorkflows } from "@moto/db"
import { AdminWorkflowsView } from "@/components/admin/AdminWorkflowsView"

export const dynamic = "force-dynamic"

export default async function AdminWorkflowsPage() {
  const rows = await listAdminWorkflows()
  return (
    <AdminWorkflowsView
      initialRows={rows.map((r) => ({
        id: r.id,
        title: r.title,
        subtitle: r.subtitle,
        status: r.status,
        sortWeight: r.sortWeight,
        unlockPricePoints: r.unlockPricePoints,
        stepCount: r.stepCount,
      }))}
    />
  )
}
