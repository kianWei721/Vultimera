// 以水晶背景的原始像素为基准，光带和图片共享同一缩放与裁切。
export const scene = { width: 1671, height: 941 } as const
export const scanRegion = { x: 349, y: 88, width: 360, height: 405 } as const
const { x, y, width, height } = scanRegion

// 每行依次为纵坐标、左边缘和右边缘，避开头发和颈部。
const outline = [
  [96,450,473], [110,421,520], [132,400,564], [158,397,592], [177,402,614],
  [198,403,635], [232,400,645], [245,394,640], [260,389,651], [279,378,658],
  [303,367,680], [337,367,689], [381,386,689], [423,396,697], [442,409,697],
  [457,426,691], [468,445,673], [476,483,622], [482,513,571],
] as const

// 眉骨、眼窝、颧骨、鼻梁、唇部和下巴的近似起伏。只影响光线到达时间。
const contours = [
  [491,147,95,74,11], [491,180,56,18,5], [609,184,25,15,4],
  [503,227,52,22,-10], [621,221,29,16,-7], [475,300,74,65,13],
  [579,234,19,50,9], [625,263,26,24,22], [596,277,16,15,5],
  [623,306,30,12,-4], [626,334,45,21,9], [638,361,37,14,6],
  [644,377,37,13,-4], [634,426,54,33,12],
] as const

function smooth(value: number) {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}

function gaussian(value: number) {
  return Math.exp(-value * value)
}

function buildSurface() {
  const arrival = new Float32Array(width * height)
  const skin = new Float32Array(width * height)
  const mesh = new Float32Array(width * height)
  // 将曲面项按横纵轴拆开，避免逐像素重复计算指数函数。
  const bumps = contours.map(([cx, cy, rx, ry, amount]) => ({
    horizontal: Float32Array.from({ length: width }, (_, i) => gaussian((x + i - cx) / rx)),
    vertical: Float32Array.from({ length: height }, (_, i) => amount * gaussian((y + i - cy) / ry)),
  }))
  for (let k = 1; k < outline.length; k++) {
    const [y0, left0, right0] = outline[k - 1]!
    const [y1, left1, right1] = outline[k]!
    for (let py = y0; py < y1; py++) {
      const t = (py - y0) / (y1 - y0)
      const left = left0 + (left1 - left0) * t
      const right = right0 + (right1 - right0) * t
      const row = py - y
      for (let px = Math.ceil(left); px < right; px++) {
        const col = px - x
        const i = row * width + col
        let depth = 15 * (1 - ((px - 557) / 183) ** 2)
        for (const bump of bumps) depth += bump.horizontal[col]! * bump.vertical[row]!
        const level = py + (px - 530) * 0.115 - depth
        arrival[i] = level
        skin[i] = smooth((px - left) / 38) * smooth((right - px) / 19)
          * smooth((py - 96) / 34) * smooth((482 - py) / 26)
        // 网格跟随光带的曲面坐标，仅在扫过处显现。
        const u = px + depth * 0.65 - 0.23 * py
        const line = Math.min(Math.abs(Math.sin(u * 0.18)), Math.abs(Math.sin(level * 0.21)))
        mesh[i] = skin[i]! * (1 - smooth(line / 0.19))
      }
    }
  }
  return { arrival, skin, mesh }
}

/** 在局部透明画布绘制光线。所有数组只在初始化时分配一次。 */
export function createScan(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  const { arrival, skin, mesh } = buildSurface()
  const output = ctx.createImageData(width, height)
  const rgba = output.data
  const core = new Float32Array(900)
  const glow = new Float32Array(core.length)
  const trail = new Float32Array(core.length)
  for (let i = 0; i < core.length; i++) {
    const d = i / 4 - 62
    core[i] = gaussian(d / 1.15)
    glow[i] = 0.35 * gaussian(d / 4.5) + 0.2 * gaussian(d / 19)
    trail[i] = 0.48 * gaussian((d - 15) / 48) * smooth((d + 38) / 38)
  }

  let lastStart = 0
  let lastEnd = 0
  return (phase: number) => {
    const scan = 30 + phase * 632
    const gain = smooth(phase / 0.14) * smooth((0.99 - phase) / 0.21)
    const start = Math.max(0, Math.floor(scan - y - 220))
    const end = Math.min(height, Math.ceil(scan - y + 156))
    // 刷新上帧和本帧光带的并集，循环和暂停恢复均不会留下残影。
    const from = Math.min(start, lastStart)
    const to = Math.max(end, lastEnd)
    rgba.fill(0, from * width * 4, to * width * 4)
    for (let i = start * width; i < end * width; i++) {
      if (!skin[i]) continue
      const j = Math.round((scan - arrival[i]! + 62) * 4)
      if (j < 0 || j >= core.length) continue
      const lines = mesh[i]! * trail[j]!
      const hot = core[j]! * skin[i]!
      const alpha = (lines + glow[j]! * skin[i]! + hot * 0.87) * gain
      if (alpha < 0.004) continue
      rgba[i * 4] = 81 + hot * 131 + lines * 24
      rgba[i * 4 + 1] = 199 + hot * 56 + lines * 75
      rgba[i * 4 + 2] = 255
      rgba[i * 4 + 3] = alpha * 255
    }
    ctx.putImageData(output, 0, 0, 0, from, width, to - from)
    lastStart = start
    lastEnd = end
  }
}
