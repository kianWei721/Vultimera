import Link from "next/link"
import { redirect } from "next/navigation"
import { CDKEY_COPY } from "@moto/shared"
import { WorkspaceHeader } from "@/components/workspace/WorkspaceHeader"
import { PorcelainBackdrop } from "@/components/ui/PorcelainBackdrop"
import { resolveSession } from "@/lib/session"
import { RedeemDialog } from "../RedeemDialog"

export const dynamic = "force-dynamic"

export default async function RedeemPage() {
  const session = await resolveSession()
  if (!session.authenticated) redirect("/login?next=/account/redeem")
  return (
    <div className="relative isolate min-h-screen bg-[#f7f4ee] text-[#181613]">
      <PorcelainBackdrop intensity="subtle" />
      <WorkspaceHeader user={session.user} pointsBalance={session.user.pointsBalance} />
      <main className="relative z-10 mx-auto max-w-xl space-y-5 px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="cijing-serif text-2xl font-semibold text-[#181613]">{CDKEY_COPY.redeemTitle}</h1>
          {session.user.role === "admin" && (
            <Link className="text-xs font-semibold text-[#9e753b] hover:underline" href="/admin/cdkeys">
              {CDKEY_COPY.manageTitle}
            </Link>
          )}
        </div>
        <RedeemDialog />
      </main>
    </div>
  )
}
