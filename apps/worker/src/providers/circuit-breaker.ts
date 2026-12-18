/**
 * 线路熔断器（连续 3 次失败熔断 60s）。
 * 支持注入时钟函数，便于零延时单测。
 */
import { CIRCUIT_BREAKER_COOLDOWN_MS, CIRCUIT_BREAKER_THRESHOLD } from "@moto/shared"

export interface BreakerSnapshot {
  healthy: boolean
  errStreak: number
  openUntil: number
}

export class CircuitBreaker {
  private readonly threshold: number
  private readonly cooldownMs: number
  private readonly now: () => number
  private errStreak = 0
  private openUntil = 0

  constructor(options?: { threshold?: number; cooldownMs?: number; now?: () => number }) {
    this.threshold = options?.threshold ?? CIRCUIT_BREAKER_THRESHOLD
    this.cooldownMs = options?.cooldownMs ?? CIRCUIT_BREAKER_COOLDOWN_MS
    this.now = options?.now ?? (() => Date.now())
  }

  isHealthy(): boolean {
    return this.now() >= this.openUntil
  }

  recordSuccess(): void {
    this.errStreak = 0
    this.openUntil = 0
  }

  recordFailure(): { tripped: boolean; errStreak: number; openUntil: number } {
    this.errStreak += 1
    let tripped = false
    if (this.errStreak >= this.threshold) {
      this.openUntil = this.now() + this.cooldownMs
      this.errStreak = 0
      tripped = true
    }
    return { tripped, errStreak: this.errStreak, openUntil: this.openUntil }
  }

  snapshot(): BreakerSnapshot {
    return {
      healthy: this.isHealthy(),
      errStreak: this.errStreak,
      openUntil: this.openUntil,
    }
  }
}
