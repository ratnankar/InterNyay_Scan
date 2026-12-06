import { describe, expect, it } from 'vitest'
import { curveOps, fillSigmas } from '../src/imaging/marks'
import { sameSize } from '../src/api/sameSize'

describe('curveOps', () => {
  it('is empty without points', () => expect(curveOps([])).toEqual([]))
  it('keeps a tap as a single point', () => expect(curveOps([3, 4])).toEqual([{ op: 'M', v: [3, 4] }]))
  it('draws two points as a line', () => {
    expect(curveOps([0, 0, 10, 10])).toEqual([
      { op: 'M', v: [0, 0] },
      { op: 'L', v: [10, 10] },
    ])
  })
  it('smooths through midpoints and ends on the last point', () => {
    const ops = curveOps([0, 0, 10, 0, 10, 10])
    expect(ops[0]).toEqual({ op: 'M', v: [0, 0] })
    expect(ops[1]).toEqual({ op: 'Q', v: [10, 0, 10, 5] })
    expect(ops[ops.length - 1]).toEqual({ op: 'L', v: [10, 10] })
  })
})

describe('fillSigmas', () => {
  it('grows from fine to wide', () => {
    const [a, b, c] = fillSigmas(20, 500)
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(c)
  })
  it('never exceeds the cap or drops under 1.5', () => {
    expect(Math.max(...fillSigmas(40, 60))).toBeLessThanOrEqual(60)
    expect(fillSigmas(0, 100)[0]).toBeGreaterThanOrEqual(1.5)
  })
})

describe('sameSize', () => {
  it('rejects empty files', () => {
    expect(sameSize(0, 100)).toBe(false)
    expect(sameSize(null, null)).toBe(false)
  })
  it('accepts any non-empty file when the size is unknown', () => expect(sameSize(10, undefined)).toBe(true))
  it('requires a match when the size is known', () => {
    expect(sameSize(100, 100)).toBe(true)
    expect(sameSize(90, 100)).toBe(false)
  })
})
