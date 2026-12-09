import { describe, expect, it } from 'vitest'
import { findDocumentQuad } from '../src/imaging/autoCrop'
import type { Quad } from '../src/imaging/geometry'
import { coverMap, quadShift, quadToView, reconcileQuad } from '../src/imaging/live'
import { nearestWord, orderWords, selectionExtent } from '../src/ocr/select'

const box: Quad = [
  { x: 10, y: 20 },
  { x: 90, y: 20 },
  { x: 90, y: 120 },
  { x: 10, y: 120 },
]

// The box above as shares (0..1) of a 100 x 200 frame.
const normalizeBox = box.map((p) => ({ x: p.x / 100, y: p.y / 200 })) as Quad

describe('live outline mapping', () => {
  it('maps one to one when the view has the photo shape', () => {
    const v = quadToView(normalizeBox, 100, 200, 300, 600)
    expect(v[0].x).toBeCloseTo(30)
    expect(v[2].y).toBeCloseTo(360)
  })
  it('accounts for the cropped edges when the view is shorter', () => {
    const m = coverMap(300, 400, 300, 300)
    expect(m.scale).toBe(1)
    expect(m.offsetY).toBe(50)
    const v = quadToView([{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 1, y: 1 }, { x: 0, y: 1 }], 300, 400, 300, 300)
    expect(v[0].y).toBeCloseTo(150)
  })
  it('measures how far an outline moved', () => {
    const b: Quad = box.map((p) => ({ x: p.x + 10, y: p.y })) as Quad
    expect(quadShift(box, b)).toBeCloseTo(10)
  })
})

describe('fast page detection', () => {
  it('still finds a bright page on a dark table', () => {
    const w = 160
    const h = 220
    const gray = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) gray[y * w + x] = x >= 20 && x <= 140 && y >= 30 && y <= 190 ? 225 : 40
    const q = findDocumentQuad(gray, w, h, true)
    expect(q).not.toBeNull()
    expect(q![0].x).toBeCloseTo(20, -1)
    expect(q![2].y).toBeCloseTo(190, -1)
  })
})

describe('selection handles', () => {
  const words = orderWords([
    { t: 'a', x: 0, y: 0, w: 20, h: 10 },
    { t: 'b', x: 30, y: 0, w: 20, h: 10 },
    { t: 'c', x: 0, y: 30, w: 20, h: 10 },
    { t: 'd', x: 30, y: 30, w: 20, h: 10 },
  ] as never)
  it('finds the first and last picked word', () => {
    expect(selectionExtent(new Set([2, 1, 3]), 4)).toEqual({ lo: 1, hi: 3 })
    expect(selectionExtent(new Set(), 4)).toBeNull()
    expect(selectionExtent(new Set([9]), 4)).toBeNull()
  })
  it('lands on the closest word even off the text', () => {
    expect(nearestWord(words, 100, 2)).toBe(1)
    expect(nearestWord(words, -20, 38)).toBe(2)
    expect(nearestWord(words, 35, 20)).toBe(1)
  })
})

describe('reconcileQuad', () => {
  const W = 1000
  const H = 1400
  const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] as Quad
  const seen = box(0.1, 0.1, 0.9, 0.9)

  it('keeps the photo result, even when it differs from what was seen', () => {
    const d = box(400, 400, 600, 600)
    expect(reconcileQuad(d, seen, W, H)).toBe(d)
    expect(reconcileQuad(d, null, W, H)).toBe(d)
    expect(reconcileQuad(null, null, W, H)).toBeNull()
  })

  it('falls back to what was seen when the photo found nothing', () => {
    const q = reconcileQuad(null, seen, W, H)!
    expect(q[0]).toEqual({ x: 100, y: 140 })
    expect(q[2]).toEqual({ x: 900, y: 1260 })
  })
})
