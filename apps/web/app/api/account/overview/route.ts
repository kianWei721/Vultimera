import { handleError, ok } from "@/lib/api-response"
import { loadAccountOverview } from "@/lib/account-overview"
import { requireSession } from "@/lib/session"

export async function GET() {
  try {
    const session = await requireSession()
    return ok(await loadAccountOverview(session.tenantId, session.user.id), {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (error) {
    return handleError(error)
  }
}
