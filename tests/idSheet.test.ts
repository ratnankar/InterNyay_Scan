import { describe, expect, it } from 'vitest'
import { CARDS_PER_SHEET, SHEET_RATIO, sheetLayout } from '../src/imaging/idSheet'

const card = { width: 1900, height: 1198 }

describe('ID card sheet layout', () => {
  it('puts a single shot in the upper half, centred, and leaves the lower half empty', () => {
    const { width, height, boxes } = sheetLayout([card], 3200)
    expect(boxes).toHaveLength(1)
    const [box] = boxes
    expect(box.x + box.w / 2).toBeCloseTo(width / 2, 3)
    expect(box.y).toBeGreaterThan(0)
    expect(box.y + box.h).toBeLessThan(height / 2)
  })

  it('puts the second shot below the first on the same sheet, without touching it', () => {
    const { width, height, boxes } = sheetLayout([card, card], 3200)
    expect(boxes).toHaveLength(2)
    const [front, back] = boxes
    expect(back.y).toBeGreaterThan(front.y + front.h)
    expect(back.x).toBeCloseTo(front.x, 3)
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.y).toBeGreaterThanOrEqual(0)
      expect(b.x + b.w).toBeLessThanOrEqual(width)
      expect(b.y + b.h).toBeLessThanOrEqual(height)
    }
  })

  it('keeps the first shot where it was when the second one arrives', () => {
    const one = sheetLayout([card], 3200)
    const two = sheetLayout([card, card], 3200)
    expect(two.width).toBe(one.width)
    expect(two.height).toBe(one.height)
    expect(two.boxes[0]).toEqual(one.boxes[0])
  })

  it('makes a portrait sheet and keeps each card in its own proportions', () => {
    const { width, height, boxes } = sheetLayout([card, { width: 1700, height: 1100 }], 3200)
    expect(width / height).toBeCloseTo(SHEET_RATIO, 2)
    boxes.forEach((b, i) => {
      const src = i === 0 ? card : { width: 1700, height: 1100 }
      expect(b.w / b.h).toBeCloseTo(src.width / src.height, 3)
    })
  })

  it('does not shrink a card that fits, and caps the long side of a big sheet', () => {
    const small = sheetLayout([{ width: 600, height: 380 }], 3200)
    expect(small.boxes[0].w).toBeCloseTo(600, 0)
    const big = sheetLayout([{ width: 6000, height: 3800 }], 3200)
    expect(Math.max(big.width, big.height)).toBeLessThanOrEqual(3200)
    expect(big.boxes[0].w).toBeLessThan(6000)
  })

  it('holds at most two cards', () => {
    expect(CARDS_PER_SHEET).toBe(2)
    expect(() => sheetLayout([], 3200)).toThrow()
    expect(() => sheetLayout([card, card, card], 3200)).toThrow()
  })
})
