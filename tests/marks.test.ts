import { describe, expect, it } from 'vitest'
import { customId, fitCanvas, isCustom, pageSizeRatio } from '@/imaging/pageSizes'
import { isDrawn, moveStrokes, orientedSize, pointInPolygon, shapePaths, simplifyPoints, strokeBounds, strokeNear, strokesInLasso, textBounds, turnPoint, turnStrokes, turnTexts, type Stroke, type TextBox } from '@/imaging/marks'

describe('page sizes', () => {
  it('keeps the scan size for auto fit', () => {
    expect(fitCanvas(1000, 1400, null)).toEqual({ width: 1000, height: 1400 })
  })
  it('pads a landscape scan onto a portrait page without shrinking it', () => {
    const r = pageSizeRatio('a4p') as number
    const c = fitCanvas(2000, 1000, r)
    expect(c.width).toBe(2000)
    expect(c.width / c.height).toBeCloseTo(r, 6)
    expect(c.height).toBeGreaterThan(1000)
  })
  it('pads a tall scan onto a landscape page', () => {
    const r = pageSizeRatio('letterl') as number
    const c = fitCanvas(1000, 1500, r)
    expect(c.height).toBe(1500)
    expect(c.width / c.height).toBeCloseTo(r, 6)
  })
  it('landscape ratios are the inverse of portrait', () => {
    expect((pageSizeRatio('legalp') as number) * (pageSizeRatio('legall') as number)).toBeCloseTo(1, 9)
  })
})

describe('custom page size', () => {
  it('round-trips a ratio and clamps extremes', () => {
    expect(isCustom(customId(0.8))).toBe(true)
    expect(pageSizeRatio(customId(0.8))).toBeCloseTo(0.8, 3)
    expect(pageSizeRatio(customId(9))).toBe(2.5)
    expect(pageSizeRatio(customId(0.01))).toBe(0.4)
  })
})

describe('rotation of marks', () => {
  it('four quarter turns return a point to where it started', () => {
    let p = { x: 0.2, y: 0.7 }
    for (let i = 0; i < 4; i++) p = turnPoint(p.x, p.y)
    expect(p.x).toBeCloseTo(0.2, 9)
    expect(p.y).toBeCloseTo(0.7, 9)
  })
  it('moves the top-left corner to the top-right', () => {
    expect(turnPoint(0, 0)).toEqual({ x: 1, y: 0 })
  })
  it('turns strokes and text boxes together', () => {
    const s: Stroke = { kind: 'pen', color: '#000', width: 0.01, points: [0, 0, 1, 0] }
    expect(turnStrokes([s])[0].points).toEqual([1, 0, 1, 1])
    const t: TextBox = { id: 'a', text: 'x', cx: 0.25, cy: 0.5, size: 0.04, w: 0.3, color: '#000', bg: false, rot: 270 }
    const turned = turnTexts([t])[0]
    expect(turned.rot).toBe(0)
    expect(turned.cx).toBeCloseTo(0.5, 9)
    expect(turned.cy).toBeCloseTo(0.25, 9)
  })
  it('swaps oriented size for quarter rotations', () => {
    const page = { width: 1000, height: 1400, quad: null, rotation: 90 as const }
    expect(orientedSize(page)).toEqual({ width: 1400, height: 1000 })
  })
})

describe('text bounds', () => {
  it('swaps width and height when rotated a quarter turn', () => {
    const b = textBounds({ cx: 0.5, cy: 0.5, rot: 90 }, 1000, 2000, 400, 100)
    expect(b.width).toBe(100)
    expect(b.height).toBe(400)
    expect(b.x).toBe(450)
    expect(b.y).toBe(800)
  })
})

describe('simplifyPoints', () => {
  it('keeps the first and last point and drops near duplicates', () => {
    const out = simplifyPoints([0, 0, 0.001, 0, 0.002, 0, 0.5, 0, 0.501, 0, 1, 0], 0.01)
    expect(out.slice(0, 2)).toEqual([0, 0])
    expect(out.slice(-2)).toEqual([1, 0])
    expect(out.length).toBeLessThan(12)
  })
})

const pen = (points: number[], extra: Partial<Stroke> = {}): Stroke => ({ kind: 'pen', color: '#FF3B30', width: 0.004, points, ...extra })

describe('shapes', () => {
  it('draws a line as one two-point stroke', () => {
    expect(shapePaths('line', { x: 0.1, y: 0.2 }, { x: 0.6, y: 0.7 }, 1000, 1400)).toEqual([[0.1, 0.2, 0.6, 0.7]])
  })
  it('closes a rectangle and doubles its corners so they stay sharp', () => {
    const [r] = shapePaths('rect', { x: 0.2, y: 0.2 }, { x: 0.8, y: 0.6 }, 1000, 1400)
    expect(r.slice(0, 2)).toEqual([0.2, 0.2])
    expect(r.slice(-2)).toEqual([0.2, 0.2])
    expect(r.length).toBe(18)
  })
  it('closes an oval and keeps it inside the box it was dragged over', () => {
    const [o] = shapePaths('ellipse', { x: 0.2, y: 0.3 }, { x: 0.6, y: 0.5 }, 1000, 1000)
    expect(o.slice(0, 2)).toEqual(o.slice(-2).map((v) => v))
    for (let i = 0; i < o.length; i += 2) {
      expect(o[i]).toBeGreaterThanOrEqual(0.2 - 1e-9)
      expect(o[i]).toBeLessThanOrEqual(0.6 + 1e-9)
      expect(o[i + 1]).toBeGreaterThanOrEqual(0.3 - 1e-9)
      expect(o[i + 1]).toBeLessThanOrEqual(0.5 + 1e-9)
    }
  })
  it('gives an arrow a shaft and a head that ends at the tip, the same size on a tall page', () => {
    const [shaft, head] = shapePaths('arrow', { x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, 1000, 2000)
    expect(shaft).toEqual([0.2, 0.5, 0.8, 0.5])
    expect(head.slice(2, 4)).toEqual([0.8, 0.5])
    // Wings are mirror images above and below the shaft, in pixels as well as in page shares.
    expect((head[1] - 0.5) * 2000).toBeCloseTo(-(head[5] - 0.5) * 2000, 6)
    expect(head[0]).toBeLessThan(0.8)
  })
  it('does not fail on a zero-length arrow', () => {
    expect(shapePaths('arrow', { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 1000, 1000)).toHaveLength(1)
  })
})

describe('erasing and selecting', () => {
  const line = pen([0.1, 0.5, 0.9, 0.5])
  it('finds a stroke near a point and not far from it', () => {
    expect(strokeNear(line, 0.5, 0.505, 10, 1000, 1000)).toBe(true)
    expect(strokeNear(line, 0.5, 0.6, 10, 1000, 1000)).toBe(false)
  })
  it('counts the stroke width as part of its reach', () => {
    const fat = pen([0.1, 0.5, 0.9, 0.5], { width: 0.05 })
    expect(strokeNear(fat, 0.5, 0.52, 1, 1000, 1000)).toBe(true)
  })
  it('only treats drawn marks as erasable', () => {
    expect(isDrawn(pen([0, 0, 1, 1]))).toBe(true)
    expect(isDrawn(pen([0, 0, 1, 1], { kind: 'pencil' }))).toBe(true)
    expect(isDrawn(pen([0, 0, 1, 1], { kind: 'highlight' }))).toBe(true)
    expect(isDrawn(pen([0, 0, 1, 1], { kind: 'magic' }))).toBe(false)
    expect(isDrawn(pen([0, 0, 1, 1], { kind: 'clean' }))).toBe(false)
  })
  it('tests points against a polygon', () => {
    const square = [0.2, 0.2, 0.8, 0.2, 0.8, 0.8, 0.2, 0.8]
    expect(pointInPolygon(0.5, 0.5, square)).toBe(true)
    expect(pointInPolygon(0.9, 0.5, square)).toBe(false)
  })
  it('lassos the drawn strokes that lie mostly inside the loop', () => {
    const inside = pen([0.4, 0.4, 0.5, 0.5, 0.6, 0.6])
    const outside = pen([0.9, 0.9, 0.95, 0.95])
    const paper = pen([0.4, 0.4, 0.5, 0.5], { kind: 'magic' })
    const loop = [0.2, 0.2, 0.8, 0.2, 0.8, 0.8, 0.2, 0.8]
    expect(strokesInLasso([inside, outside, paper], loop)).toEqual([0])
    expect(strokesInLasso([inside], [0.2, 0.2, 0.8, 0.2])).toEqual([])
  })
  it('moves the chosen strokes and stops at the page edge without squashing them', () => {
    const a = pen([0.2, 0.2, 0.4, 0.4])
    const b = pen([0.8, 0.8, 0.9, 0.9])
    const moved = moveStrokes([a, b], [0], 0.1, 0.05)
    expect(moved[0].points[0]).toBeCloseTo(0.3, 9)
    expect(moved[0].points[1]).toBeCloseTo(0.25, 9)
    expect(moved[1]).toBe(b)
    const edge = moveStrokes([a], [0], 5, 0)
    expect(strokeBounds(edge, [0])).toEqual({ x0: 0.8, y0: 0.2, x1: 1, y1: 0.4 })
    const back = moveStrokes([a], [0], -5, -5)
    expect(strokeBounds(back, [0])).toEqual({ x0: 0, y0: 0, x1: 0.2, y1: 0.2 })
  })
})
