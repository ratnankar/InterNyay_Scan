'worklet'

import { detectDocument, refineOn } from './autoCrop'
import type { Point, Quad } from './geometry'

export type LumaLook = { quad: number[] | null; score: number; width: number; height: number }

const FINE_LONG_EDGE = 320
// The OpenCV search gets a larger frame: it looks for the page on a half-size copy, so at 320 it was working on
// about 160 px, too little to see a low-contrast edge. A VGA frame (640) is searched at 320 and snapped at 640.
const NATIVE_LONG_EDGE = 640
const MIN_SCORE = 0.7

export function shrinkLuma(src: Uint8Array, stride: number, sw: number, sh: number, factor: number): { data: Uint8Array; width: number; height: number } {
  const width = Math.floor(sw / factor)
  const height = Math.floor(sh / factor)
  const data = new Uint8Array(width * height)
  if (factor === 2) {
    // The usual case (a VGA frame down to ~320 px), unrolled because it runs on every look.
    for (let y = 0; y < height; y++) {
      let top = y * 2 * stride
      let bottom = top + stride
      const row = y * width
      for (let x = 0; x < width; x++, top += 2, bottom += 2) data[row + x] = (src[top] + src[top + 1] + src[bottom] + src[bottom + 1]) >> 2
    }
    return { data, width, height }
  }
  const area = factor * factor
  for (let y = 0; y < height; y++) {
    const top = y * factor * stride
    for (let x = 0; x < width; x++) {
      let sum = 0
      const left = top + x * factor
      for (let j = 0; j < factor; j++) {
        const row = left + j * stride
        for (let i = 0; i < factor; i++) sum += src[row + i]
      }
      data[y * width + x] = Math.floor(sum / area)
    }
  }
  return { data, width, height }
}

export function nativeLuma(luma: Uint8Array, stride: number, sw: number, sh: number): { data: Uint8Array; width: number; height: number } {
  const factor = Math.max(1, Math.floor(Math.max(sw, sh) / NATIVE_LONG_EDGE))
  return shrinkLuma(luma, stride, sw, sh, factor)
}

export function fineLuma(luma: Uint8Array, stride: number, sw: number, sh: number): { data: Uint8Array; width: number; height: number } {
  const factor = Math.max(1, Math.floor(Math.max(sw, sh) / FINE_LONG_EDGE))
  return shrinkLuma(luma, stride, sw, sh, factor)
}

// The page is searched on a half-size copy of the small frame (4x fewer pixels, which is what makes each look cheap
// on a phone, where this runs without a JIT), then its corners are snapped to the real edges on the full small frame.
export function lookAtLuma(luma: Uint8Array, stride: number, sw: number, sh: number, thorough = false): LumaLook {
  const fine = fineLuma(luma, stride, sw, sh)
  const none: LumaLook = { quad: null, score: 0, width: fine.width, height: fine.height }
  const coarse = shrinkLuma(fine.data, fine.width, fine.width, fine.height, 2)
  const found = detectDocument(coarse.data, coarse.width, coarse.height, !thorough, undefined, false)
  if (!found || found.score < MIN_SCORE) return none
  const up: Quad = [0, 1, 2, 3].map((i) => ({ x: found.quad[i].x * 2, y: found.quad[i].y * 2 })) as unknown as Quad
  const snapped = refineOn(up, fine.data, fine.width, fine.height)
  const flat: number[] = []
  snapped.forEach((p: Point) => {
    flat.push(p.x / fine.width, p.y / fine.height)
  })
  return { quad: flat, score: found.score, width: fine.width, height: fine.height }
}

export function flatToQuad(flat: number[]): Quad {
  return [
    { x: flat[0], y: flat[1] },
    { x: flat[2], y: flat[3] },
    { x: flat[4], y: flat[5] },
    { x: flat[6], y: flat[7] },
  ]
}
