"use client"

import { useRef, useState } from "react"

interface ImageCompareSliderProps {
  beforeUrl: string
  afterUrl: string
  beforeLabel: string
  afterLabel: string
  alt: string
}

export function ImageCompareSlider({
  beforeUrl,
  afterUrl,
  beforeLabel,
  afterLabel,
  alt,
}: ImageCompareSliderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [position, setPosition] = useState(50)
  const [dragging, setDragging] = useState(false)

  function updateFromClientX(clientX: number) {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const pct = ((clientX - rect.left) / rect.width) * 100
    setPosition(Math.min(98, Math.max(2, Math.round(pct * 10) / 10)))
  }

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        setDragging(true)
        updateFromClientX(e.clientX)
      }}
      onPointerMove={(e) => {
        if (!dragging) return
        updateFromClientX(e.clientX)
      }}
      onPointerUp={(e) => {
        if (dragging) {
          e.currentTarget.releasePointerCapture(e.pointerId)
          setDragging(false)
        }
      }}
      onPointerCancel={() => setDragging(false)}
      className="relative mx-auto aspect-[3/4] max-h-[62vh] w-full max-w-[460px] select-none overflow-hidden rounded-2xl border border-white/15 bg-[#0F141E] shadow-[0_24px_64px_rgba(0,0,0,0.55)] touch-none"
    >
      <img src={afterUrl} alt={alt} draggable={false} className="h-full w-full object-cover" />

      <div
        className="absolute inset-0 overflow-hidden"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      >
        <img src={beforeUrl} alt={beforeLabel} draggable={false} className="h-full w-full object-cover" />
      </div>

      <span className="pointer-events-none absolute left-3 top-3 rounded-lg border border-white/15 bg-[#07090E]/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">
        {beforeLabel}
      </span>
      <span className="pointer-events-none absolute right-3 top-3 rounded-lg border border-[#38BDF8]/30 bg-[#07090E]/65 px-2.5 py-1 text-xs font-medium text-[#BAE6FD] backdrop-blur-md">
        {afterLabel}
      </span>

      <div
        className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_12px_rgba(56,189,248,0.85)]"
        style={{ left: `${position}%` }}
      />
      <button
        type="button"
        role="slider"
        aria-label={`${beforeLabel} / ${afterLabel}`}
        aria-valuemin={2}
        aria-valuemax={98}
        aria-valuenow={Math.round(position)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setPosition((p) => Math.max(2, p - 4))
          else if (e.key === "ArrowRight") setPosition((p) => Math.min(98, p + 4))
        }}
        className="absolute top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border border-white/30 bg-[#0B0F17]/75 text-white shadow-[0_0_20px_rgba(56,189,248,0.45)] backdrop-blur-md transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
        style={{ left: `${position}%` }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M8 7l-5 5 5 5M16 7l5 5-5 5" />
        </svg>
      </button>
    </div>
  )
}
