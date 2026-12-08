import { describe, expect, it } from 'vitest'
import { detectDocument, quadSupport, rgbaToGray } from '../src/imaging/autoCrop'
import { refineOn } from '../src/imaging/autoCrop'
import { scaleQuad } from '../src/imaging/geometry'
import { buildScenes, iou, type Scene } from './support/scenes'

const scenes = buildScenes()
const pages = scenes.filter((s) => s.truth && s.name !== 'low-contrast-shadow')
const empty = scenes.filter((s) => !s.truth)

function half(s: Scene) {
  const w = s.width >> 1
  const h = s.height >> 1
  const rgba = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) sum += s.rgba[((y * 2 + dy) * s.width + x * 2 + dx) * 4 + c]
        rgba[(y * w + x) * 4 + c] = sum / 4
      }
      rgba[(y * w + x) * 4 + 3] = 255
    }
  }
  return { rgba, gray: rgbaToGray(rgba, w, h), w, h }
}

describe('live detection', () => {
  it.each(pages.map((s) => [s.name, s] as const))('finds the page in %s', (_name, s) => {
    const found = detectDocument(s.gray, s.width, s.height, true, s.rgba)
    expect(found).not.toBeNull()
    expect(iou(found!.quad, s.truth!, s.width, s.height)).toBeGreaterThan(0.93)
    expect(found!.score).toBeGreaterThan(0.7)
  })

  it.each(empty.map((s) => [s.name, s] as const))('does not trust a quad in %s', (_name, s) => {
    const found = detectDocument(s.gray, s.width, s.height, true, s.rgba)
    expect(found === null || found.score < 0.7).toBe(true)
  })

  it.each(pages.map((s) => [s.name, s] as const))('finds the page in %s from a half-size copy', (_name, s) => {
    const c = half(s)
    const found = detectDocument(c.gray, c.w, c.h, true, c.rgba, false)
    expect(found).not.toBeNull()
    const fine = refineOn(scaleQuad(found!.quad, 2, 2), s.gray, s.width, s.height)
    expect(iou(fine, s.truth!, s.width, s.height)).toBeGreaterThan(0.88)
  })

  it('keeps a finger on the page edge out of the outline', () => {
    const s = scenes.find((x) => x.name === 'dark-with-finger')!
    const found = detectDocument(s.gray, s.width, s.height, true, s.rgba)!
    expect(Math.min(...quadSupport(s.gray, s.width, s.height, found.quad))).toBeGreaterThan(0.6)
    expect(iou(found.quad, s.truth!, s.width, s.height)).toBeGreaterThan(0.97)
  })
})
