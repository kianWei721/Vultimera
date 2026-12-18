import { NextResponse } from "next/server"
import { AppError, ERROR_MESSAGE, type ErrorCode } from "@moto/shared"

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, init)
}

export function fail(code: ErrorCode, detail?: string, init?: ResponseInit) {
  const e = new AppError(code, detail)
  return NextResponse.json({ error: e.message, code: e.code }, { ...init, status: e.status })
}

export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin")
  if (!origin) return
  const url = new URL(req.url)
  const host = req.headers.get("host")
  if (host) url.host = host
  if (origin !== url.origin) throw new AppError("FORBIDDEN")
}

/** 统一异常出口：业务错误走 AppError，其它一律 INTERNAL 并打日志 */
export function handleError(err: unknown) {
  if (err instanceof AppError) return fail(err.code, err.detail)
  if (err instanceof Error && err.message in ERROR_MESSAGE) {
    return fail(err.message as ErrorCode)
  }
  console.error("[unhandled]", err)
  return fail("INTERNAL")
}
