import { NextResponse, type NextRequest } from "next/server"
import { SESSION_COOKIE, verifySessionCookieEdge } from "@/lib/session-cookie"

const PROTECTED = [
  "/generate",
  "/factory",
  "/workshops",
  "/assets",
  "/account/recharge",
  "/account/redeem",
  "/mobile",
  "/admin",
]

const PATH_TENANT_RE = /^\/t\/([a-z0-9][a-z0-9-]{1,62})(\/.*)?$/i
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/i

function extractTenantEntryEdge(req: NextRequest): { slug: string | null; effectivePath: string } {
  const { pathname } = req.nextUrl
  const mode = (process.env.TENANT_ENTRY ?? "path").trim().toLowerCase()
  if (mode === "subdomain") {
    const base = (process.env.TENANT_BASE_DOMAIN ?? "").trim().toLowerCase()
    const host = (req.headers.get("host") ?? "").split(":")[0]?.trim().toLowerCase() ?? ""
    if (base && host.endsWith(`.${base}`)) {
      const candidate = host.slice(0, -(base.length + 1))
      if (SLUG_RE.test(candidate) && candidate !== "www") {
        return { slug: candidate, effectivePath: pathname }
      }
    }
    return { slug: null, effectivePath: pathname }
  }

  const m = PATH_TENANT_RE.exec(pathname)
  if (m) {
    return { slug: m[1]!.toLowerCase(), effectivePath: m[2] || "/generate" }
  }
  return { slug: null, effectivePath: pathname }
}

/**
 * 未登录（或 cookie 格式/HMAC 签名无效）一律 307 到 /login?next=当前路径（对齐实测行为）。
 * 同时支持多租户入口（T17，PRD §8.1）：
 *   - path 模式：/t/{slug}/generate → 透传 x-tenant-slug 并 rewrite 到目标路由
 *   - subdomain 模式：{slug}.domain → 透传 x-tenant-slug
 */
export async function middleware(req: NextRequest) {
  const { slug, effectivePath } = extractTenantEntryEdge(req)

  if (effectivePath === "/admin/login") return NextResponse.next()

  const needAuth = PROTECTED.some(
    (p) => effectivePath === p || effectivePath.startsWith(p + "/"),
  )

  if (needAuth) {
    const rawCookie = req.cookies.get(SESSION_COOKIE)?.value
    const validShapeAndSig = await verifySessionCookieEdge(rawCookie, process.env.SESSION_SECRET)
    if (!validShapeAndSig) {
      if (effectivePath === "/admin" || effectivePath.startsWith("/admin/")) {
        return NextResponse.redirect(new URL("/admin/login", req.url), 307)
      }
      const login = new URL("/login", req.url)
      const nextTarget =
        effectivePath === "/mobile" ? effectivePath + req.nextUrl.search : req.nextUrl.pathname
      login.searchParams.set("next", nextTarget)
      return NextResponse.redirect(login, 307)
    }
  }

  if (slug) {
    const headers = new Headers(req.headers)
    headers.set("x-tenant-slug", slug)
    if (effectivePath !== req.nextUrl.pathname) {
      const target = req.nextUrl.clone()
      target.pathname = effectivePath
      return NextResponse.rewrite(target, { request: { headers } })
    }
    return NextResponse.next({ request: { headers } })
  }

  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|library).*)"],
}
