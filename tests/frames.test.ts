import { describe, expect, it } from 'vitest'
import { flatToQuad, lookAtLuma, shrinkLuma } from '../src/imaging/frames'
import { scaleQuad } from '../src/imaging/geometry'
import { buildScenes, iou } from './support/scenes'

function frameOf(gray: Uint8Array, w: number, h: number, pad: number) {
  const sw = w * 2
  const sh = h * 2
  const stride = sw + pad
  const luma = new Uint8Array(stride * sh)
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) luma[y * stride + x] = gray[(y >> 1) * w + (x >> 1)]
  return { luma, stride, sw, sh }
}

describe('frame analysis', () => {
  it('averages blocks and ignores row padding', () => {
    const src = new Uint8Array([10, 20, 99, 30, 40, 99])
    const out = shrinkLuma(src, 3, 2, 2, 2)
    expect(out.width).toBe(1)
    expect(Array.from(out.data)).toEqual([25])
  })

  it('finds the page in a padded full-size luma frame', () => {
    const s = buildScenes().find((x) => x.name === 'wood-rotated')!
    const f = frameOf(s.gray, s.width, s.height, 16)
    const look = lookAtLuma(f.luma, f.stride, f.sw, f.sh)
    expect(look.quad).not.toBeNull()
    expect(look.width).toBe(s.width)
    const quad = scaleQuad(flatToQuad(look.quad!), look.width, look.height)
    expect(iou(quad, s.truth!, s.width, s.height)).toBeGreaterThan(0.9)
  })

  it('reports no page for an empty table', () => {
    const s = buildScenes().find((x) => x.name === 'no-page')!
    const f = frameOf(s.gray, s.width, s.height, 0)
    expect(lookAtLuma(f.luma, f.stride, f.sw, f.sh).quad).toBeNull()
  })
})
