import { describe, expect, it } from 'vitest'
import type { Quad } from '../src/imaging/geometry'
import { createLiveTracker } from '../src/imaging/liveTracker'

const W = 400
const box = (x: number, y: number, w = 200, h = 280): Quad => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

describe('live tracker', () => {
  it('shows a confident first look at once', () => {
    const t = createLiveTracker(W)
    const out = t.look(box(50, 50), 0.95, 0)
    expect(out.aim).not.toBeNull()
    expect(out.found).toBe(true)
  })

  it('waits for a second look when the first is unsure', () => {
    const t = createLiveTracker(W)
    expect(t.look(box(50, 50), 0.75, 0).aim).toBeNull()
    expect(t.look(box(52, 51), 0.75, 300).aim).not.toBeNull()
  })

  it('ignores a single odd far result and follows a confirmed one', () => {
    const t = createLiveTracker(W)
    t.look(box(50, 50), 0.95, 0)
    expect(t.look(box(250, 300), 0.75, 300).aim).toBeNull()
    const out = t.look(box(252, 301), 0.75, 600)
    expect(out.aim).not.toBeNull()
    expect(out.jump).toBe(true)
  })

  it('takes a far result with very high confidence straight away', () => {
    const t = createLiveTracker(W)
    t.look(box(50, 50), 0.95, 0)
    expect(t.look(box(250, 300), 0.95, 300).jump).toBe(true)
  })

  it('holds still on tiny changes', () => {
    const t = createLiveTracker(W)
    t.look(box(50, 50), 0.95, 0)
    expect(t.look(box(50.5, 50.5), 0.95, 300).aim).toBeNull()
  })

  it('becomes steady after two agreeing looks and loses it on movement', () => {
    const t = createLiveTracker(W)
    expect(t.look(box(50, 50), 0.95, 0).steady).toBe(false)
    expect(t.look(box(52, 50), 0.95, 300).steady).toBe(true)
    expect(t.look(box(120, 90), 0.95, 600).steady).toBe(false)
  })

  it('keeps the outline through a short gap and clears it after a long one', () => {
    const t = createLiveTracker(W)
    t.look(box(50, 50), 0.95, 0)
    expect(t.look(null, 0, 400).clear).toBe(false)
    const out = t.look(null, 0, 900)
    expect(out.clear).toBe(true)
    expect(out.found).toBe(false)
  })

  it('averages the last looks while the page holds still, and follows the newest when it moves', () => {
    const t = createLiveTracker(W)
    t.look(box(100, 100, 300, 400), 0.95, 0)
    const second = t.look(box(104, 100, 304, 400), 0.95, 100)
    expect(second.aim?.[0].x).toBeCloseTo(102, 5)
    const third = t.look(box(100, 100, 300, 400), 0.95, 200)
    expect(third.aim).toBeNull()
    const moved = t.look(box(160, 100, 360, 400), 0.95, 300)
    expect(moved.aim?.[0].x).toBeCloseTo(160, 5)
  })
})
