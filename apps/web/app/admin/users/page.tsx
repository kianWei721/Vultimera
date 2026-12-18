import { listAdminUsersPage } from "@moto/db"
import { AdminUsersView } from "@/components/admin/AdminUsersView"

export const dynamic = "force-dynamic"

export default async function AdminUsersPage() {
  const data = await listAdminUsersPage({ page: 1, pageSize: 20 })
  return (
    <AdminUsersView
      initialItems={data.items}
      initialTotal={data.total}
      initialPageSize={data.pageSize}
    />
  )
}
