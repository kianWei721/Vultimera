"use client"

import { useEffect, useState, type FormEvent } from "react"
import type { AdminStoreProduct, AdminStoreProductFields } from "@moto/db"
import {
  ADMIN_STORE_COPY as COPY, DEFAULT_STORE_BASE_POINTS, ERROR_MESSAGE, STORE_CATEGORY_IDS, STORE_CATEGORY_LABEL,
  type StoreCategoryId,
} from "@moto/shared"

const endpoint = "/api/admin/store-products"
const control = "w-full rounded-lg border border-white/15 bg-[#101319] px-3 py-2 text-sm"
const button = "rounded-lg border border-white/15 px-3 py-2 text-sm hover:bg-white/10 disabled:opacity-40"
const emptyProduct: AdminStoreProductFields = {
  title: "", categoryId: "nose", description: null, coverUrl: null, baseAssetCount: 0, proAssetCount: 0,
  basePoints: DEFAULT_STORE_BASE_POINTS, proPoints: 0, enabled: false,
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) throw new Error(body?.error ?? ERROR_MESSAGE.INTERNAL)
  return body as T
}

function categoryOptions() {
  return STORE_CATEGORY_IDS.map((id) => <option key={id} value={id}>{STORE_CATEGORY_LABEL[id]}</option>)
}

function ProductForm({ product, busy, onSave, onClose }: {
  product: AdminStoreProduct | null
  busy: boolean
  onSave: (id: string | undefined, values: Partial<AdminStoreProductFields> & { code?: string }) => Promise<void>
  onClose: () => void
}) {
  const [code, setCode] = useState(product?.code ?? "")
  const [initial] = useState<AdminStoreProductFields>(() => {
    if (!product) return emptyProduct
    const { id, code, ...fields } = product
    return { ...fields, basePoints: fields.basePoints || DEFAULT_STORE_BASE_POINTS }
  })
  const [values, setValues] = useState(initial)
  const [notice, setNotice] = useState("")

  function change<Key extends keyof AdminStoreProductFields>(key: Key, value: AdminStoreProductFields[Key]) {
    setValues((current) => ({ ...current, [key]: value }))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setNotice("")
    if (!product) {
      await onSave(undefined, { code, ...values })
      return
    }
    const patch = Object.fromEntries(Object.entries(values).filter(([key, value]) =>
      initial[key as keyof AdminStoreProductFields] !== value,
    ))
    if (!Object.keys(patch).length) {
      setNotice(COPY.noChanges)
      return
    }
    await onSave(product.id, patch)
  }

  const numbers = [
    ["baseAssetCount", COPY.baseCount], ["proAssetCount", COPY.proCount],
    ["basePoints", COPY.basePoints], ["proPoints", COPY.proPoints],
  ] as const

  return (
    <section className="rounded-xl border border-white/10 bg-[#101319] p-5">
      <h2 className="mb-4 text-lg font-semibold">{product ? COPY.edit : COPY.create}</h2>
      <form onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label>{COPY.code}<input value={code} className={control} required={!product} readOnly={Boolean(product)}
              onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={product ? undefined : 4} /></label>
            <label>{COPY.name}<input value={values.title} className={control} required maxLength={200}
              onChange={(event) => change("title", event.target.value)} /></label>
            <label>{COPY.category}<select value={values.categoryId} className={control}
              onChange={(event) => change("categoryId", event.target.value)}>{categoryOptions()}</select></label>
            {numbers.map(([key, label]) => (
              <label key={key}>{label}<input className={control} required type="number" step={1}
                min={key === "basePoints" ? 1 : 0} value={values[key]}
                onChange={(event) => change(key, event.target.valueAsNumber)} /></label>
            ))}
            <label>{COPY.cover}<input value={values.coverUrl ?? ""} className={control} maxLength={2048}
              onChange={(event) => change("coverUrl", event.target.value || null)} /></label>
          </div>
          <label className="block">{COPY.description}<textarea value={values.description ?? ""} rows={4}
            className={control} maxLength={2000}
            onChange={(event) => change("description", event.target.value || null)} /></label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={values.enabled} onChange={(event) => change("enabled", event.target.checked)} />
            {COPY.enabled}
          </label>
          <div className="flex gap-2">
            <button className={button} type="submit">{COPY.save}</button>
            <button className={button} type="button" onClick={onClose}>{COPY.close}</button>
          </div>
          {notice && <p role="status">{notice}</p>}
        </fieldset>
      </form>
    </section>
  )
}

export function ProductEditor() {
  const [products, setProducts] = useState<AdminStoreProduct[] | null>(null)
  const [category, setCategory] = useState("")
  const [draftSearch, setDraftSearch] = useState("")
  const [search, setSearch] = useState("")
  const [editor, setEditor] = useState<{ product: AdminStoreProduct | null } | null>(null)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams()
    if (category) query.set("category", category)
    if (search) query.set("search", search)
    void request<{ products: AdminStoreProduct[] }>(`${endpoint}?${query}`, { signal: controller.signal })
      .then(({ products }) => { if (!controller.signal.aborted) setProducts(products) })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [category, search, revision])

  async function save(id: string | undefined, values: Partial<AdminStoreProductFields> & { code?: string }) {
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await request(id ? `${endpoint}/${id}` : endpoint, {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      })
      setEditor(null)
      setNotice(COPY.saved)
      setRevision((value) => value + 1)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : ERROR_MESSAGE.INTERNAL)
    } finally {
      setBusy(false)
    }
  }

  function open(product: AdminStoreProduct | null) {
    setNotice("")
    setError("")
    setEditor({ product })
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{COPY.title}</h1>
        <button type="button" className={button} disabled={editor !== null} onClick={() => open(null)}>{COPY.create}</button>
      </header>
      <form className="grid gap-2 sm:grid-cols-[12rem_16rem_auto] sm:justify-start" onSubmit={(event) => {
        event.preventDefault()
        setError("")
        const query = draftSearch.trim()
        if (query === search) setRevision((value) => value + 1)
        else setSearch(query)
      }}>
        <select aria-label={COPY.category} className={control} value={category}
          onChange={(event) => { setError(""); setCategory(event.target.value) }}>
          <option value="">{COPY.allCategories}</option>
          {categoryOptions()}
        </select>
        <input aria-label={COPY.searchCode} placeholder={COPY.searchCode} value={draftSearch} className={control}
          onChange={(event) => setDraftSearch(event.target.value)} />
        <button type="submit" className={button}>{COPY.search}</button>
      </form>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {editor && <ProductForm product={editor.product} busy={busy} onSave={save} onClose={() => setEditor(null)} />}
      {products ? (
        <ul aria-label={COPY.title} className="divide-y divide-white/10 rounded-xl border border-white/10">
          {products.map((product) => (
            <li key={product.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <h2 className="font-semibold">{product.title}</h2>
                <p className="text-sm text-white/60">
                  {product.code} · {STORE_CATEGORY_LABEL[product.categoryId as StoreCategoryId] ?? product.categoryId} · {product.enabled ? COPY.enabled : COPY.disabled}
                </p>
                <p className="text-sm text-white/60">{COPY.price(product.basePoints || DEFAULT_STORE_BASE_POINTS, product.proPoints)}</p>
              </div>
              <button type="button" className={button} disabled={editor !== null} onClick={() => open(product)}>{COPY.edit}</button>
            </li>
          ))}
          {products.length === 0 && <li className="p-4">{COPY.empty}</li>}
        </ul>
      ) : !error && <p role="status">{COPY.loading}</p>}
    </div>
  )
}
