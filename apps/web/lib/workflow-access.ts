import { hasWorkflowGrant, listGrantedWorkflowIds } from "@moto/db"
import { hasGenerateAccess } from "@moto/domain"
import { AppError } from "@moto/shared"
import type { AuthenticatedSession } from "./session"

export async function requireWorkflowAccess(session: AuthenticatedSession, workflowId: string) {
  if (hasGenerateAccess(session.access)) return
  if (!await hasWorkflowGrant({ tenantId: session.tenantId, userId: session.user.id }, workflowId)) {
    throw new AppError("NO_ACCESS_PERMISSION")
  }
}

export async function unlockedWorkflows(session: AuthenticatedSession, workflowIds: string[]) {
  if (hasGenerateAccess(session.access)) return workflowIds
  const granted = new Set(await listGrantedWorkflowIds({ tenantId: session.tenantId, userId: session.user.id }))
  return workflowIds.filter((id) => granted.has(id))
}
