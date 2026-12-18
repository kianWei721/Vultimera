import { z } from "zod"
import { STORE_CATEGORY_IDS } from "@moto/shared"
import { BeautyStoreView } from "@/components/store/BeautyStoreView"
import { loadBeautyStore } from "@/lib/beauty-store"
import { resolveSession } from "@/lib/session"

export const dynamic = "force-dynamic"

const categorySchema = z.enum(STORE_CATEGORY_IDS).catch("nose")

export default async function BeautyStorePage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string | string[] }>
}) {
  const { category } = await searchParams
  const session = await resolveSession()
  const store = await loadBeautyStore(categorySchema.parse(category), session.authenticated ? session : null)

  return (
    <BeautyStoreView
      key={store.activeCategoryId}
      store={store}
      user={session.authenticated ? session.user : null}
    />
  )
}
