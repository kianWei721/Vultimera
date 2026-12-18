"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState, type FormEvent } from "react"
import { CDKEY_COPY, ERROR_MESSAGE, GENERATE_UI_COPY, type CdkeyRedeemDTO } from "@moto/shared"

export function RedeemDialog() {
  const router = useRouter()
  const [code, setCode] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<CdkeyRedeemDTO | null>(null)

  async function redeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setReceipt(null)
    setPending(true)
    try {
      const response = await fetch("/api/account/cdkey/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      })
      if (!response.ok) {
        const data: { error?: string } = await response.json()
        setError(data.error ?? ERROR_MESSAGE.INTERNAL)
        return
      }
      const data: CdkeyRedeemDTO = await response.json()
      setReceipt(data)
      setCode("")
      router.refresh()
    } catch {
      setError(ERROR_MESSAGE.INTERNAL)
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={(event) => void redeem(event)} className="cijing-glass space-y-4 rounded-3xl p-6">
      <label className="block space-y-2">
        <span className="text-xs font-semibold text-[#181613]">{CDKEY_COPY.code}</span>
        <input
          required
          maxLength={128}
          value={code}
          onChange={(event) => setCode(event.currentTarget.value)}
          autoComplete="off"
          spellCheck={false}
          className="cijing-inset w-full rounded-xl px-3.5 py-2.5 font-mono text-sm text-[#181613] outline-none focus:border-[#9e753b] focus:bg-white"
        />
      </label>
      <button
        type="submit"
        disabled={pending || !code.trim()}
        className="cijing-cta rounded-xl px-5 py-2.5 text-xs font-semibold disabled:opacity-50"
      >
        {pending ? CDKEY_COPY.working : CDKEY_COPY.redeem}
      </button>
      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/25 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}
      {receipt && (
        <div
          role="status"
          className="space-y-2 rounded-xl border border-[#246a55]/30 bg-[#246a55]/10 px-3.5 py-2.5 text-xs text-[#1f5d4a]"
        >
          {receipt.kind === "points" ? (
            <p>{CDKEY_COPY.pointsGranted} {receipt.granted} {GENERATE_UI_COPY.pointsUnit}</p>
          ) : (
            <>
              <p>{CDKEY_COPY.workflowsGranted} · {receipt.granted.length}</p>
              <Link href="/factory" className="font-semibold underline">{CDKEY_COPY.openWorkflows}</Link>
            </>
          )}
        </div>
      )}
    </form>
  )
}
