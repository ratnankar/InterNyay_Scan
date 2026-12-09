import type { Quad } from './geometry'
import { quadShift } from './live'

export type TrackerResult = {
  aim: Quad | null
  jump: boolean
  clear: boolean
  found: boolean
  steady: boolean
}

const SURE = 0.76
const VERY_SURE = 0.9
const FAR = 0.3
const AGREE = 0.08
const TINY = 0.006
const STEADY = 0.025
const LOST_MS = 700
const AVERAGED = 3

// Corner-by-corner mean of looks that all point at the same page.
function averageQuads(list: Quad[]): Quad {
  const mean = (i: number) => ({ x: list.reduce((t, q) => t + q[i].x, 0) / list.length, y: list.reduce((t, q) => t + q[i].y, 0) / list.length })
  return [mean(0), mean(1), mean(2), mean(3)]
}

export function createLiveTracker(width: number) {
  let shown: Quad | null = null
  let pending: Quad | null = null
  let last: Quad | null = null
  let recent: Quad[] = []
  let stable = 0
  let lastGood = 0
  let found = false

  const idle = (aim: Quad | null = null, jump = false): TrackerResult => ({ aim, jump, clear: false, found, steady: stable >= 1 })

  return {
    look(view: Quad | null, score: number, now: number): TrackerResult {
      if (!view) {
        if (found && now - lastGood > LOST_MS) {
          shown = null
          pending = null
          last = null
          recent = []
          stable = 0
          found = false
          return { aim: null, jump: false, clear: true, found: false, steady: false }
        }
        return idle()
      }
      const confirmed = pending !== null && quadShift(pending, view) < width * AGREE
      if (shown === null) {
        if (score < SURE && !confirmed) {
          pending = view
          return idle()
        }
      } else if (quadShift(shown, view) > width * FAR && score < VERY_SURE && !confirmed) {
        pending = view
        return idle()
      }
      const jump = shown !== null && quadShift(shown, view) > width * FAR
      pending = null
      lastGood = now
      found = true
      const same = last !== null && quadShift(last, view) < width * STEADY
      stable = same ? stable + 1 : 0
      last = view
      // While the page holds still, the last few looks are averaged, so the box does not tremble from look to look;
      // as soon as the page moves, the newest look alone is followed.
      recent = same ? [...recent, view].slice(-AVERAGED) : [view]
      const smooth = averageQuads(recent)
      const tiny = shown !== null && quadShift(shown, smooth) < width * TINY
      if (tiny) return idle()
      shown = smooth
      return idle(smooth, jump)
    },
    isSteady() {
      return stable >= 1
    },
    reset() {
      shown = null
      pending = null
      last = null
      recent = []
      stable = 0
      lastGood = 0
      found = false
    },
  }
}
