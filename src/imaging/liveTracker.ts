import type { Quad } from './geometry'
import { quadShift } from './live'

export type TrackerResult = {
  aim: Quad | null
  jump: boolean
  clear: boolean
  found: boolean
  steady: boolean
}

const SURE = 0.85
const VERY_SURE = 0.9
const FAR = 0.3
const AGREE = 0.08
const TINY = 0.006
const STEADY = 0.025
const LOST_MS = 800

export function createLiveTracker(width: number) {
  let shown: Quad | null = null
  let pending: Quad | null = null
  let last: Quad | null = null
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
      stable = last && quadShift(last, view) < width * STEADY ? stable + 1 : 0
      last = view
      const tiny = shown !== null && quadShift(shown, view) < width * TINY
      if (tiny) return idle()
      shown = view
      return idle(view, jump)
    },
    isSteady() {
      return stable >= 1
    },
    reset() {
      shown = null
      pending = null
      last = null
      stable = 0
      lastGood = 0
      found = false
    },
  }
}
