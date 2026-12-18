"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import {
  AUTH_UI_COPY,
  ERROR_MESSAGE,
  GENERATE_UI_COPY,
  STORE_COPY,
  STORE_TIERS,
  type BeautyStoreDTO,
  type SessionUser,
  type StoreProductDTO,
  type StoreTier,
} from "@moto/shared"
import { WorkspaceHeader } from "@/components/workspace/WorkspaceHeader"
import { CijingLogo } from "@/components/ui/CijingLogo"
import { PorcelainBackdrop } from "@/components/ui/PorcelainBackdrop"
import { XIcon } from "@/components/ui/Icons"

const loginHref = "/login?next=/beauty-store"
const assetsHref = "/assets?group=store"

function RefreshCountdown({ nextRefreshAt }: { nextRefreshAt: string }) {
  const router = useRouter()
  const [seconds, setSeconds] = useState<number | null>(null)

  useEffect(() => {
    const deadline = Date.parse(nextRefreshAt)
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setSeconds(remaining)
      if (remaining === 0) {
        window.clearInterval(interval)
        router.refresh()
      }
    }
    const interval = window.setInterval(tick, 1000)
    tick()
    return () => window.clearInterval(interval)
  }, [nextRefreshAt, router])

  const clock =
    seconds === null
      ? "--:--:--"
      : [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
          .map((part) => String(part).padStart(2, "0"))
          .join(":")

  return (
    <div className="cijing-glass flex items-baseline gap-3 rounded-xl px-3.5 py-2 text-xs">
      <span className="text-[#94A3B8]">{STORE_COPY.refresh}</span>
      <time dateTime={nextRefreshAt} className="font-mono font-semibold tabular-nums text-[#7DD3FC]">
        {clock}
      </time>
    </div>
  )
}

export function BeautyStoreView({ store, user }: { store: BeautyStoreDTO; user: SessionUser | null }) {
  const router = useRouter()
  const [pending, setPending] = useState<{ id: string; tier: StoreTier } | null>(null)
  const [newPurchases, setNewPurchases] = useState<string[]>([])
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null)
  const [selectedProduct, setSelectedProduct] = useState<StoreProductDTO | null>(null)
  const [selectedTier, setSelectedTier] = useState<StoreTier>("pro")

  const purchasedIds = new Set([...store.purchases.map(({ productId }) => productId), ...newPurchases])

  async function buy(product: StoreProductDTO, tier: StoreTier) {
    setPending({ id: product.id, tier })
    setFeedback(null)
    try {
      const catalog = await fetch(`/api/beauty-store?category=${product.categoryId}`, { cache: "no-store" })
      if (!catalog.ok) throw new Error()
      const latest = ((await catalog.json()) as BeautyStoreDTO).products.find(({ id }) => id === product.id)
      const shownPrice = tier === "base" ? product.basePricePoints : product.proPricePoints
      const currentPrice = tier === "base" ? latest?.basePricePoints : latest?.proPricePoints
      if (currentPrice !== shownPrice) {
        setFeedback({ error: true, message: STORE_COPY.offerChanged })
        router.refresh()
        return
      }
      const response = await fetch(`/api/beauty-store/${product.id}/purchase`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId: product.categoryId, tier }),
      })
      if (response.status === 401) {
        router.push(loginHref)
        return
      }
      if (!response.ok) {
        const data: { error?: string } = await response.json().catch(() => ({}))
        if (response.status === 409) router.refresh()
        setFeedback({ error: true, message: data.error ?? ERROR_MESSAGE.INTERNAL })
        return
      }
      setNewPurchases((current) => [...current, product.id])
      setFeedback({ error: false, message: STORE_COPY.purchaseSuccess })
      router.refresh()
    } catch {
      setFeedback({ error: true, message: ERROR_MESSAGE.INTERNAL })
    } finally {
      setPending(null)
    }
  }

  function openDrawer(product: StoreProductDTO) {
    setSelectedProduct(product)
    setSelectedTier(product.proPricePoints > 0 ? "pro" : "base")
  }

  return (
    <div className="relative isolate min-h-screen bg-[#07090E] text-[#F8FAFC]">
      <PorcelainBackdrop intensity="subtle" />
      {user ? (
        <WorkspaceHeader user={user} pointsBalance={user.pointsBalance} />
      ) : (
        <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0F17]/75 backdrop-blur-2xl">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between px-4 sm:px-6">
            <Link href="/beauty-store" className="inline-flex items-center">
              <CijingLogo size={24} />
            </Link>
            <Link href={loginHref} className="cijing-cta rounded-xl px-4 py-1.5 text-xs font-semibold">
              {AUTH_UI_COPY.loginSubmit}
            </Link>
          </div>
        </header>
      )}

      <main className="relative z-10 mx-auto max-w-[1440px] space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="bg-gradient-to-b from-white to-[#94A3B8] bg-clip-text text-3xl font-semibold tracking-tight text-transparent">
              {GENERATE_UI_COPY.navStore}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {user ? (
              <Link
                href={assetsHref}
                className="cijing-glass inline-flex h-9 items-center rounded-xl px-3.5 text-xs font-medium text-[#E2E8F0] transition hover:border-[#38BDF8]/40 hover:text-white"
              >
                {STORE_COPY.viewAssets}
              </Link>
            ) : null}
            <RefreshCountdown key={store.refreshKey} nextRefreshAt={store.nextRefreshAt} />
          </div>
        </div>

        {/* 单行可横滑极简发光下划线分类栏 */}
        <nav
          aria-label={GENERATE_UI_COPY.navStore}
          className="cijing-scroll flex items-center gap-1 overflow-x-auto border-b border-white/10"
        >
          {store.categories.map(({ id, label, availableCount }) => {
            const active = id === store.activeCategoryId
            return (
              <Link
                key={id}
                href={`/beauty-store?category=${id}`}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "relative flex shrink-0 items-baseline gap-1.5 px-3.5 py-3 text-sm font-medium text-white after:absolute after:inset-x-3 after:bottom-0 after:h-[2px] after:bg-[#38BDF8] after:shadow-[0_0_10px_rgba(56,189,248,0.8)]"
                    : "flex shrink-0 items-baseline gap-1.5 px-3.5 py-3 text-sm text-[#94A3B8] transition hover:text-white"
                }
              >
                <span>{label}</span>
                <span className="font-mono text-xs tabular-nums opacity-70">{availableCount}</span>
              </Link>
            )
          })}
        </nav>

        {feedback ? (
          <p
            role={feedback.error ? "alert" : "status"}
            className={
              feedback.error
                ? "rounded-xl border border-[#F87171]/30 bg-[#F87171]/10 px-4 py-2.5 text-xs text-[#FCA5A5]"
                : "rounded-xl border border-[#34D399]/30 bg-[#34D399]/10 px-4 py-2.5 text-xs text-[#A7F3D0]"
            }
          >
            {feedback.message}
          </p>
        ) : null}

        {store.products.length === 0 ? (
          <p className="cijing-glass rounded-2xl py-20 text-center text-sm text-[#94A3B8]">{STORE_COPY.empty}</p>
        ) : (
          <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {store.products.map((product) => {
              const isPurchased = purchasedIds.has(product.id)
              const minPrice =
                product.basePricePoints > 0 && product.proPricePoints > 0
                  ? Math.min(product.basePricePoints, product.proPricePoints)
                  : Math.max(product.basePricePoints, product.proPricePoints)
              return (
                <article
                  key={product.id}
                  onClick={() => openDrawer(product)}
                  className="cijing-glass cijng-card group cursor-pointer overflow-hidden rounded-2xl transition hover:border-[#38BDF8]/40"
                >
                  {product.coverImage ? (
                    <div className="relative overflow-hidden bg-[#0F141E]">
                      <img
                        src={product.coverImage}
                        alt=""
                        loading="lazy"
                        className="aspect-[4/3] w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                      />
                      <span className="absolute left-3 top-3 rounded-md border border-white/15 bg-[#07090E]/70 px-2 py-0.5 font-mono text-[11px] text-[#CBD5E1] backdrop-blur-md">
                        {product.code}
                      </span>
                      {isPurchased ? (
                        <span className="absolute right-3 top-3 rounded-md border border-[#34D399]/35 bg-[#07090E]/75 px-2 py-0.5 text-[11px] font-medium text-[#6EE7B7] backdrop-blur-md">
                          {STORE_COPY.purchased}
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="space-y-3 p-5">
                    <div>
                      <h2 className="text-base font-semibold text-white transition group-hover:text-[#BAE6FD]">
                        {product.title}
                      </h2>
                      {product.description ? (
                        <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-[#94A3B8]">
                          {product.description}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between border-t border-white/10 pt-3 text-xs">
                      <span className="font-mono font-semibold tabular-nums text-[#E2B979]">
                        {minPrice > 0 ? `${minPrice} ${GENERATE_UI_COPY.pointsUnit}` : STORE_COPY.unavailable}
                      </span>
                      <span className="font-medium text-[#7DD3FC] group-hover:underline">
                        {isPurchased ? STORE_COPY.viewAssets : STORE_COPY.buy}
                      </span>
                    </div>
                  </div>
                </article>
              )
            })}
          </section>
        )}
      </main>

      {/* 右侧通透玻璃详情抽屉 */}
      {selectedProduct ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
          onClick={() => setSelectedProduct(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selectedProduct.title}
            onClick={(e) => e.stopPropagation()}
            className="cijing-elevated flex h-full w-full max-w-[440px] flex-col overflow-y-auto p-6"
          >
            <div className="mb-5 flex items-center justify-between">
              <span className="rounded-md border border-white/10 bg-white/[0.05] px-2.5 py-1 font-mono text-xs text-[#7DD3FC]">
                {selectedProduct.code}
              </span>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setSelectedProduct(null)}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-[#94A3B8] transition hover:text-white"
              >
                <XIcon size={15} />
              </button>
            </div>

            {selectedProduct.coverImage ? (
              <img
                src={selectedProduct.coverImage}
                alt=""
                className="mb-5 aspect-[4/3] w-full rounded-xl border border-white/10 object-cover"
              />
            ) : null}

            <h2 className="text-xl font-semibold text-white">{selectedProduct.title}</h2>
            {selectedProduct.description ? (
              <p className="mt-2 text-xs leading-6 text-[#94A3B8]">{selectedProduct.description}</p>
            ) : null}

            <div className="mt-6 flex-1 space-y-2.5">
              {STORE_TIERS.map((tier) => {
                const price = tier === "base" ? selectedProduct.basePricePoints : selectedProduct.proPricePoints
                const count = tier === "base" ? selectedProduct.baseAssetCount : selectedProduct.proAssetCount
                const label = tier === "base" ? STORE_COPY.base : STORE_COPY.pro
                const active = selectedTier === tier
                return (
                  <button
                    key={tier}
                    type="button"
                    disabled={price <= 0}
                    onClick={() => setSelectedTier(tier)}
                    className={
                      active
                        ? "flex w-full cursor-pointer items-center justify-between rounded-xl border border-[#38BDF8]/70 bg-[#38BDF8]/12 p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-40"
                        : "flex w-full cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] p-4 text-left transition hover:border-white/20 disabled:cursor-not-allowed disabled:opacity-40"
                    }
                  >
                    <div>
                      <p className="text-sm font-medium text-white">{label}</p>
                      {count !== undefined && count > 0 ? (
                        <p className="mt-0.5 text-xs text-[#94A3B8]">{STORE_COPY.assetCount(count)}</p>
                      ) : null}
                    </div>
                    <span className="font-mono text-sm font-semibold tabular-nums text-[#E2B979]">
                      {price > 0 ? `${price} ${GENERATE_UI_COPY.pointsUnit}` : STORE_COPY.unavailable}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="mt-6 border-t border-white/10 pt-4">
              {purchasedIds.has(selectedProduct.id) ? (
                <Link
                  href={assetsHref}
                  className="cijing-cta flex h-11 w-full items-center justify-center rounded-xl text-sm font-semibold"
                >
                  {STORE_COPY.purchased} · {STORE_COPY.viewAssets}
                </Link>
              ) : user ? (
                <button
                  type="button"
                  disabled={
                    pending !== null ||
                    (selectedTier === "base" ? selectedProduct.basePricePoints : selectedProduct.proPricePoints) <= 0
                  }
                  onClick={() => void buy(selectedProduct, selectedTier)}
                  className="cijing-cta flex h-11 w-full cursor-pointer items-center justify-center rounded-xl text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {pending?.id === selectedProduct.id
                    ? STORE_COPY.buying
                    : `${STORE_COPY.buy} ${selectedTier === "base" ? STORE_COPY.base : STORE_COPY.pro}`}
                </button>
              ) : (
                <Link
                  href={loginHref}
                  className="cijing-cta flex h-11 w-full items-center justify-center rounded-xl text-sm font-semibold"
                >
                  {AUTH_UI_COPY.loginSubmit}
                </Link>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
