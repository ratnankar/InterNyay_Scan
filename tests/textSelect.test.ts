import { describe, expect, it } from 'vitest'
import { orderWords } from '@/ocr/select'
import { areaRects, rectsBounds, selectionRects, wordsInRect } from '@/workspace/textSelect'

const w = (t: string, x: number, y: number, ww = 40, h = 20) => ({ t, x, y, w: ww, h })
const page = (words: ReturnType<typeof w>[]) => ({ width: 1000, height: 1000, words: orderWords(words) })

describe('selectionRects', () => {
  it('gives one tight box per line', () => {
    const pw = page([w('a', 100, 100), w('b', 150, 100), w('c', 100, 140), w('d', 150, 140)])
    const rects = selectionRects(pw, 0, 3)
    expect(rects).toHaveLength(2)
    expect(rects[0].x).toBeLessThan(0.1)
    expect(rects[0].x + rects[0].w).toBeLessThan(0.21)
  })
  it('does not paint the empty gap between table columns', () => {
    const pw = page([w('Shankar', 100, 100, 80), w('hello', 600, 100, 60)])
    const rects = selectionRects(pw, 0, 1)
    expect(rects).toHaveLength(2)
    expect(rects[0].x + rects[0].w).toBeLessThan(0.2)
    expect(rects[1].x).toBeGreaterThan(0.55)
  })
})

describe('line bands', () => {
  it('gives every box on one line the same top and height', () => {
    const pw = page([w('Shankar', 100, 100, 80, 18), w('hello', 600, 103, 60, 14), w('next', 100, 150, 50, 20)])
    const rects = selectionRects(pw, 0, 1)
    expect(rects).toHaveLength(2)
    expect(rects[0].y).toBeCloseTo(rects[1].y, 6)
    expect(rects[0].h).toBeCloseTo(rects[1].h, 6)
  })
  it('never lets a box run into the line below', () => {
    const pw = page([w('a', 100, 100), w('b', 100, 124)])
    const [first, second] = [selectionRects(pw, 0, 0)[0], selectionRects(pw, 1, 1)[0]]
    expect(first.y + first.h).toBeLessThanOrEqual(second.y + 1e-9)
  })
})

describe('areaRects', () => {
  const pw = page([w('in1', 100, 100), w('in2', 150, 100), w('out', 100, 600)])
  it('keeps only the words inside the dragged area', () => {
    const rect = { x: 0.05, y: 0.05, w: 0.3, h: 0.2 }
    expect(wordsInRect(pw, rect)).toHaveLength(2)
    const rects = areaRects(pw, rect)
    expect(rects).toHaveLength(1)
    const b = rectsBounds(rects)!
    expect(b.y + b.h).toBeLessThan(0.15)
  })
  it('returns nothing for an area with no text', () => {
    expect(areaRects(pw, { x: 0.6, y: 0.1, w: 0.3, h: 0.2 })).toEqual([])
  })
})

import { packWords, unpackWords } from '@/workspace/wordPack'

describe('word cache', () => {
  const words = [w('hello', 10.04, 20, 40, 12), w('world', 60, 20, 44, 12)]
  it('round trips the words of a page', () => {
    expect(unpackWords(packWords(800, 1000, words), 800, 1000)).toEqual([w('hello', 10, 20, 40, 12), w('world', 60, 20, 44, 12)])
  })
  it('ignores a page that was read at a different size, or a damaged entry', () => {
    expect(unpackWords(packWords(800, 1000, words), 1600, 2000)).toBeNull()
    expect(unpackWords('{"v":1,"w":800,"h":1000,"k":[["a",1]]}', 800, 1000)).toBeNull()
    expect(unpackWords('nope', 800, 1000)).toBeNull()
    expect(unpackWords(null, 800, 1000)).toBeNull()
  })
})
