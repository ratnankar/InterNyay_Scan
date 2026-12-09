import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MIN_PAGE_SCORE, detectNative, liveScore, lookNative, nativeAvailable, provideOpenCv } from '../src/imaging/nativeDetect'
import { buildScenes, iou } from './support/scenes'
import { createOpenCvShim, type Shim } from './support/opencvShim'

const scenes = buildScenes()
const scene = (name: string) => scenes.find((s) => s.name === name)!

describe('native detection without OpenCV in the build', () => {
  it('reports nothing, so callers fall back to the JavaScript detector', () => {
    provideOpenCv(null)
    const s = scene('clean-dark')
    expect(nativeAvailable()).toBe(false)
    expect(detectNative(s.gray, s.width, s.height)).toBeNull()
    expect(lookNative(s.gray, s.width, s.height)).toEqual({ quad: null, score: 0, width: s.width, height: s.height })
  })
})

describe('native detection (OpenCV WASM standing in for the native module)', () => {
  let shim: Shim

  beforeAll(async () => {
    shim = await createOpenCvShim()
    provideOpenCv(shim.module)
  }, 60000)
  afterAll(() => provideOpenCv(null))

  it.each(['clean-dark', 'wood-straight', 'wood-rotated', 'wood-perspective', 'white-on-grey', 'big-page-close', 'landscape-page'])('finds the page in %s', (name) => {
    const s = scene(name)
    const found = detectNative(s.gray, s.width, s.height)
    expect(found).not.toBeNull()
    expect(found!.score).toBeGreaterThanOrEqual(MIN_PAGE_SCORE)
    expect(iou(found!.quad, s.truth!, s.width, s.height)).toBeGreaterThan(0.9)
  })

  it.each(['no-page', 'no-page-clutter'])('shows no page for %s', (name) => {
    const s = scene(name)
    expect(detectNative(s.gray, s.width, s.height)).toBeNull()
  })

  it('releases every native object it creates, also when nothing is found', () => {
    for (const name of ['clean-dark', 'no-page', 'wood-clutter']) {
      const s = scene(name)
      shim.stats.made = 0
      shim.stats.released = 0
      detectNative(s.gray, s.width, s.height)
      expect(shim.stats.made).toBeGreaterThan(0)
      expect(shim.stats.released).toBe(shim.stats.made)
    }
  })

  it('stops after a sure page instead of trying every cut', () => {
    const calls = (name: string) => {
      const s = scene(name)
      shim.stats.calls = 0
      detectNative(s.gray, s.width, s.height)
      return shim.stats.calls
    }
    expect(calls('clean-dark')).toBeLessThan(calls('no-page'))
  })

  it('gives live looks as 0..1 corners on the tracker scale', () => {
    const s = scene('wood-rotated')
    const look = lookNative(s.gray, s.width, s.height)
    expect(look.quad).toHaveLength(8)
    expect(look.quad!.every((v) => v > -0.05 && v < 1.05)).toBe(true)
    expect(look.score).toBeGreaterThanOrEqual(0.85)
    expect(look.score).toBeLessThanOrEqual(1)
  })
})

describe('liveScore', () => {
  it('rises with the native score and stays within 0..1', () => {
    let last = 0
    for (let s = MIN_PAGE_SCORE; s <= 1.2; s += 0.05) {
      const v = liveScore(s)
      expect(v).toBeGreaterThanOrEqual(last)
      expect(v).toBeLessThanOrEqual(1)
      last = v
    }
  })

  it('treats a native 0.7 as sure', () => {
    expect(liveScore(0.7)).toBeGreaterThanOrEqual(0.85)
  })
})
