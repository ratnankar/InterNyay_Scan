export type Point = { x: number; y: number }
export type Size = { w: number; h: number }
export type Rect = { x: number; y: number; w: number; h: number }
export type View = { s: number; ox: number; oy: number }

export const MIN_ZOOM = 1
export const MAX_ZOOM = 8
export const LENS_GAP = 22
export const LENS_MAX_PX = 4000
export const MIN_SPAN = 40
export const HOME: View = { s: 1, ox: 0, oy: 0 }

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value))
}

export function fitRect(box: Size, content: Size): Rect {
  if (box.w <= 0 || box.h <= 0 || content.w <= 0 || content.h <= 0) return { x: 0, y: 0, w: 0, h: 0 }
  const scale = Math.min(box.w / content.w, box.h / content.h)
  const w = content.w * scale
  const h = content.h * scale
  return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h }
}

export function viewRect(base: Rect, view: View): Rect {
  const w = base.w * view.s
  const h = base.h * view.s
  return {
    x: base.x + base.w / 2 + view.ox - w / 2,
    y: base.y + base.h / 2 + view.oy - h / 2,
    w,
    h,
  }
}

function keepInside(start: number, size: number, box: number): number {
  if (size <= box) return (box - size) / 2
  return clamp(start, box - size, 0)
}

function viewFromRect(base: Rect, rect: Rect, s: number): View {
  return {
    s,
    ox: rect.x + rect.w / 2 - (base.x + base.w / 2),
    oy: rect.y + rect.h / 2 - (base.y + base.h / 2),
  }
}

export function clampView(view: View, base: Rect, box: Size): View {
  const s = clamp(view.s, MIN_ZOOM, MAX_ZOOM)
  const rect = viewRect(base, { s, ox: view.ox, oy: view.oy })
  const x = keepInside(rect.x, rect.w, box.w)
  const y = keepInside(rect.y, rect.h, box.h)
  return viewFromRect(base, { x, y, w: rect.w, h: rect.h }, s)
}

export function toUnit(point: Point, rect: Rect): Point {
  return {
    x: rect.w > 0 ? (point.x - rect.x) / rect.w : 0.5,
    y: rect.h > 0 ? (point.y - rect.y) / rect.h : 0.5,
  }
}

export function fromUnit(unit: Point, rect: Rect): Point {
  return { x: rect.x + unit.x * rect.w, y: rect.y + unit.y * rect.h }
}

export function clampToRect(point: Point, rect: Rect): Point {
  return {
    x: clamp(point.x, rect.x, rect.x + rect.w),
    y: clamp(point.y, rect.y, rect.y + rect.h),
  }
}

export function pinchView(start: View, base: Rect, box: Size, anchor: Point, focal: Point, ratio: number): View {
  const from = viewRect(base, start)
  const s = clamp(start.s * ratio, MIN_ZOOM, MAX_ZOOM)
  const w = base.w * s
  const h = base.h * s
  const unit = toUnit(anchor, from)
  const x = focal.x - unit.x * w
  const y = focal.y - unit.y * h
  return clampView(viewFromRect(base, { x, y, w, h }, s), base, box)
}

export function lensCenter(focus: Point, diameter: number, box: Size): Point {
  const r = diameter / 2
  const above = focus.y - r - LENS_GAP
  const y = above - r >= 0 ? above : focus.y + r + LENS_GAP
  return {
    x: clamp(focus.x, r, Math.max(r, box.w - r)),
    y: clamp(y, r, Math.max(r, box.h - r)),
  }
}

export function lensScale(shown: Rect, magnification: number): number {
  if (shown.w <= 0) return 1
  return Math.max(1, Math.min(magnification, LENS_MAX_PX / shown.w))
}

export function lensImage(
  shown: Rect,
  focus: Point,
  diameter: number,
  magnification: number,
): { width: number; height: number; left: number; top: number } {
  const k = lensScale(shown, magnification)
  const width = shown.w * k
  const height = shown.h * k
  const unit = toUnit(focus, shown)
  return { width, height, left: diameter / 2 - unit.x * width, top: diameter / 2 - unit.y * height }
}

export function lensRegion(shown: Rect, diameter: number, magnification: number): number {
  return diameter / lensScale(shown, magnification)
}

export function fillView(current: View, base: Rect, box: Size, focus: Point, region: number): View {
  const ratio = Math.min(box.w, box.h) / Math.max(1, region)
  return pinchView(current, base, box, focus, { x: box.w / 2, y: box.h / 2 }, ratio)
}

export function touchDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function touchCenter(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

export function touchSpan(a: Point, b: Point): Point {
  return { x: Math.abs(a.x - b.x), y: Math.abs(a.y - b.y) }
}

export function stretchSize(start: Size, from: Point, to: Point): Size {
  return {
    w: from.x >= MIN_SPAN ? start.w * (to.x / from.x) : start.w,
    h: from.y >= MIN_SPAN ? start.h * (to.y / from.y) : start.h,
  }
}
