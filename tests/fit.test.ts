import { describe, expect, it } from 'vitest'
import { fitToText, type PageWords } from '../src/workspace/textSelect'

const page = { width: 1000, height: 1000, words: [{ t: 'a', x: 100, y: 100, w: 100, h: 20 }, { t: 'b', x: 220, y: 100, w: 100, h: 20 }] } as unknown as PageWords

describe('fitToText', () => {
  it('centres a swipe on the line it covers', () => expect(fitToText([0.15, 0.105, 0.3, 0.115], page)?.points[1]).toBeCloseTo(0.11))
  it('ignores a swipe on blank paper', () => expect(fitToText([0.15, 0.5, 0.3, 0.5], page)).toBeNull())
})
