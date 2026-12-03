import { describe, expect, it } from 'vitest'
import { lensCenter, lensImage, lensScale, stretchSize } from '../src/imaging/magnify'
import { limitSheet } from '../src/imaging/pageSizes'

const box = { w: 400, h: 600 }

describe('lens', () => {
  it('sits above the finger when there is room', () => {
    const c = lensCenter({ x: 200, y: 400 }, 160, box)
    expect(c.y).toBeLessThan(400 - 80)
    expect(c.x).toBe(200)
  })

  it('moves below the finger near the top edge', () => {
    expect(lensCenter({ x: 200, y: 60 }, 160, box).y).toBeGreaterThan(60)
  })

  it('stays inside the box horizontally', () => {
    expect(lensCenter({ x: 5, y: 300 }, 160, box).x).toBe(80)
    expect(lensCenter({ x: 395, y: 300 }, 160, box).x).toBe(320)
  })

  it('centres the magnified image on the focus point', () => {
    const img = lensImage({ x: 0, y: 100, w: 400, h: 400 }, { x: 100, y: 200 }, 160, 3)
    expect(img.width).toBeCloseTo(1200)
    expect(img.left + 0.25 * img.width).toBeCloseTo(80)
    expect(img.top + 0.25 * img.height).toBeCloseTo(80)
  })

  it('caps the magnified image size', () => {
    expect(lensScale({ x: 0, y: 0, w: 2000, h: 2000 }, 6)).toBeCloseTo(2)
    expect(lensScale({ x: 0, y: 0, w: 9000, h: 9000 }, 6)).toBe(1)
  })
})

describe('paper stretching', () => {
  it('stretches each axis with the finger spread on that axis', () => {
    const size = stretchSize({ w: 200, h: 300 }, { x: 100, y: 100 }, { x: 150, y: 100 })
    expect(size.w).toBeCloseTo(300)
    expect(size.h).toBeCloseTo(300)
  })

  it('ignores an axis when the fingers are almost level on it', () => {
    expect(stretchSize({ w: 200, h: 300 }, { x: 100, y: 10 }, { x: 100, y: 200 }).h).toBe(300)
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
