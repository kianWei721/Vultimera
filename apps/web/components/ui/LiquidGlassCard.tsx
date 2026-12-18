"use client"

import { useState, type PointerEvent, type ReactNode } from "react"

interface LiquidGlassCardProps {
  children: ReactNode
  className?: string
}

/** 克制的精密医疗影像毛玻璃面板（冰川青微光折射，零多余扫光干扰） */
export function LiquidGlassCard({ children, className = "" }: LiquidGlassCardProps) {
  const [spot, setSpot] = useState({ x: 50, y: 18, active: false })

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * 100
    const y = ((e.clientY - rect.top) / rect.height) * 100
    setSpot({ x, y, active: true })
  }

  function handlePointerLeave() {
    setSpot((prev) => ({ ...prev, active: false }))
  }

  return (
    <div
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={`cijing-auth-glass relative overflow-hidden ${className}`}
    >
      {/* 极克制跟手冰川青折射微光 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-300"
        style={{
          opacity: spot.active ? 0.85 : 0.22,
          background: `radial-gradient(280px circle at ${spot.x}% ${spot.y}%, rgba(56, 189, 248, 0.1), transparent 72%)`,
        }}
      />

      <div className="relative z-10">{children}</div>
    </div>
  )
}
