import { NextResponse } from "next/server"
import { evaluateRuntimeLicense } from "@/lib/license"

/**
 * 健康检查。私有化 install.sh 靠它判断启动成功。
 * 不要在这里连数据库 —— 启动阶段 DB 可能还在迁移。
 * 当私有化开启 LICENSE_ENFORCE=true 时同步校检离线 License。
 */
export async function GET() {
  const lic = evaluateRuntimeLicense()
  if (lic && !lic.ok) {
    return NextResponse.json(
      {
        ok: false,
        service: "motoidea-web",
        code: lic.code,
        error: lic.message,
      },
      { status: 503 },
    )
  }

  return NextResponse.json({
    ok: true,
    service: "motoidea-web",
    version: process.env.APP_VERSION ?? "dev",
    license: lic?.ok ? { tenant: lic.license.tenant_name, expiresAt: lic.license.expires_at } : null,
    time: new Date().toISOString(),
  })
}
