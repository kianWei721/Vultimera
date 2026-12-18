import type { Metadata } from "next"
import { AUTH_UI_COPY, POLICY_COPY } from "@moto/shared"
import { LOGIN_MARK_SRC } from "@/components/ui/VultimeraLogo"
import { PolicyReader } from "../PolicyReader"

export const metadata: Metadata = {
  title: `${POLICY_COPY["ai-guidelines"].title} · ${AUTH_UI_COPY.brand}`,
  icons: { icon: LOGIN_MARK_SRC },
  robots: { index: false },
}

export default function AiGuidelinesPage() {
  return <PolicyReader path="ai-guidelines" />
}
