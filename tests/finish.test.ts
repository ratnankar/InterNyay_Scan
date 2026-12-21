import { describe, expect, it } from 'vitest'
import { eraseAt, finishStroke, snapShape } from '../src/imaging/marks'

describe('finishStroke', () => {
  it('levels a nearly straight marker pass', () => {
    const out = finishStroke([0.1, 0.5, 0.3, 0.502, 0.6, 0.504], 'highlight', 1000, 1000)
    expect(out).toHaveLength(4)
    expect(out[1]).toBeCloseTo(out[3])
  })
  it('keeps a curved marker stroke curved', () => expect(finishStroke([0.1, 0.5, 0.3, 0.6, 0.6, 0.5], 'highlight', 1000, 1000)).toHaveLength(6))
  it('keeps the ends of a pen stroke', () => {
    const out = finishStroke([0.1, 0.1, 0.2, 0.3, 0.4, 0.2], 'pen', 1000, 1000)
    expect([out[0], out[1], out[4], out[5]]).toEqual([0.1, 0.1, 0.4, 0.2])
  })
})

describe('snapShape', () => {
  it('levels a line', () => expect(snapShape('line', { x: 0.1, y: 0.5 }, { x: 0.6, y: 0.51 }, 1000, 1000).y).toBeCloseTo(0.5))
  it('leaves a slanted line', () => expect(snapShape('line', { x: 0, y: 0 }, { x: 0.5, y: 0.2 }, 1000, 1000)).toEqual({ x: 0.5, y: 0.2 }))
})

describe('eraseAt', () => {
  const line = [{ kind: 'pen' as const, color: '#000', width: 0.004, points: [0.1, 0.5, 0.9, 0.5] }]
  it('splits a line where it is rubbed', () => expect(eraseAt(line, 0.5, 0.5, 20, 1000, 1000)).toHaveLength(2))
  it('returns the same list on a miss', () => expect(eraseAt(line, 0.5, 0.1, 20, 1000, 1000)).toBe(line))
})
