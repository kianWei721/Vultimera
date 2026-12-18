import type { Metadata } from "next"
import { AUTH_UI_COPY } from "@moto/shared"
import { LOGIN_MARK_SRC } from "@/components/ui/VultimeraLogo"
import { LoginForm } from "@/components/auth/LoginForm"

export const metadata: Metadata = {
  title: `${AUTH_UI_COPY.loginHeading} · ${AUTH_UI_COPY.brand}`,
  icons: { icon: LOGIN_MARK_SRC },
}

export default function LoginPage() {
  return <LoginForm />
}
