import { listAdminModelRoutes } from "@moto/db"
import { AdminPricingView } from "@/components/admin/AdminPricingView"

export const dynamic = "force-dynamic"

export default async function AdminPricingPage() {
  const routes = await listAdminModelRoutes()
  return <AdminPricingView initialRoutes={routes} />
}
