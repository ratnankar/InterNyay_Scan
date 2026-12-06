import { describe, expect, it } from 'vitest'
import { betterTurn, mergeResults, needsTurnCheck, pickScript, readableChars, resultText, unturnRect, type RawLine, type RawResult } from '../src/ocr/merge'

function line(text: string, x: number, y: number, w = 400, h = 30): RawLine {
  return { text, x, y, w, h, elements: text.split(' ').map((t, i) => ({ t, x: x + i * 60, y, w: 50, h })) }
}

function result(...lines: RawLine[]): RawResult {
  return { blocks: lines.map((l) => ({ lines: [l] })) }
}

describe('readableChars', () => {
  it('counts real words and ignores symbol noise', () => {
    expect(readableChars('The petitioner submits that the order is bad')).toBeGreaterThan(30)
    expect(readableChars('| l 1 ~ ^ ¬ ... ;; ||')).toBe(0)
  })

  it('counts Devanagari words but rejects stray combining marks and mixed-script garbage', () => {
    expect(readableChars('माननीय न्यायालय के समक्ष')).toBeGreaterThan(15)
    expect(readableChars('ाे ्ं ॅ')).toBe(0)
    expect(readableChars('abcकखग')).toBe(0)
  })

  it('keeps abbreviations and numbers found in court papers', () => {
    expect(readableChars('FIR NDPS 2026 Cr.P.C. 482')).toBeGreaterThan(12)
  })
})

describe('mergeResults', () => {
  it('keeps Hindi lines from the Devanagari reading and English lines from the Latin reading', () => {
    const latin = result(line('In the Court of Sessions Judge', 40, 40), line('aaa lll ttt qqq', 40, 100))
    const deva = result(line('In tne Gourt ot Sessions Jndge', 40, 40), line('माननीय न्यायालय के समक्ष', 40, 100))
    const merged = mergeResults([latin, deva])
    const text = resultText(merged)
    expect(text).toContain('In the Court of Sessions Judge')
    expect(text).toContain('माननीय न्यायालय के समक्ष')
    expect(text).not.toContain('Gourt')
    expect(text).not.toContain('aaa')
  })

  it('does not duplicate a line both readings found', () => {
    const a = result(line('Date: 22/11/2026', 40, 40))
    const b = result(line('Date: 22/11/2026', 42, 41))
    expect(merged(a, b).blocks.flatMap((x) => x.lines)).toHaveLength(1)
  })

  it('orders blocks from top to bottom', () => {
    const latin = result(line('Second paragraph here', 40, 300))
    const deva = result(line('पहला अनुच्छेद यहाँ', 40, 60))
    const text = resultText(mergeResults([latin, deva]))
    expect(text.indexOf('पहला')).toBeLessThan(text.indexOf('Second'))
  })
})

function merged(...rs: RawResult[]) {
  return mergeResults(rs)
}

describe('pickScript', () => {
  it('returns the reading that found text when the other found none', () => {
    const latin = result(line('The quick brown fox', 10, 10))
    const empty: RawResult = { blocks: [] }
    expect(pickScript(latin, empty)).toBe(latin)
    expect(pickScript(empty, latin)).toBe(latin)
  })
})

describe('turn checks', () => {
  it('asks for a turn check only when detections are many but unreadable', () => {
    expect(needsTurnCheck({ blocks: [] })).toBe(false)
    expect(needsTurnCheck(result(line('The petitioner humbly submits that the order passed by the learned court is wrong and the appeal should be allowed with costs', 0, 0)))).toBe(false)
    expect(needsTurnCheck(result(line('| l ~ ; l | ^', 0, 0)))).toBe(true)
  })

  it('accepts a turned reading only when it is clearly better', () => {
    expect(betterTurn(10, 80)).toBe(true)
    expect(betterTurn(40, 70)).toBe(false)
    expect(betterTurn(0, 30)).toBe(false)
  })
})

describe('unturnRect', () => {
  const W = 1000
  const H = 1400
  const original = { x: 100, y: 200, w: 300, h: 40 }

  it('maps a box read on a page turned clockwise back to the original page', () => {
    const turned = { x: H - (original.y + original.h), y: original.x, w: original.h, h: original.w }
    expect(unturnRect(turned, 90, W, H)).toEqual(original)
  })

  it('maps a box read on a page turned anticlockwise back to the original page', () => {
    const turned = { x: original.y, y: W - (original.x + original.w), w: original.h, h: original.w }
    expect(unturnRect(turned, 270, W, H)).toEqual(original)
  })

  it('maps a box read on an upside-down page back to the original page', () => {
    const turned = { x: W - (original.x + original.w), y: H - (original.y + original.h), w: original.w, h: original.h }
    expect(unturnRect(turned, 180, W, H)).toEqual(original)
  })
})

describe('scalePage', () => {
  it('moves word boxes into the size of the saved page', async () => {
    const { scalePage } = await import('../src/ocr/scale')
    const page = { width: 2400, height: 3200, text: 'a', words: [{ t: 'a', x: 240, y: 320, w: 120, h: 40 }] }
    const out = scalePage(page, 1200, 1600)
    expect(out.width).toBe(1200)
    expect(out.height).toBe(1600)
    expect(out.words[0]).toEqual({ t: 'a', x: 120, y: 160, w: 60, h: 20 })
    expect(scalePage(page, 2400, 3200)).toBe(page)
  })
})
