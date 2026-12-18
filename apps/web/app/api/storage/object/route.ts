import { NextRequest, NextResponse } from "next/server"
import { fail, handleError } from "@/lib/api-response"
import { readSignedTenantObject } from "@/lib/storage"
import { resolveSession } from "@/lib/session"
import { verifyTenantStorageUrl } from "@/lib/tenant"

function inferContentType(storageKey: string): string {
  const lower = storageKey.toLowerCase()
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
  return "image/png"
}

/**
 * GET / HEAD /api/storage/object?key=...&tid=...&exp=...&sig=...（T17 / T05）
 * 严格校验租户前缀、签名与会话租户一致性；任何换 tenant 前缀或跨租户调用一律 403 TENANT_FORBIDDEN。
 */
async function serveObject(req: NextRequest, method: "GET" | "HEAD") {
  try {
    const sp = req.nextUrl.searchParams
    const sessionRes = await resolveSession()
    if (!sessionRes.authenticated) return fail("TENANT_FORBIDDEN")

    const verified = verifyTenantStorageUrl({
      key: sp.get("key"),
      tid: sp.get("tid"),
      exp: sp.get("exp"),
      sig: sp.get("sig"),
      sessionTenantId: sessionRes.tenantId,
    })

    const object = await readSignedTenantObject(verified.tenantId, verified.storageKey, method)
    if (!object) return fail("NOT_FOUND")

    return new NextResponse(object.body, {
      status: 200,
      headers: {
        "Content-Type": inferContentType(verified.storageKey),
        "Cache-Control": "private, no-store",
        ...(object.contentLength !== null ? { "Content-Length": object.contentLength } : {}),
      },
    })
  } catch (e) {
    return handleError(e)
  }
}

export function GET(req: NextRequest) {
  return serveObject(req, "GET")
}

export function HEAD(req: NextRequest) {
  return serveObject(req, "HEAD")
}
