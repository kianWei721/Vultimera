/**
 * 认证防爆破限流（T03，PRD §8 + §11 #3：IP + 账号双维度，锁定 5 次/分钟）。
 */
import type { NextRequest } from "next/server"
import {
  AppError,
  AUTH_RATE_LIMIT_MAX_ATTEMPTS,
  AUTH_RATE_LIMIT_WINDOW_SECONDS,
} from "@moto/shared"
import { kvDel, kvGetInt, kvIncrWindow } from "./redis-store"

const IP_PREFIX = "moto:rl:auth:ip:"
const CONTACT_PREFIX = "moto:rl:auth:contact:"

function normalizeContactKey(contact: string): string {
  return contact.trim().toLowerCase()
}

export function extractClientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for")
  if (xff) {
    const first = xff.split(",")[0]?.trim()
    if (first) return first
  }
  const realIp = req.headers.get("x-real-ip")?.trim()
  if (realIp) return realIp
  return "local"
}

export async function assertAuthNotLocked(ip: string, contact: string): Promise<void> {
  const norm = normalizeContactKey(contact)
  const [ipHits, contactHits] = await Promise.all([
    kvGetInt(`${IP_PREFIX}${ip}`),
    norm ? kvGetInt(`${CONTACT_PREFIX}${norm}`) : Promise.resolve(0),
  ])
  if (ipHits >= AUTH_RATE_LIMIT_MAX_ATTEMPTS || contactHits >= AUTH_RATE_LIMIT_MAX_ATTEMPTS) {
    throw new AppError("RATE_LIMITED")
  }
}

export async function recordAuthFailure(ip: string, contact: string): Promise<{ ipHits: number; contactHits: number }> {
  const norm = normalizeContactKey(contact)
  const [ipHits, contactHits] = await Promise.all([
    kvIncrWindow(`${IP_PREFIX}${ip}`, AUTH_RATE_LIMIT_WINDOW_SECONDS),
    norm ? kvIncrWindow(`${CONTACT_PREFIX}${norm}`, AUTH_RATE_LIMIT_WINDOW_SECONDS) : Promise.resolve(0),
  ])
  return { ipHits, contactHits }
}

export async function clearContactFailure(contact: string): Promise<void> {
  const norm = normalizeContactKey(contact)
  if (!norm) return
  await kvDel(`${CONTACT_PREFIX}${norm}`)
}
