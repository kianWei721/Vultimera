import type { Metadata } from "next"
import { AUTH_UI_COPY } from "@moto/shared"
import { RegisterForm } from "@/components/auth/RegisterForm"
import { LOGIN_MARK_SRC } from "@/components/ui/VultimeraLogo"

export const metadata: Metadata = {
  title: `${AUTH_UI_COPY.registerHeading} · ${AUTH_UI_COPY.brand}`,
  icons: { icon: LOGIN_MARK_SRC },
}

export default function RegisterPage() {
  return <RegisterForm />
}
