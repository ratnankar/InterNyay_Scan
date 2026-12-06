import type { Point, Quad } from './geometry'
import { turnPoint } from './marks'

// Helpers for the live page outline on the camera screen. A small still of the camera view is
// analysed; these map what was found onto the screen and smooth it from one still to the next.

export function normalizeQuad(q: Quad, width: number, height: number): Quad {
  const n = (p: Point): Point => ({ x: p.x / width, y: p.y / height })
  return [n(q[0]), n(q[1]), n(q[2]), n(q[3])]
}

// The still may arrive on its side. One clockwise quarter turn puts it upright (see turnPoint).
export function uprightQuad(q: Quad): Quad {
  const t = (p: Point): Point => turnPoint(p.x, p.y)
  return [t(q[0]), t(q[1]), t(q[2]), t(q[3])]
}

// The camera view fills the box and crops what does not fit, centred.
export function coverMap(photoW: number, photoH: number, viewW: number, viewH: number): { scale: number; offsetX: number; offsetY: number } {
  const scale = Math.max(viewW / photoW, viewH / photoH)
  return { scale, offsetX: (photoW * scale - viewW) / 2, offsetY: (photoH * scale - viewH) / 2 }
}

// q is in 0..1 of the photo; the result is in pixels of the camera view.
export function quadToView(q: Quad, photoW: number, photoH: number, viewW: number, viewH: number): Quad {
  const { scale, offsetX, offsetY } = coverMap(photoW, photoH, viewW, viewH)
  const m = (p: Point): Point => ({ x: p.x * photoW * scale - offsetX, y: p.y * photoH * scale - offsetY })
  return [m(q[0]), m(q[1]), m(q[2]), m(q[3])]
}

export function lerpQuad(a: Quad, b: Quad, t: number): Quad {
  const l = (p: Point, q: Point): Point => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
  return [l(a[0], b[0]), l(a[1], b[1]), l(a[2], b[2]), l(a[3], b[3])]
}

// Average distance between matching corners.
export function quadShift(a: Quad, b: Quad): number {
  let total = 0
  for (let i = 0; i < 4; i++) total += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y)
  return total / 4
}
