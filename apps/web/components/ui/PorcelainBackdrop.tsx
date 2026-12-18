"use client"

interface PorcelainBackdropProps {
  /** immersive 用于登录/注册品牌封面；subtle 用于高频审片工作台，护眼防色偏 */
  intensity?: "immersive" | "subtle"
}

/** 深海蓝精密医疗影像背景底板（零随机漂浮粒子，克制透明水晶光带与坐标网格） */
export function PorcelainBackdrop({ intensity = "subtle" }: PorcelainBackdropProps) {
  const isImmersive = intensity === "immersive"

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#060D1A]" aria-hidden="true">
      {/* 深海蓝径向深层光场 */}
      <div
        className="absolute inset-0"
        style={{
          background: isImmersive
            ? "radial-gradient(ellipse 75% 70% at 72% 45%, rgba(14, 48, 86, 0.52) 0%, rgba(8, 22, 44, 0.4) 48%, rgba(6, 13, 26, 0.96) 100%)"
            : "radial-gradient(ellipse 80% 60% at 50% 0%, rgba(14, 42, 76, 0.35) 0%, rgba(6, 13, 26, 0.98) 78%)",
        }}
      />

      {/* 克制的透明水晶折射光带（缓慢液态漂移） */}
      <img
        src="/vultimera/prism.svg"
        alt=""
        decoding="async"
        className={`absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-500 ${
          isImmersive ? "cijing-liquid-prism-flow opacity-45 mix-blend-screen" : "opacity-15 mix-blend-screen"
        }`}
      />

      {/* 精密医疗影像坐标网格 */}
      <div
        className={`cijing-tech-grid absolute inset-0 ${
          isImmersive ? "opacity-55" : "opacity-65"
        }`}
      />
    </div>
  )
}
