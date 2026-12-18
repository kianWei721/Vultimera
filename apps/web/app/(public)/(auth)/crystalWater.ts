import { scene } from "./portraitScan"

// 底图像素坐标。各项分别是中心、椭圆半径、倾角、横纵振幅、周期数和邻域底色。
// 水珠和人像最近相隔约 24px，主水珠只横移 5px，避免高光碰到鼻唇。
const drops = [
  [836, 346, 122, 120, 0, 5, 13, 1, "#dbd9f2"],
  [760, 131, 21, 19, 0, 9, 19, 2, "#dcd8f1"],
  [844, 36, 12, 12, 0, 6, 12, 2, "#e4def5"],
  [734, 219, 8, 8, 0, 6, 15, 3, "#e8e2f7"],
  [987, 394, 10, 9, 0, 8, 19, 2, "#d5d4f1"],
  [773, 496, 12, 11, 0, 8, 13, 2, "#d1cfed"],
  [701, 584, 34, 23, -0.41, 12, 16, 1, "#cfcded"],
  [65, 365, 23, 21, -0.35, 8, 22, 1, "#d9d7f4"],
  [117, 575, 8, 8, 0, 9, 13, 3, "#ddd9f3"],
] as const

const tau = 2 * Math.PI

// 只在初始化时从同源底图取出水珠。保留玻璃内的折射，渐隐边沿与背景相接。
function prepareDrop(photo: HTMLImageElement, drop: (typeof drops)[number], index: number) {
  const [x, y, rx, ry, tilt, dx, dy, cycles, tint] = drop
  const half = rx + 6
  const sprite = document.createElement("canvas")
  sprite.width = sprite.height = half * 2
  const source = sprite.getContext("2d")
  if (!source) return null
  source.translate(half, half)
  source.rotate(-tilt)
  source.drawImage(photo, -x, -y)
  source.rotate(tilt)
  source.scale(rx, ry)
  source.globalCompositeOperation = "destination-in"
  const edge = source.createRadialGradient(0, 0, 1, 0, 0, 1 + 4 / rx)
  edge.addColorStop(0, "white")
  edge.addColorStop(1, "transparent")
  source.fillStyle = edge
  source.fillRect(-2, -2, 4, 4)

  return (ctx: CanvasRenderingContext2D, angle: number) => {
    const orbit = angle * cycles + index * 2.4
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(tilt)
    ctx.save()
    ctx.scale(rx, ry)
    // 在原位羽化填底，避免水珠离开时出现双影。
    const cover = ctx.createRadialGradient(0, 0, 1 + 1 / rx, 0, 0, 1 + 14 / rx)
    cover.addColorStop(0, tint)
    cover.addColorStop(1, tint + "00")
    ctx.fillStyle = cover
    ctx.fillRect(-3, -3, 6, 6)
    ctx.restore()

    ctx.translate(dx * Math.sin(orbit), -dy * Math.sin(orbit + 0.65))
    ctx.rotate(Math.sin(orbit - 0.8) * (index === 0 ? 0.043 : 0.1))
    ctx.drawImage(sprite, -half, -half)

    // 反光沿球面移动，背光侧有一道较弱的色散弧。
    ctx.scale(rx, ry)
    ctx.rotate(-1.08 + Math.sin(orbit + 0.8) * 0.71)
    for (const side of [1, -1]) {
      ctx.save()
      ctx.translate(0.91 * side, 0)
      ctx.scale(0.13, 0.34)
      const glint = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
      glint.addColorStop(0, side === 1 ? "#fffffffa" : "#c8fdffe0")
      glint.addColorStop(0.31, side === 1 ? "#fcfeffba" : "#ffcfff88")
      glint.addColorStop(1, "#ebeeff00")
      ctx.fillStyle = glint
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }
    ctx.restore()
  }
}

// 路径沿实际水晶的折边。以弧长为参数，让波峰经过弯道时保持速度。
const streams = [
  "M 961 -12 C 915 42 854 125 878 179 S 961 225 1018 270",
  "M 907 212 C 866 141 1014 29 1086 -14",
  "M 1014 119 C 1142 45 1281 60 1470 -9",
  "M 593 719 C 717 687 756 666 828 587 S 924 506 1017 482",
  "M 650 765 C 784 720 824 552 1031 623",
  "M -12 562 C 33 565 74 574 105 645",
  "M -9 674 C 178 713 406 805 616 856 S 853 894 1071 916",
  "M 877 901 C 1085 850 1165 938 1337 909 S 1537 828 1688 943",
  "M 1590 292 C 1729 345 1692 509 1579 557",
]

function prepareStream(path: string) {
  const curve = document.createElementNS("http://www.w3.org/2000/svg", "path")
  curve.setAttribute("d", path)
  const length = curve.getTotalLength()
  const count = Math.ceil(length / 5)
  const points = Array.from({ length: count + 1 }, (_, i) => {
    const at = length * i / count
    const point = curve.getPointAtLength(at)
    const a = curve.getPointAtLength(Math.max(0, at - 2))
    const b = curve.getPointAtLength(Math.min(length, at + 2))
    const distance = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return {
      x: point.x, y: point.y, nx: (a.y - b.y) / distance, ny: (b.x - a.x) / distance,
      fade: Math.min(1, at / 55, (length - at) / 55), at,
    }
  })
  const offset = new Float32Array(points.length)
  const width = new Float32Array(points.length)

  // 沿法向展开薄带。波峰变宽，波谷收窄，并在两边产生冷暖色散。
  function band(ctx: CanvasRenderingContext2D, inner: number, outer: number, color: string) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (let i = 0; i <= count; i++) {
      const p = points[i]!
      const move = offset[i]! + width[i]! * inner
      ctx.lineTo(p.x + p.nx * move, p.y + p.ny * move)
    }
    for (let i = count; i >= 0; i--) {
      const p = points[i]!
      const move = offset[i]! + width[i]! * outer
      ctx.lineTo(p.x + p.nx * move, p.y + p.ny * move)
    }
    ctx.fill()
  }

  return (ctx: CanvasRenderingContext2D, time: number) => {
    for (let i = 0; i <= count; i++) {
      const { at, fade } = points[i]!
      const swell = Math.sin(at / 84 - time * 2)
      const wave = 0.5 + 0.5 * Math.cos(at / 53 - time * 3 + swell * 0.73)
      offset[i] = (swell * 6 + Math.sin(at / 35 - time * 2) * 2) * fade
      width[i] = (0.15 + (6.2 + 1.7 * swell) * wave ** 2) * fade
    }
    band(ctx, -3.4, 3.7, "#fbf9ff2b")
    band(ctx, -2.2, 2.2, "#afbcf53b")
    band(ctx, -1.36, -0.35, "#98a7ed69")
    band(ctx, 0.28, 1.6, "#ffdfff81")
    band(ctx, -0.74, 0.12, "#c1f5ff95")
    band(ctx, -0.42, 0.57, "#fffffff2")
  }
}

export function createWater(canvas: HTMLCanvasElement, photo: HTMLImageElement, compact: boolean) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  // 窄屏上降低绘制分辨率，底图仍保持原有清晰度。
  const scale = compact ? 0.64 : 1
  canvas.width = Math.round(scene.width * scale)
  canvas.height = Math.round(scene.height * scale)
  ctx.scale(canvas.width / scene.width, canvas.height / scene.height)
  const bubbles = drops.map((drop, index) => prepareDrop(photo, drop, index))
  let ribbons: ReturnType<typeof prepareStream>[] = []
  try {
    ribbons = streams.map(prepareStream)
  } catch {
    // 部分内嵌浏览器无法测量 SVG 路径，仍可单独绘制水珠和人脸扫描。
  }
  return (phase: number) => {
    ctx.clearRect(0, 0, scene.width, scene.height)
    const angle = phase * tau
    for (const bubble of bubbles) bubble?.(ctx, angle)
    ribbons.forEach((ribbon, index) => ribbon(ctx, angle + index * 1.71))
  }
}
