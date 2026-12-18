import { resolveSession } from "@/lib/session"
import { toPublicWorkflowDTO } from "@moto/domain"
import { getPinnedWorkflowIds, listPublishedSystemWorkflows } from "@moto/db"
import { FactoryWorkbench } from "@/components/factory/FactoryWorkbench"
import { unlockedWorkflows } from "@/lib/workflow-access"

export const dynamic = "force-dynamic"

export default async function FactoryPage() {
  const session = await resolveSession()
  const [rawWorkflows, pinnedIds] = await Promise.all([
    listPublishedSystemWorkflows().catch(() => []),
    session.authenticated
      ? getPinnedWorkflowIds(session.tenantId).catch(() => [])
      : Promise.resolve([]),
  ])

  const workflows = rawWorkflows.map(toPublicWorkflowDTO)
  const unlockedIds = session.authenticated
    ? await unlockedWorkflows(session, workflows.map(({ id }) => id))
    : []

  return (
    <FactoryWorkbench
      initialUser={session.authenticated ? session.user : null}
      initialWorkflows={workflows}
      initialPinnedIds={pinnedIds}
      unlockedIds={unlockedIds}
    />
  )
}
