import { describe, expect, it } from 'vitest'
import { joinWords, orderWords, rangeBetween, wordAt } from '@/ocr/select'

const w = (t: string, x: number, y: number, ww = 40, h = 20) => ({ t, x, y, w: ww, h })

describe('orderWords', () => {
  it('reads lines top to bottom and words left to right', () => {
    const out = orderWords([w('world', 60, 2), w('second', 0, 40), w('hello', 0, 0)])
    expect(out.map((x) => x.t)).toEqual(['hello', 'world', 'second'])
    expect(out.map((x) => x.line)).toEqual([0, 0, 1])
  })
  it('keeps slightly uneven words on one line', () => {
    const out = orderWords([w('a', 0, 0), w('b', 50, 6), w('c', 100, 3)])
    expect(new Set(out.map((x) => x.line)).size).toBe(1)
  })
})

describe('wordAt', () => {
  const words = orderWords([w('one', 0, 0), w('two', 50, 0)])
  it('finds the word under a point', () => {
    expect(wordAt(words, 10, 10)).toBe(0)
    expect(wordAt(words, 60, 10)).toBe(1)
  })
  it('uses padding for near misses and returns -1 far away', () => {
    expect(wordAt(words, 44, 10, 0)).toBe(-1)
    expect(wordAt(words, 44, 10, 8)).toBeGreaterThanOrEqual(0)
    expect(wordAt(words, 500, 500, 8)).toBe(-1)
  })
})

describe('selection text', () => {
  const words = orderWords([w('Dear', 0, 0), w('Sir', 50, 0), w('Please', 0, 40), w('note', 60, 40)])
  it('builds a range in either direction', () => {
    expect(rangeBetween(1, 3)).toEqual([1, 2, 3])
    expect(rangeBetween(3, 1)).toEqual([1, 2, 3])
  })
  it('joins words with spaces and lines with breaks', () => {
    expect(joinWords(words, rangeBetween(0, 3))).toBe('Dear Sir\nPlease note')
    expect(joinWords(words, [3, 0])).toBe('Dear\nnote')
  })
  it('returns nothing for an empty selection', () => {
    expect(joinWords(words, [])).toBe('')
  })
})
