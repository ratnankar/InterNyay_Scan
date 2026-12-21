import { isFullQuad, quadSize, type Quad } from './geometry'

// Everything here lives in "oriented content space": the page after crop, rotation and
// brightness/contrast, before it is placed on a paper size. Coordinates are 0..1 of the content
// width/height. Lengths (brush width, font size, text box width) are fractions of the content's
// shorter edge, so they stay the same when the page is rotated.

export type StrokeKind = 'pen' | 'pencil' | 'highlight' | 'magic' | 'clean'

export type Stroke = {
  kind: StrokeKind
  color: string
  width: number
  points: number[] // x0, y0, x1, y1, ...
}

type Rotation = 0 | 90 | 180 | 270

export type TextBox = {
  id: string
  text: string
  cx: number
  cy: number
  size: number
  w: number
  color: string
  bg: boolean
  rot: Rotation
}

// Colours offered by the Markup tray's colour circle.
export const MARKUP_COLORS = ['#000000', '#8E8E93', '#FFFFFF', '#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE', '#007AFF', '#16386F', '#AF52DE', '#FF2D92']
export const TEXT_COLORS = ['#000000', '#D32F2F', '#16386F', '#2E7D32', '#FFFFFF']

export function shortEdge(width: number, height: number): number {
  return Math.max(1, Math.min(width, height))
}

function nextRotation(rotation: Rotation): Rotation {
  return ((rotation + 90) % 360) as Rotation
}

export function orientedSize(
  page: { width: number; height: number; quad: Quad | null; rotation: Rotation },
): { width: number; height: number } {
  const full = !page.quad || isFullQuad(page.quad, page.width, page.height)
  const base = full || !page.quad ? { width: page.width, height: page.height } : quadSize(page.quad)
  return page.rotation === 90 || page.rotation === 270 ? { width: base.height, height: base.width } : base
}

// One clockwise quarter turn of the content, in normalized coordinates.
export function turnPoint(x: number, y: number): { x: number; y: number } {
  return { x: 1 - y, y: x }
}

export function turnStrokes(strokes: Stroke[]): Stroke[] {
  return strokes.map((s) => {
    const points: number[] = []
    for (let i = 0; i + 1 < s.points.length; i += 2) {
      const p = turnPoint(s.points[i], s.points[i + 1])
      points.push(p.x, p.y)
    }
    return { ...s, points }
  })
}

export function turnTexts(texts: TextBox[]): TextBox[] {
  return texts.map((t) => {
    const c = turnPoint(t.cx, t.cy)
    return { ...t, cx: c.x, cy: c.y, rot: nextRotation(t.rot) }
  })
}

// Bounding box of a text box in content pixels, given the laid-out size of its text.
export function textBounds(
  box: Pick<TextBox, 'cx' | 'cy' | 'rot'>,
  contentW: number,
  contentH: number,
  textW: number,
  textH: number,
): { x: number; y: number; width: number; height: number } {
  const swap = box.rot === 90 || box.rot === 270
  const width = swap ? textH : textW
  const height = swap ? textW : textH
  return { x: box.cx * contentW - width / 2, y: box.cy * contentH - height / 2, width, height }
}

export function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}

// Thin out points that are closer together than `minDistance` (normalized units).
export function simplifyPoints(points: number[], minDistance: number): number[] {
  if (points.length <= 4) return points
  const out = [points[0], points[1]]
  for (let i = 2; i + 1 < points.length - 2; i += 2) {
    const dx = points[i] - out[out.length - 2]
    const dy = points[i + 1] - out[out.length - 1]
    if (Math.hypot(dx, dy) >= minDistance) out.push(points[i], points[i + 1])
  }
  out.push(points[points.length - 2], points[points.length - 1])
  return out
}

// An erasing brush is drawn a little wider than it looks, with a soft edge, so the faint fringe
// around ink and stains is covered too.
export const ERASE_GROW = 1.12

// Blur sizes (in pixels of the small working image) for filling a painted area from the paper around it.
// Fine first, then wider ones for areas the fine one cannot reach, e.g. the middle of a large stamp.
export function fillSigmas(brushPx: number, maxSigma: number): [number, number, number] {
  const fine = Math.max(1.5, brushPx * 0.35)
  const cap = Math.max(fine, maxSigma)
  return [Math.min(fine, cap), Math.min(fine * 4, cap), Math.min(fine * 16, cap)]
}

type PathOp = { op: 'M' | 'L' | 'Q'; v: number[] }

// Turns a list of points into a smooth curve: each recorded point becomes a control point and the
// curve passes through the midpoints between them, so brush strokes have no corners.
export function curveOps(px: number[]): PathOp[] {
  const n = Math.floor(px.length / 2)
  if (n === 0) return []
  const ops: PathOp[] = [{ op: 'M', v: [px[0], px[1]] }]
  if (n === 1) return ops
  if (n === 2) {
    ops.push({ op: 'L', v: [px[2], px[3]] })
    return ops
  }
  for (let i = 1; i < n - 1; i++) {
    const cx = px[2 * i]
    const cy = px[2 * i + 1]
    ops.push({ op: 'Q', v: [cx, cy, (cx + px[2 * i + 2]) / 2, (cy + px[2 * i + 3]) / 2] })
  }
  ops.push({ op: 'L', v: [px[2 * n - 2], px[2 * n - 1]] })
  return ops
}

// ---- shapes ----

export type ShapeId = 'line' | 'rect' | 'ellipse' | 'arrow'
type Pt = { x: number; y: number }

// The strokes that make up a shape dragged from `a` to `b` (normalized points). `cw` and `ch` are the
// content size in pixels, so an arrow head and an ellipse look right on a page that is not square.
// Corners are doubled so the smoothing in curveOps keeps them sharp.
export function shapePaths(shape: ShapeId, a: Pt, to: Pt, cw: number, ch: number): number[][] {
  const b = snapShape(shape, a, to, cw, ch)
  if (shape === 'line') return [[a.x, a.y, b.x, b.y]]
  if (shape === 'rect') {
    const p0 = { x: a.x, y: a.y }
    const p1 = { x: b.x, y: a.y }
    const p2 = { x: b.x, y: b.y }
    const p3 = { x: a.x, y: b.y }
    return [[p0, p1, p1, p2, p2, p3, p3, p0, p0].flatMap((p) => [p.x, p.y])]
  }
  if (shape === 'ellipse') {
    const cx = (a.x + b.x) / 2
    const cy = (a.y + b.y) / 2
    const rx = Math.abs(b.x - a.x) / 2
    const ry = Math.abs(b.y - a.y) / 2
    const steps = 72
    const pts: number[] = []
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * Math.PI * 2
      pts.push(cx + Math.cos(t) * rx, cy + Math.sin(t) * ry)
    }
    return [pts]
  }
  const dx = (b.x - a.x) * cw
  const dy = (b.y - a.y) * ch
  const len = Math.hypot(dx, dy)
  if (len < 1) return [[a.x, a.y, b.x, b.y]]
  const short = shortEdge(cw, ch)
  const head = Math.min(len * 0.4, Math.max(len * 0.25, 0.025 * short), 0.07 * short)
  const angle = Math.atan2(dy, dx)
  const spread = (28 * Math.PI) / 180
  const wing = (sign: 1 | -1): number[] => {
    const t = angle + Math.PI + sign * spread
    return [b.x + (Math.cos(t) * head) / cw, b.y + (Math.sin(t) * head) / ch]
  }
  return [[a.x, a.y, b.x, b.y], [...wing(1), b.x, b.y, ...wing(-1)]]
}

// ---- erasing and selecting strokes ----

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax
  const vy = by - ay
  const len2 = vx * vx + vy * vy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2))
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy))
}

// True when the point (normalized) is within `reach` content pixels of the stroke's line.
export function strokeNear(stroke: Stroke, x: number, y: number, reach: number, cw: number, ch: number): boolean {
  const pts = stroke.points
  const px = x * cw
  const py = y * ch
  const r = reach + (stroke.width * shortEdge(cw, ch)) / 2
  if (pts.length < 4) return pts.length >= 2 && Math.hypot(px - pts[0] * cw, py - pts[1] * ch) <= r
  for (let i = 0; i + 3 < pts.length; i += 2) {
    if (distToSegment(px, py, pts[i] * cw, pts[i + 1] * ch, pts[i + 2] * cw, pts[i + 3] * ch) <= r) return true
  }
  return false
}

// Only drawn marks can be erased or selected; the magic eraser and cleanup change the paper itself.
export function isDrawn(stroke: Stroke): boolean {
  return stroke.kind === 'pen' || stroke.kind === 'pencil' || stroke.kind === 'highlight'
}

export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false
  const n = Math.floor(poly.length / 2)
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[2 * i]
    const yi = poly[2 * i + 1]
    const xj = poly[2 * j]
    const yj = poly[2 * j + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// Indexes of the drawn strokes that mostly lie inside a lasso loop (normalized points).
export function strokesInLasso(strokes: Stroke[], lasso: number[]): number[] {
  if (lasso.length < 6) return []
  const out: number[] = []
  strokes.forEach((s, i) => {
    if (!isDrawn(s)) return
    let inside = 0
    const n = Math.floor(s.points.length / 2)
    for (let k = 0; k < n; k++) if (pointInPolygon(s.points[2 * k], s.points[2 * k + 1], lasso)) inside++
    if (n > 0 && inside / n >= 0.5) out.push(i)
  })
  return out
}

type Bounds = { x0: number; y0: number; x1: number; y1: number }

export function strokeBounds(strokes: Stroke[], indexes: number[]): Bounds | null {
  let b: Bounds | null = null
  for (const i of indexes) {
    const pts = strokes[i]?.points
    if (!pts) continue
    for (let k = 0; k + 1 < pts.length; k += 2) {
      b = b
        ? { x0: Math.min(b.x0, pts[k]), y0: Math.min(b.y0, pts[k + 1]), x1: Math.max(b.x1, pts[k]), y1: Math.max(b.y1, pts[k + 1]) }
        : { x0: pts[k], y0: pts[k + 1], x1: pts[k], y1: pts[k + 1] }
    }
  }
  return b
}

// Moves the chosen strokes by (dx, dy), stopping at the page edge so a shape is never squashed.
export function moveStrokes(strokes: Stroke[], indexes: number[], dx: number, dy: number): Stroke[] {
  const b = strokeBounds(strokes, indexes)
  if (!b) return strokes
  const mx = Math.min(1 - b.x1, Math.max(-b.x0, dx))
  const my = Math.min(1 - b.y1, Math.max(-b.y0, dy))
  const chosen = new Set(indexes)
  return strokes.map((s, i) => (chosen.has(i) ? { ...s, points: s.points.map((v, k) => v + (k % 2 === 0 ? mx : my)) } : s))
}

// Tidies a freehand stroke when the finger lifts. A marker pass that is nearly straight becomes straight
// (and level or upright if it is close), so it sits cleanly on a line of text. Other ink has the
// small shake of the hand taken out. `cw` and `ch` are the content size in pixels.
export function finishStroke(points: number[], kind: StrokeKind, cw: number, ch: number): number[] {
  const p = simplifyPoints(points, 0.0015)
  if (p.length <= 4 || (kind !== 'pen' && kind !== 'pencil' && kind !== 'highlight')) return p
  const n = p.length
  if (kind === 'highlight') {
    const dx = (p[n - 2] - p[0]) * cw
    const dy = (p[n - 1] - p[1]) * ch
    const len = Math.hypot(dx, dy)
    const short = Math.min(cw, ch)
    let off = 0
    for (let i = 0; i < n; i += 2) off = Math.max(off, Math.abs((p[i] - p[0]) * cw * dy - (p[i + 1] - p[1]) * ch * dx) / (len || 1))
    if (len > short * 0.04 && off <= Math.max(short * 0.006, Math.min(short * 0.015, len * 0.03))) {
      const mean = (from: number) => p.filter((_, i) => i % 2 === from).reduce((a, v) => a + v, 0) / (n / 2)
      if (Math.abs(dy) <= len * 0.08) return [p[0], mean(1), p[n - 2], mean(1)]
      if (Math.abs(dx) <= len * 0.08) return [mean(0), p[1], mean(0), p[n - 1]]
      return [p[0], p[1], p[n - 2], p[n - 1]]
    }
  }
  return p.map((v, i) => (i < 2 || i >= n - 2 ? v : (p[i - 2] + 2 * v + p[i + 2]) / 4))
}

// Helps a shape come out true: a line or arrow close to level, upright or 45° snaps to it, and a box or
// oval with nearly equal sides becomes a square or circle.
export function snapShape(shape: ShapeId, a: Pt, b: Pt, cw: number, ch: number): Pt {
  const dx = (b.x - a.x) * cw
  const dy = (b.y - a.y) * ch
  if (shape === 'line' || shape === 'arrow') {
    const step = Math.PI / 4
    const angle = Math.atan2(dy, dx)
    const near = Math.round(angle / step) * step
    if (Math.abs(angle - near) > (4 * Math.PI) / 180) return b
    const len = Math.hypot(dx, dy)
    return { x: a.x + (Math.cos(near) * len) / cw, y: a.y + (Math.sin(near) * len) / ch }
  }
  const w = Math.abs(dx)
  const h = Math.abs(dy)
  if (Math.abs(w - h) > Math.max(w, h) * 0.05) return b
  const side = (w + h) / 2
  return { x: a.x + (Math.sign(dx) * side) / cw, y: a.y + (Math.sign(dy) * side) / ch }
}

// Rubs out only the part of each pen, pencil or marker stroke within `reach` pixels of (x, y), leaving the
// rest as separate strokes. Returns the same list when nothing was touched.
export function eraseAt(strokes: Stroke[], x: number, y: number, reach: number, cw: number, ch: number): Stroke[] {
  let hit = false
  const out = strokes.flatMap((s) => {
    if (!isDrawn(s) || !strokeNear(s, x, y, reach, cw, ch)) return [s]
    const p = s.points
    const gap = Math.max(1, reach / 3)
    const limit = reach + (s.width * Math.min(cw, ch)) / 2
    const pieces: number[][] = [[]]
    let cut = false
    const visit = (px: number, py: number) => {
      if (Math.hypot((px - x) * cw, (py - y) * ch) > limit) pieces[pieces.length - 1].push(px, py)
      else {
        cut = true
        if (pieces[pieces.length - 1].length > 0) pieces.push([])
      }
    }
    visit(p[0], p[1])
    for (let i = 2; i + 1 < p.length; i += 2) {
      const steps = Math.max(1, Math.ceil(Math.hypot((p[i] - p[i - 2]) * cw, (p[i + 1] - p[i - 1]) * ch) / gap))
      for (let k = 1; k <= steps; k++) visit(p[i - 2] + ((p[i] - p[i - 2]) * k) / steps, p[i - 1] + ((p[i + 1] - p[i - 1]) * k) / steps)
    }
    if (!cut) return [s]
    hit = true
    return pieces.filter((q) => q.length >= 4).map((points) => ({ ...s, points }))
  })
  return hit ? out : strokes
}
