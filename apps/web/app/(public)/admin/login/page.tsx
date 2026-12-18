import { AUTH_UI_COPY } from "@moto/shared"
import { AdminLoginForm } from "@/components/auth/AdminLoginForm"

const ADMIN_CARDS = [
  {
    eyebrow: AUTH_UI_COPY.adminCard1Eyebrow,
    title: AUTH_UI_COPY.adminCard1Title,
    desc: AUTH_UI_COPY.adminCard1Desc,
  },
  {
    eyebrow: AUTH_UI_COPY.adminCard2Eyebrow,
    title: AUTH_UI_COPY.adminCard2Title,
    desc: AUTH_UI_COPY.adminCard2Desc,
  },
  {
    eyebrow: AUTH_UI_COPY.adminCard3Eyebrow,
    title: AUTH_UI_COPY.adminCard3Title,
    desc: AUTH_UI_COPY.adminCard3Desc,
  },
] as const

export default function AdminLoginPage() {
  return (
    <main className="moto-admin-dot-field relative isolate min-h-screen overflow-hidden text-white">
      <div className="relative z-10 mx-auto grid min-h-screen max-w-[1440px] gap-10 px-6 py-8 lg:grid-cols-[1.04fr_0.96fr] lg:px-14">
        <section className="flex flex-col justify-between gap-10">
          <div>
            <p className="text-[12px] uppercase tracking-[0.35em] text-[#b7dcf8]">{AUTH_UI_COPY.brandLower}</p>
            <h1 className="mt-6 max-w-4xl text-5xl font-semibold leading-[1.06] tracking-tight sm:text-6xl">
              {AUTH_UI_COPY.adminHeroLine1}
              <br />
              {AUTH_UI_COPY.adminHeroLine2}
              <br />
              {AUTH_UI_COPY.adminHeroLine3}
            </h1>
            <p className="mt-7 max-w-2xl text-lg leading-8 text-white/60">{AUTH_UI_COPY.adminHeroDesc}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {ADMIN_CARDS.map((card) => (
              <div
                key={card.eyebrow}
                className="rounded-[28px] border border-white/10 bg-white/5 p-5 backdrop-blur-xl"
              >
                <p className="text-[11px] uppercase tracking-[0.28em] text-white/35">{card.eyebrow}</p>
                <p className="mt-3 text-xl font-semibold">{card.title}</p>
                <p className="mt-2 text-sm leading-7 text-white/55">{card.desc}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="flex items-center justify-center">
          <AdminLoginForm />
        </section>
      </div>
    </main>
  )
}
