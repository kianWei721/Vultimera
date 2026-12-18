import Link from "next/link"
import { ADMIN_UI_COPY } from "@moto/shared"
import { getAdminOverviewStats } from "@moto/db"

export const dynamic = "force-dynamic"

export default async function AdminDashboardPage() {
  const stats = await getAdminOverviewStats()
  const cards = [
    { label: ADMIN_UI_COPY.statUsers, value: String(stats.totalUsers), href: "/admin/users" },
    { label: ADMIN_UI_COPY.statActiveUsers, value: String(stats.activeUsers), href: "/admin/users" },
    { label: ADMIN_UI_COPY.statWorkflows, value: String(stats.publishedWorkflows), href: "/admin/workflows" },
    { label: ADMIN_UI_COPY.statTasks, value: String(stats.totalTasks), href: "/admin/pricing" },
    { label: ADMIN_UI_COPY.statRechargeCny, value: String(stats.totalRechargeCny), href: "/admin/users" },
  ]

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h1 className="text-2xl font-bold text-white">{ADMIN_UI_COPY.overviewTitle}</h1>
        <p className="mt-1 text-xs text-white/60">{ADMIN_UI_COPY.overviewSubtitle}</p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {cards.map((c) => (
          <Link
            key={c.label}
            href={c.href}
            className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 transition hover:border-[#66a7ea]/50 hover:bg-white/[0.05]"
          >
            <p className="text-xs text-white/55">{c.label}</p>
            <p className="mt-2 text-2xl font-bold text-[#9ed0ff]">{c.value}</p>
          </Link>
        ))}
      </section>
    </div>
  )
}
