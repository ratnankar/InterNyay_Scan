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

// ---- Colour for the page model ----

type ChromaPlane = { data: Uint8Array; stride: number; step: number; offset: number }
export type Chroma = { u: ChromaPlane; v: ChromaPlane }
type PlaneLike = { width: number; height: number; bytesPerRow: number; getPixelBuffer(): ArrayBuffer }

// The colour planes of a camera frame, or null for a grey-only frame. Two layouts exist: separate blue and red planes
// (Android, one byte per sample or one in every two) and one interleaved plane (iPhone: blue, red, blue, red...).
export function readChroma(planes: PlaneLike[]): Chroma | null {
  if (planes.length < 2) return null
  const p1 = planes[1]
  const b1 = new Uint8Array(p1.getPixelBuffer())
  if (planes.length >= 3) {
    const p2 = planes[2]
    const b2 = new Uint8Array(p2.getPixelBuffer())
    return {
      u: { data: b1, stride: p1.bytesPerRow, step: p1.bytesPerRow >= p1.width * 1.75 ? 2 : 1, offset: 0 },
      v: { data: b2, stride: p2.bytesPerRow, step: p2.bytesPerRow >= p2.width * 1.75 ? 2 : 1, offset: 0 },
    }
  }
  return { u: { data: b1, stride: p1.bytesPerRow, step: 2, offset: 0 }, v: { data: b1, stride: p1.bytesPerRow, step: 2, offset: 1 } }
}

// The shrunk grey frame in colour: interleaved red, green, blue at the same size. `factor` is how many frame pixels
// one shrunk pixel covers; the colour planes have half the frame's resolution.
export function colorFor(small: { data: Uint8Array; width: number; height: number }, factor: number, chroma: Chroma): Uint8Array {
  const { width, height, data } = small
  const out = new Uint8Array(width * height * 3)
  const half = factor >> 1
  const read = (pl: ChromaPlane, cx: number, cy: number) => {
    const v = pl.data[cy * pl.stride + cx * pl.step + pl.offset]
    return v === undefined ? 128 : v
  }
  for (let y = 0; y < height; y++) {
    const cy = (y * factor + half) >> 1
    for (let x = 0; x < width; x++) {
      const cx = (x * factor + half) >> 1
      const luma = data[y * width + x]
      const cb = read(chroma.u, cx, cy) - 128
      const cr = read(chroma.v, cx, cy) - 128
      const k = (y * width + x) * 3
      const r = luma + 1.402 * cr
      const g = luma - 0.344 * cb - 0.714 * cr
      const b = luma + 1.772 * cb
      out[k] = r < 0 ? 0 : r > 255 ? 255 : r
      out[k + 1] = g < 0 ? 0 : g > 255 ? 255 : g
      out[k + 2] = b < 0 ? 0 : b > 255 ? 255 : b
    }
  }
  return out
}

// How many frame pixels one pixel of the frame fineLuma gives covers.
export function fineFactor(sw: number, sh: number): number {
  return Math.max(1, Math.floor(Math.max(sw, sh) / FINE_LONG_EDGE))
}

export function fineLuma(luma: Uint8Array, stride: number, sw: number, sh: number): { data: Uint8Array; width: number; height: number } {
  return shrinkLuma(luma, stride, sw, sh, fineFactor(sw, sh))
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
