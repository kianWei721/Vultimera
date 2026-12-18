import { redirect } from "next/navigation"
import { getPinnedWorkflowIds, listPublishedSystemWorkflows, listUserAssets } from "@moto/db"
import { resolveMaxGeneratedAssets, toAssetItemDTO, toPublicWorkflowDTO } from "@moto/domain"
import { AssetsLibraryView } from "@/components/assets/AssetsLibraryView"
import { FactoryWorkbench } from "@/components/factory/FactoryWorkbench"
import { MobileAccountView } from "@/components/mobile/MobileAccountView"
import { MobileShell, mobileHref, mobileTab, type MobileTab } from "@/components/mobile/MobileShell"
import { RechargeView } from "@/components/recharge/RechargeView"
import { isAlipayEnabled } from "@/lib/alipay"
import { canRecharge, currentRechargeOrders } from "@/lib/recharge"
import { isWechatEnabled } from "@/lib/wechat-pay"
import { resolveSession, type AuthenticatedSession } from "@/lib/session"
import { unlockedWorkflows } from "@/lib/workflow-access"

export const dynamic = "force-dynamic"

async function MobileTabContent({ tab, session }: { tab: MobileTab; session: AuthenticatedSession }) {
  const { tenantId, user } = session
  switch (tab) {
    case "assets": {
      const { assets, generatedCount } = await listUserAssets(tenantId, user.id)
      return <AssetsLibraryView embedded initialGroup="all" initialAssets={assets.map(toAssetItemDTO)} initialUser={user} initialGeneratedCount={generatedCount} maxGeneratedAssets={resolveMaxGeneratedAssets()} />
    }
    case "account":
      return <MobileAccountView user={user} />
    case "recharge":
      return <RechargeView embedded user={user} initialOrders={await currentRechargeOrders(session)} alipayEnabled={isAlipayEnabled()} wechatEnabled={isWechatEnabled()} allowed={canRecharge(session)} />
    case "workbench": {
      const [workflows, pinnedIds] = await Promise.all([
        listPublishedSystemWorkflows(),
        getPinnedWorkflowIds(tenantId),
      ])
      const unlockedIds = await unlockedWorkflows(session, workflows.map(({ id }) => id))
      return (
        <FactoryWorkbench
          embedded
          resumeStorageKey={`moto_mobile_run_v1:${tenantId}:${user.id}`}
          initialUser={user}
          initialWorkflows={workflows.map(toPublicWorkflowDTO)}
          initialPinnedIds={pinnedIds}
          unlockedIds={unlockedIds}
        />
      )
    }
  }
}

export default async function MobilePage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const tab = mobileTab((await searchParams).tab)
  const session = await resolveSession()
  if (!session.authenticated) redirect(`/login?next=${encodeURIComponent(mobileHref(tab))}`)
  return (
    <MobileShell tab={tab}>
      <MobileTabContent key={`${session.user.id}:${tab}`} tab={tab} session={session} />
    </MobileShell>
  )
}
