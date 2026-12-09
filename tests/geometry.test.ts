import { describe, expect, it } from 'vitest'
import { applyHomography, isFullQuad, quadSize, rectQuad, shareToRect, shareUnderBox, solveHomography, toColumnMajor, type Quad } from '../src/imaging/geometry'

describe('homography', () => {
  const quad: Quad = [
    { x: 120, y: 80 },
    { x: 900, y: 140 },
    { x: 860, y: 1200 },
    { x: 60, y: 1100 },
  ]

  it('maps output corners onto the source quad', () => {
    const h = solveHomography(rectQuad(800, 1000), quad)
    const out = [
      applyHomography(h, { x: 0, y: 0 }),
      applyHomography(h, { x: 800, y: 0 }),
      applyHomography(h, { x: 800, y: 1000 }),
      applyHomography(h, { x: 0, y: 1000 }),
    ]
    out.forEach((p, i) => {
      expect(p.x).toBeCloseTo(quad[i].x, 4)
      expect(p.y).toBeCloseTo(quad[i].y, 4)
    })
  })

  it('maps the centre inside the quad', () => {
    const h = solveHomography(rectQuad(800, 1000), quad)
    const c = applyHomography(h, { x: 400, y: 500 })
    expect(c.x).toBeGreaterThan(200)
    expect(c.x).toBeLessThan(800)
    expect(c.y).toBeGreaterThan(200)
    expect(c.y).toBeLessThan(1100)
  })

  it('is the identity for a full rectangle', () => {
    const h = solveHomography(rectQuad(500, 700), rectQuad(500, 700))
    const p = applyHomography(h, { x: 123, y: 456 })
    expect(p.x).toBeCloseTo(123, 6)
    expect(p.y).toBeCloseTo(456, 6)
  })

  it('rejects a degenerate quad', () => {
    const flat: Quad = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 30, y: 0 },
    ]
    expect(() => solveHomography(rectQuad(100, 100), flat)).toThrow()
  })

  it('orders uniform values column-major', () => {
    expect(toColumnMajor([1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([1, 4, 7, 2, 5, 8, 3, 6, 9])
  })
})

describe('quad helpers', () => {
  it('detects a full quad within tolerance', () => {
    expect(isFullQuad(rectQuad(1000, 1400), 1000, 1400)).toBe(true)
    const inset: Quad = [
      { x: 80, y: 80 },
      { x: 920, y: 80 },
      { x: 920, y: 1320 },
      { x: 80, y: 1320 },
    ]
    expect(isFullQuad(inset, 1000, 1400)).toBe(false)
  })

  it('measures quad size by the longer opposite edges', () => {
    const s = quadSize(rectQuad(300, 400))
    expect(s.width).toBe(300)
    expect(s.height).toBe(400)
  })
})

// The pixel crop the camera used before the box was kept as shares of the photo.
function pixelCropAtFullSize(photoW: number, photoH: number, viewW: number, viewH: number, guide: { x: number; y: number; w: number; h: number }) {
  const scale = Math.max(viewW / photoW, viewH / photoH)
  const offsetX = (photoW * scale - viewW) / 2
  const offsetY = (photoH * scale - viewH) / 2
  const originX = Math.max(0, Math.round((guide.x + offsetX) / scale))
  const originY = Math.max(0, Math.round((guide.y + offsetY) / scale))
  return {
    originX,
    originY,
    width: Math.max(1, Math.min(photoW - originX, Math.round(guide.w / scale))),
    height: Math.max(1, Math.min(photoH - originY, Math.round(guide.h / scale))),
  }
}

describe('crop box as shares of the photo', () => {
  const cases: [number, number, number, number][] = [
    [3024, 4032, 390, 520],
    [4032, 3024, 412, 549],
    [2160, 2880, 360, 480],
    [3840, 2880, 430, 640],
  ]

  it.each(cases)('covers the same pixels as the full-size crop (photo %i x %i, view %i x %i)', (pw, ph, vw, vh) => {
    const w = vw * 0.9
    const h = w / (85.6 / 53.98)
    const guide = { x: (vw - w) / 2, y: (vh - h) / 2, w, h }
    const share = shareUnderBox(pw, ph, vw, vh, guide)
    const full = pixelCropAtFullSize(pw, ph, vw, vh, guide)
    const got = shareToRect(share, pw, ph)
    for (const key of ['originX', 'originY', 'width', 'height'] as const) expect(Math.abs(got[key] - full[key])).toBeLessThanOrEqual(1)
  })

  it('scales with the picture it is applied to', () => {
    const share = { x: 0.1, y: 0.2, w: 0.5, h: 0.25 }
    expect(shareToRect(share, 1000, 2000)).toEqual({ originX: 100, originY: 400, width: 500, height: 500 })
    expect(shareToRect(share, 500, 1000)).toEqual({ originX: 50, originY: 200, width: 250, height: 250 })
  })

  it('stays inside the picture and at least one pixel big', () => {
    expect(shareToRect({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, 100, 100)).toEqual({ originX: 90, originY: 90, width: 10, height: 10 })
    expect(shareToRect({ x: 2, y: -1, w: 0, h: 0 }, 100, 100)).toEqual({ originX: 99, originY: 0, width: 1, height: 1 })
  })
})
