import type { Point, Quad } from './geometry'

// Helpers for the live page outline on the camera screen: they map what was found (0..1 of the analysed frame)
// onto the camera view, and measure how far an outline moved from one look to the next.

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

// Average distance between matching corners.
export function quadShift(a: Quad, b: Quad): number {
  let total = 0
  for (let i = 0; i < 4; i++) total += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y)
  return total / 4
}

// The box the person saw on the camera when they pressed the shutter (hint, 0..1 of the photo) is only a fallback for
// a photo in which no page was found: whenever the photo has a result of its own, that result is the more exact one
// and is kept.
export function reconcileQuad(detected: Quad | null, hint: Quad | null, width: number, height: number): Quad | null {
  if (detected || !hint) return detected
  return hint.map((p) => ({ x: p.x * width, y: p.y * height })) as unknown as Quad
}
