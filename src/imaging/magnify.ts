export type Point = { x: number; y: number }
export type Size = { w: number; h: number }
export type Rect = { x: number; y: number; w: number; h: number }

const LENS_GAP = 22
const LENS_MAX_PX = 4000
const MIN_SPAN = 40

function clamp(value: number, low: number, high: number): number {
  'worklet'
  return Math.min(high, Math.max(low, value))
}

function toUnit(point: Point, rect: Rect): Point {
  'worklet'
  return {
    x: rect.w > 0 ? (point.x - rect.x) / rect.w : 0.5,
    y: rect.h > 0 ? (point.y - rect.y) / rect.h : 0.5,
  }
}

export function lensCenter(focus: Point, diameter: number, box: Size): Point {
  'worklet'
  const r = diameter / 2
  const above = focus.y - r - LENS_GAP
  const y = above - r >= 0 ? above : focus.y + r + LENS_GAP
  return {
    x: clamp(focus.x, r, Math.max(r, box.w - r)),
    y: clamp(y, r, Math.max(r, box.h - r)),
  }
}

export function lensScale(shown: Rect, magnification: number): number {
  'worklet'
  if (shown.w <= 0) return 1
  return Math.max(1, Math.min(magnification, LENS_MAX_PX / shown.w))
}

export function lensImage(
  shown: Rect,
  focus: Point,
  diameter: number,
  magnification: number,
): { width: number; height: number; left: number; top: number } {
  'worklet'
  const k = lensScale(shown, magnification)
  const width = shown.w * k
  const height = shown.h * k
  const unit = toUnit(focus, shown)
  return { width, height, left: diameter / 2 - unit.x * width, top: diameter / 2 - unit.y * height }
}

export function stretchSize(start: Size, from: Point, to: Point): Size {
  return {
    w: from.x >= MIN_SPAN ? start.w * (to.x / from.x) : start.w,
    h: from.y >= MIN_SPAN ? start.h * (to.y / from.y) : start.h,
  }
}
