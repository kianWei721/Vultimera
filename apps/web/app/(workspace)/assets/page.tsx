import { resolveSession } from "@/lib/session"
import { resolveMaxGeneratedAssets, toAssetItemDTO } from "@moto/domain"
import { listUserAssets } from "@moto/db"
import { AssetsLibraryView } from "@/components/assets/AssetsLibraryView"

export const dynamic = "force-dynamic"

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string | string[] }>
}) {
  const { group } = await searchParams
  const session = await resolveSession()
  const maxGenerated = resolveMaxGeneratedAssets()
  const initialGroup = group === "store" ? "store" : "all"

  const data = session.authenticated
    ? await listUserAssets(session.tenantId, session.user.id, undefined, initialGroup === "store").catch(() => ({
        assets: [],
        generatedCount: 0,
      }))
    : { assets: [], generatedCount: 0 }

  return (
    <AssetsLibraryView
      key={initialGroup}
      initialGroup={initialGroup}
      initialUser={session.authenticated ? session.user : null}
      initialAssets={data.assets.map(toAssetItemDTO)}
      initialGeneratedCount={data.generatedCount}
      maxGeneratedAssets={maxGenerated}
    />
  )
}
