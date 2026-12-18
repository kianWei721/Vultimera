import { redirect } from "next/navigation"
import { buildBusinessReport } from "@moto/domain"
import { loadAdminBusinessReports } from "@moto/db"
import { resolveSession } from "@/lib/session"
import { ReportsDashboard } from "@/components/admin/ReportsDashboard"

export const dynamic = "force-dynamic"

export default async function AdminReportsPage() {
  const session = await resolveSession()
  if (!session.authenticated) redirect("/admin/login")
  if (session.user.role !== "admin") redirect("/generate")

  const raw = await loadAdminBusinessReports({ from: null, to: null })
  const report = buildBusinessReport({
    fromLabel: null,
    toLabel: null,
    marginDaily: raw.marginDaily,
    distributorDaily: raw.distributorDaily,
    tenantRanking: raw.tenantRanking,
    rawControlTotals: raw.rawControlTotals,
  })

  return <ReportsDashboard initialReport={report} />
}
