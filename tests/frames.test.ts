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

  it('gives the same result on the 2x2 fast path as on the general path', () => {
    const w = 37
    const h = 21
    const stride = w + 5
    const src = new Uint8Array(stride * h).map((_, i) => (i * 2654435761) >>> 24)
    const out = shrinkLuma(src, stride, w, h, 2)
    expect([out.width, out.height]).toEqual([18, 10])
    for (let y = 0; y < out.height; y++) {
      for (let x = 0; x < out.width; x++) {
        const sum = src[2 * y * stride + 2 * x] + src[2 * y * stride + 2 * x + 1] + src[(2 * y + 1) * stride + 2 * x] + src[(2 * y + 1) * stride + 2 * x + 1]
        expect(out.data[y * out.width + x]).toBe(Math.floor(sum / 4))
      }
    }
  })

  it('averages larger blocks too', () => {
    const src = new Uint8Array([1, 2, 3, 99, 4, 5, 6, 99, 7, 8, 9, 99])
    const out = shrinkLuma(src, 4, 3, 3, 3)
    expect(Array.from(out.data)).toEqual([5])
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
