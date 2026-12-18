import { redirect } from "next/navigation"
import { RechargeView } from "@/components/recharge/RechargeView"
import { isAlipayEnabled } from "@/lib/alipay"
import { canRecharge, currentRechargeOrders } from "@/lib/recharge"
import { isWechatEnabled } from "@/lib/wechat-pay"
import { resolveSession } from "@/lib/session"

export const dynamic = "force-dynamic"

export default async function RechargePage() {
  const session = await resolveSession()
  if (!session.authenticated) redirect("/login?next=/account/recharge")
  return (
    <RechargeView
      user={session.user}
      initialOrders={await currentRechargeOrders(session)}
      alipayEnabled={isAlipayEnabled()}
      wechatEnabled={isWechatEnabled()}
      allowed={canRecharge(session)}
    />
  )
}
