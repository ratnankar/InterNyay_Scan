import { describe, expect, it } from 'vitest'
import {
  HOME,
  MAX_ZOOM,
  clampView,
  fillView,
  fitRect,
  fromUnit,
  lensCenter,
  lensImage,
  lensRegion,
  lensScale,
  pinchView,
  stretchSize,
  toUnit,
  viewRect,
} from '../src/imaging/magnify'
import { limitSheet } from '../src/imaging/pageSizes'

const box = { w: 400, h: 600 }
const base = fitRect(box, { w: 1000, h: 1400 })

describe('fitRect', () => {
  it('centres the content inside the box', () => {
    const r = fitRect({ w: 400, h: 600 }, { w: 1000, h: 500 })
    expect(r.w).toBeCloseTo(400)
    expect(r.h).toBeCloseTo(200)
    expect(r.x).toBeCloseTo(0)
    expect(r.y).toBeCloseTo(200)
  })

  it('returns an empty rect for an unmeasured box', () => {
    expect(fitRect({ w: 0, h: 0 }, { w: 10, h: 10 })).toEqual({ x: 0, y: 0, w: 0, h: 0 })
  })
})

describe('views', () => {
  it('home view matches the fitted rect', () => {
    expect(viewRect(base, HOME)).toEqual(base)
  })

  it('keeps the page centred while it is narrower than the box', () => {
    const wideBox = { w: 600, h: 600 }
    const narrow = fitRect(wideBox, { w: 500, h: 1000 })
    const v = clampView({ s: 1.1, ox: 80, oy: 0 }, narrow, wideBox)
    const r = viewRect(narrow, v)
    expect(r.x + r.w / 2).toBeCloseTo(wideBox.w / 2)
  })

  it('never leaves a gap at the edges when zoomed in', () => {
    const v = clampView({ s: 3, ox: 9999, oy: -9999 }, base, box)
    const r = viewRect(base, v)
    expect(r.x).toBeLessThanOrEqual(0.0001)
    expect(r.x + r.w).toBeGreaterThanOrEqual(box.w - 0.0001)
    expect(r.y).toBeLessThanOrEqual(0.0001)
    expect(r.y + r.h).toBeGreaterThanOrEqual(box.h - 0.0001)
  })

  it('limits zoom to the allowed range', () => {
    expect(clampView({ s: 50, ox: 0, oy: 0 }, base, box).s).toBe(MAX_ZOOM)
    expect(clampView({ s: 0.2, ox: 0, oy: 0 }, base, box).s).toBe(1)
  })
})

describe('pinchView', () => {
  it('keeps the pinched content point under the fingers', () => {
    const anchor = { x: 250, y: 200 }
    const before = toUnit(anchor, viewRect(base, HOME))
    const next = pinchView(HOME, base, box, anchor, anchor, 2.5)
    const after = fromUnit(before, viewRect(base, next))
    expect(next.s).toBeCloseTo(2.5)
    expect(after.x).toBeCloseTo(anchor.x, 3)
    expect(after.y).toBeCloseTo(anchor.y, 3)
  })

  it('pans along with the fingers', () => {
    const zoomed = pinchView(HOME, base, box, { x: 200, y: 300 }, { x: 200, y: 300 }, 3)
    const moved = pinchView(zoomed, base, box, { x: 200, y: 300 }, { x: 150, y: 260 }, 1)
    expect(viewRect(base, moved).x).toBeLessThan(viewRect(base, zoomed).x)
    expect(viewRect(base, moved).y).toBeLessThan(viewRect(base, zoomed).y)
  })
})

describe('lens', () => {
  it('sits above the finger when there is room', () => {
    const c = lensCenter({ x: 200, y: 400 }, 160, box)
    expect(c.y).toBeLessThan(400 - 80)
    expect(c.x).toBe(200)
  })

  it('moves below the finger near the top edge', () => {
    const c = lensCenter({ x: 200, y: 60 }, 160, box)
    expect(c.y).toBeGreaterThan(60)
  })

  it('stays inside the box horizontally', () => {
    expect(lensCenter({ x: 5, y: 300 }, 160, box).x).toBe(80)
    expect(lensCenter({ x: 395, y: 300 }, 160, box).x).toBe(320)
  })

  it('centres the magnified image on the focus point', () => {
    const shown = { x: 0, y: 100, w: 400, h: 400 }
    const focus = { x: 100, y: 200 }
    const img = lensImage(shown, focus, 160, 3)
    expect(img.width).toBeCloseTo(1200)
    expect(img.left + 0.25 * img.width).toBeCloseTo(80)
    expect(img.top + 0.25 * img.height).toBeCloseTo(80)
  })

  it('caps the magnified image size', () => {
    const shown = { x: 0, y: 0, w: 2000, h: 2000 }
    expect(lensScale(shown, 6)).toBeCloseTo(2)
    expect(lensScale({ ...shown, w: 9000 }, 6)).toBe(1)
  })

  it('reports the covered region in screen pixels', () => {
    expect(lensRegion({ x: 0, y: 0, w: 400, h: 400 }, 160, 4)).toBeCloseTo(40)
  })
})

describe('fillView', () => {
  it('brings the focus point to the middle and enlarges it', () => {
    const focus = { x: 120, y: 180 }
    const unit = toUnit(focus, viewRect(base, HOME))
    const next = fillView(HOME, base, box, focus, 100)
    const placed = fromUnit(unit, viewRect(base, next))
    expect(next.s).toBeGreaterThan(1)
    expect(placed.x).toBeGreaterThan(100)
    expect(placed.x).toBeLessThan(300)
  })
})

describe('paper stretching', () => {
  it('stretches each axis with the finger spread on that axis', () => {
    const size = stretchSize({ w: 200, h: 300 }, { x: 100, y: 100 }, { x: 150, y: 100 })
    expect(size.w).toBeCloseTo(300)
    expect(size.h).toBeCloseTo(300)
  })

  it('ignores an axis when the fingers are almost level on it', () => {
    const size = stretchSize({ w: 200, h: 300 }, { x: 100, y: 10 }, { x: 100, y: 200 })
    expect(size.h).toBe(300)
  })

  it('keeps the sheet inside its limits and aspect range', () => {
    const wide = limitSheet(5000, 100, 300, 500, 90)
    expect(wide.w / wide.h).toBeLessThanOrEqual(2.5 + 1e-9)
    expect(wide.w).toBeLessThanOrEqual(300)
    const tall = limitSheet(90, 5000, 300, 500, 90)
    expect(tall.w / tall.h).toBeGreaterThanOrEqual(0.4 - 1e-9)
    expect(tall.h).toBeLessThanOrEqual(500)
  })
})
