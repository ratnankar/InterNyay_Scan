import { isFullQuad, quadSize, type Quad } from './geometry'

// Everything here lives in "oriented content space": the page after crop, rotation and
// brightness/contrast, before it is placed on a paper size. Coordinates are 0..1 of the content
// width/height. Lengths (brush width, font size, text box width) are fractions of the content's
// shorter edge, so they stay the same when the page is rotated.

export type StrokeKind = 'pen' | 'highlight' | 'magic' | 'clean'

export type Stroke = {
  kind: StrokeKind
  color: string
  width: number
  points: number[] // x0, y0, x1, y1, ...
}

export type Rotation = 0 | 90 | 180 | 270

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

export const PEN_COLORS = ['#0A1628', '#D32F2F', '#16386F', '#2E7D32', '#F9A825', '#FFFFFF']
export const HIGHLIGHT_COLORS = ['#FFEB3B', '#69F0AE', '#FF80AB', '#80D8FF']
export const TEXT_COLORS = ['#000000', '#D32F2F', '#16386F', '#2E7D32', '#FFFFFF']

export function shortEdge(width: number, height: number): number {
  return Math.max(1, Math.min(width, height))
}

export function nextRotation(rotation: Rotation): Rotation {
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

export type PathOp = { op: 'M' | 'L' | 'Q'; v: number[] }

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
