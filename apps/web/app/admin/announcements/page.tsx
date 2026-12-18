import { listAnnouncements } from "@moto/db"
import { AdminAnnouncementsView } from "@/components/admin/AdminAnnouncementsView"

export const dynamic = "force-dynamic"

export default async function AdminAnnouncementsPage() {
  const announcements = await listAnnouncements()
  return <AdminAnnouncementsView initialAnnouncements={announcements} />
}
