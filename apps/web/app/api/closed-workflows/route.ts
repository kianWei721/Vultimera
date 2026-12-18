import { listPublishedSystemWorkflows } from "@moto/db"
import { handleError, ok } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { unlockedWorkflows } from "@/lib/workflow-access"

export async function GET() {
  try {
    const session = await requireSession()
    const ids = (await listPublishedSystemWorkflows()).map(({ id }) => id)
    const unlocked = new Set(await unlockedWorkflows(session, ids))
    return ok({ workflows: Object.fromEntries(ids.map((id) => [id, { unlocked: unlocked.has(id) }])) }, {
      headers: { "Cache-Control": "private, no-store" },
    })
  } catch (error) {
    return handleError(error)
  }
}
