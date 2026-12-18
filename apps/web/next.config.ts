import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { NextConfig } from "next"
import { PHASE_DEVELOPMENT_SERVER } from "next/constants"

/**
 * Monorepo 根目录 .env 兜底加载（不覆盖已由进程/容器注入的环境变量）。
 * Next.js 默认只读 apps/web/.env，本地开发的共享配置放在仓库根 .env。
 * 切记只写 process.env，绝不放进 nextConfig.env（后者会被打包进客户端）。
 */
function loadRootEnv() {
  const candidates = [resolve(process.cwd(), "../../.env"), resolve(process.cwd(), ".env")]
  const rootEnv = candidates.find((p) => existsSync(p))
  if (!rootEnv) return
  for (const raw of readFileSync(rootEnv, "utf8").split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith("#")) continue
    const eq = line.indexOf("=")
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "")
    if (process.env[key] === undefined) process.env[key] = val
  }
}

loadRootEnv()

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Next 15 的 trailingSlash 会连 API 一起 308，导致所有接口多一跳 —— 不能开。
  trailingSlash: false,
  poweredByHeader: false,
  // @node-rs/argon2 带平台原生二进制（.node），必须走 Node 运行时按需 require，
  // 不能让 webpack 打进 bundle，否则报 “Module parse failed: Unexpected character”。
  serverExternalPackages: ["bullmq", "ioredis", "@prisma/client", "@node-rs/argon2"],
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [{ protocol: "https", hostname: "**" }],
  },
  experimental: { serverActions: { bodySizeLimit: "16mb" } },
  /**
   * @node-rs/argon2 是「JS 壳 + 平台 .node 二进制」。它被 packages/db 的 TS 源码深引用，
   * serverExternalPackages 管不到这条深层链路，webpack 会试图解析 .node 而报
   * “Module parse failed: Unexpected character”。这里显式声明为 commonjs external，
   * 让 Node 在运行时按 require 加载。
   */
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = [
        ...(Array.isArray(config.externals) ? config.externals : [config.externals].filter(Boolean)),
        { "@node-rs/argon2": "commonjs @node-rs/argon2" },
      ]
    }
    return config
  },
}

export default function configForPhase(phase: string): NextConfig {
  // 隔离开发服务的产物，避免并行构建删掉正在使用的文件。
  return phase === PHASE_DEVELOPMENT_SERVER
    ? { ...nextConfig, distDir: ".next-dev" }
    : nextConfig
}
