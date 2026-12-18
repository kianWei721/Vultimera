import { resolveSession } from "@/lib/session"
import { buildModelCatalogFromRoutes } from "@moto/domain"
import { listPublicGenerateTemplates, listPublicModelRoutes, listRecentUserTasks } from "@moto/db"
import type { TaskStatus } from "@moto/shared"
import { GenerateWorkbench, type ClientTaskItem } from "@/components/generate/GenerateWorkbench"

export const dynamic = "force-dynamic"

export default async function GeneratePage() {
  const session = await resolveSession()
  const [routeRows, recent, templates] = await Promise.all([
    listPublicModelRoutes().catch(() => []),
    session.authenticated
      ? listRecentUserTasks(session.tenantId, session.user.id).catch(() => ({ tasks: [], assets: [] }))
      : Promise.resolve({ tasks: [], assets: [] }),
    listPublicGenerateTemplates().catch(() => []),
  ])

  const models = buildModelCatalogFromRoutes(routeRows)
  const initialTasks: ClientTaskItem[] = recent.tasks.map((t) => ({
    ...t,
    status: t.status as TaskStatus,
  }))

  return (
    <GenerateWorkbench
      initialUser={session.authenticated ? session.user : null}
      initialModels={models}
      initialTasks={initialTasks}
      initialTemplates={templates}
    />
  )
}
