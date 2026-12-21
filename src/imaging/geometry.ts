'worklet'

export type Point = { x: number; y: number }
export type Quad = [Point, Point, Point, Point]

export function rectQuad(width: number, height: number): Quad {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function quadSize(q: Quad): { width: number; height: number } {
  const width = Math.max(distance(q[0], q[1]), distance(q[3], q[2]))
  const height = Math.max(distance(q[0], q[3]), distance(q[1], q[2]))
  return { width: Math.max(1, width), height: Math.max(1, height) }
}

export function isFullQuad(q: Quad, width: number, height: number, tolerance = 0.01): boolean {
  const full = rectQuad(width, height)
  const limit = Math.max(width, height) * tolerance
  return q.every((p, i) => distance(p, full[i]) <= limit)
}

export function clampQuad(q: Quad, width: number, height: number): Quad {
  const clamp = (p: Point): Point => ({
    x: Math.min(width, Math.max(0, p.x)),
    y: Math.min(height, Math.max(0, p.y)),
  })
  return [clamp(q[0]), clamp(q[1]), clamp(q[2]), clamp(q[3])]
}

export function scaleQuad(q: Quad, sx: number, sy: number): Quad {
  const s = (p: Point): Point => ({ x: p.x * sx, y: p.y * sy })
  return [s(q[0]), s(q[1]), s(q[2]), s(q[3])]
}

// Convex hull (monotone chain), counter-clockwise in a y-up system, so clockwise on screen.
export function convexHull(points: Point[]): Point[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (pts.length < 3) return pts
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Point[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Point[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

export function polygonArea(points: Point[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2
}

export function solveHomography(from: Quad, to: Quad): number[] {
  const a: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]
    const { x: u, y: v } = to[i]
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    b.push(u)
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    b.push(v)
  }
  const n = 8
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r
    }
    if (Math.abs(a[pivot][col]) < 1e-9) throw new Error('Degenerate crop area')
    ;[a[col], a[pivot]] = [a[pivot], a[col]]
    ;[b[col], b[pivot]] = [b[pivot], b[col]]
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / a[col][col]
      for (let c = col; c < n; c++) a[r][c] -= f * a[col][c]
      b[r] -= f * b[col]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]
    for (let c = r + 1; c < n; c++) s -= a[r][c] * x[c]
    x[r] = s / a[r][r]
  }
  return [x[0], x[1], x[2], x[3], x[4], x[5], x[6], x[7], 1]
}

export function applyHomography(h: number[], p: Point): Point {
  const w = h[6] * p.x + h[7] * p.y + h[8]
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w }
}

export function toColumnMajor(h: number[]): number[] {
  return [h[0], h[3], h[6], h[1], h[4], h[7], h[2], h[5], h[8]]
}

// A crop box as shares (0..1) of the photo, so it holds at any resolution of that photo.
export type CropShare = { x: number; y: number; w: number; h: number }
type PixelRect = { originX: number; originY: number; width: number; height: number }

// The part of a photo that sits under a box on the camera view, which fills its area and crops what does
// not fit, centred (the same mapping as coverMap in live.ts).
export function shareUnderBox(photoW: number, photoH: number, viewW: number, viewH: number, box: { x: number; y: number; w: number; h: number }): CropShare {
  const scale = Math.max(viewW / photoW, viewH / photoH)
  const offsetX = (photoW * scale - viewW) / 2
  const offsetY = (photoH * scale - viewH) / 2
  const x = Math.max(0, (box.x + offsetX) / (photoW * scale))
  const y = Math.max(0, (box.y + offsetY) / (photoH * scale))
  return { x, y, w: Math.min(1 - x, box.w / (photoW * scale)), h: Math.min(1 - y, box.h / (photoH * scale)) }
}

// The pixels of a picture of the given size that a share covers; always inside it and at least one pixel.
export function shareToRect(share: CropShare, width: number, height: number): PixelRect {
  const originX = Math.min(width - 1, Math.max(0, Math.round(share.x * width)))
  const originY = Math.min(height - 1, Math.max(0, Math.round(share.y * height)))
  return {
    originX,
    originY,
    width: Math.max(1, Math.min(width - originX, Math.round(share.w * width))),
    height: Math.max(1, Math.min(height - originY, Math.round(share.h * height))),
  }
}
