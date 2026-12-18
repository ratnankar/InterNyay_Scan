import { describe, expect, it } from 'vitest'
import { rectText, wordsInRect } from '../src/ocr/rectText'

const w = (t: string, x: number, y: number, ww = 40, h = 12) => ({ t, x, y, w: ww, h })

describe('rectText', () => {
  it('keeps a word that the selection edge cuts through', () => {
    const words = [w('Time', 10, 10), w('Speaker', 100, 10, 60)]
    expect(wordsInRect(words, { x: 30, y: 8, w: 200, h: 16 }).map((x) => x.t)).toEqual(['Time', 'Speaker'])
  })

  it('reads a table row by row, not column by column', () => {
    const words = [
      w('Time', 10, 10), w('Speaker', 120, 10, 60), w('Dialogue', 260, 10, 60),
      w('00:01', 10, 40), w('Shankar', 120, 40, 60), w('hello', 260, 40),
      w('00:02', 10, 70), w('Puran', 120, 70, 60), w('hi', 260, 70),
    ]
    expect(rectText(words, { x: 0, y: 0, w: 400, h: 100 })).toBe('Time | Speaker | Dialogue\n00:01 | Shankar | hello\n00:02 | Puran | hi')
  })

  it('joins ordinary text into one paragraph', () => {
    const words = [w('Amendment', 10, 10, 60), w('by', 75, 10, 15), w('section', 10, 30, 50), w('3(g)', 65, 30, 30)]
    expect(rectText(words, { x: 0, y: 0, w: 200, h: 60 })).toBe('Amendment by section 3(g)')
  })
})
