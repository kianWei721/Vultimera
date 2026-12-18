"use client"

import { useRef, type PointerEvent, type ReactNode } from "react"

interface TiltCardProps {
  children: ReactNode
  className?: string
  strength?: number
}

export function TiltCard({ children, className = "", strength = 4.5 }: TiltCardProps) {
  const ref = useRef<HTMLDivElement | null>(null)

  function handleMove(e: PointerEvent<HTMLDivElement>) {
    const el = ref.current
    if (!el || e.pointerType !== "mouse") return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const px = (e.clientX - rect.left) / rect.width
    const py = (e.clientY - rect.top) / rect.height
    const rx = (0.5 - py) * strength * 2
    const ry = (px - 0.5) * strength * 2
    el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`)
    el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`)
    el.style.transform = `perspective(1000px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-2px)`
  }

  function handleLeave() {
    const el = ref.current
    if (!el) return
    el.style.transform = ""
  }

  return (
    <div
      ref={ref}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`cijing-tilt-card ${className}`}
    >
      {children}
    </div>
  )
}
