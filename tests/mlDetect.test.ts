import { describe, expect, it } from 'vitest'
import { buildInput, convexHull, createMlDetector, hullToQuad, maskToPage, readMask } from '../src/imaging/mlDetect'
import { flatToQuad } from '../src/imaging/frames'
import type { Quad } from '../src/imaging/geometry'
import { buildScenes, iou, pageQuad } from './support/scenes'
import type { Tensor, TfliteModel } from 'react-native-fast-tflite'

function inside(q: Quad, x: number, y: number): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
    const s = c > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

// A "model answer": 1 inside the quad, 0 outside, with a little noise at the border.
function rasterize(q: Quad, w: number, h: number, noise = 0): Float32Array {
  const m = new Float32Array(w * h)
  let seed = 7
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = inside(q, x + 0.5, y + 0.5) ? 0.95 - noise * rnd() : 0.05 + noise * rnd()
  return m
}

const scale = (q: Quad, k: number): Quad => q.map((p) => ({ x: p.x * k, y: p.y * k })) as unknown as Quad
const shift = (a: Quad, b: Quad) => a.reduce((t, p, i) => t + Math.hypot(p.x - b[i].x, p.y - b[i].y), 0) / 4

describe('turning a mask into four corners', () => {
  const cases: [string, Quad][] = [
    ['upright page', pageQuad(256, 256, 128, 128, 150, 200, 0, 0)],
    ['rotated page', pageQuad(256, 256, 120, 130, 140, 190, 0.5, 0)],
    ['page seen at a slant', pageQuad(256, 256, 128, 128, 160, 200, 0.1, 0.35)],
    ['page turned nearly 45 degrees', pageQuad(256, 256, 128, 128, 120, 170, 0.78, 0)],
  ]
  it.each(cases)('finds the corners of a %s', (_name, truth) => {
    const page = maskToPage(rasterize(truth, 256, 256, 0.2), 256, 256)
    expect(page).not.toBeNull()
    expect(shift(page!.quad, truth)).toBeLessThan(3)
  })

  it('ignores a small stray blob and takes the biggest one', () => {
    const truth = pageQuad(256, 256, 100, 128, 130, 190, 0, 0)
    const m = rasterize(truth, 256, 256)
    for (let y = 20; y < 50; y++) for (let x = 210; x < 240; x++) m[y * 256 + x] = 0.9
    const page = maskToPage(m, 256, 256)
    expect(shift(page!.quad, truth)).toBeLessThan(3)
  })

  it('gives nothing for an empty mask, a tiny blob or a full frame', () => {
    expect(maskToPage(new Float32Array(64 * 64), 64, 64)).toBeNull()
    expect(maskToPage(rasterize(pageQuad(64, 64, 32, 32, 10, 10, 0, 0), 64, 64), 64, 64)).toBeNull()
    expect(maskToPage(new Float32Array(64 * 64).fill(1), 64, 64)).toBeNull()
  })

  it('reduces a hull with many points to the four real corners', () => {
    const truth = pageQuad(100, 100, 50, 50, 60, 80, 0.2, 0)
    const dense: { x: number; y: number }[] = []
    for (let i = 0; i < 4; i++) {
      const a = truth[i]
      const b = truth[(i + 1) % 4]
      for (let k = 0; k < 10; k++) dense.push({ x: a.x + ((b.x - a.x) * k) / 10 + Math.sin(k) * 0.3, y: a.y + ((b.y - a.y) * k) / 10 })
    }
    const four = hullToQuad(convexHull(dense))
    expect(four).toHaveLength(4)
  })
})

describe('model input and output', () => {
  const tensor = (shape: number[], dataType: Tensor['dataType']): Tensor => ({ name: 't', shape, dataType })

  it('resizes the grey picture into NHWC uint8 with the grey repeated in every channel', () => {
    const gray = new Uint8Array(8 * 4).fill(200)
    const out = new Uint8Array(buildInput(gray, 8, 4, tensor([1, 2, 2, 3], 'uint8')))
    expect(out.length).toBe(12)
    expect(Array.from(out)).toEqual(new Array(12).fill(200))
  })

  it('writes NCHW float32 input scaled to 0..1', () => {
    const gray = new Uint8Array(4 * 4).fill(255)
    const out = new Float32Array(buildInput(gray, 4, 4, tensor([1, 3, 2, 2], 'float32')))
    expect(out.length).toBe(12)
    expect(out.every((v) => Math.abs(v - 1) < 1e-6)).toBe(true)
  })

  it('reads one-channel, two-class, channel-first and raw-score outputs', () => {
    const one = readMask(new Float32Array([0, 0.5, 1, 0.25]).buffer as ArrayBuffer, tensor([1, 2, 2, 1], 'float32'))
    expect(Array.from(one.prob)).toEqual([0, 0.5, 1, 0.25])
    // Two classes, channel last: the second value of every pair is "page".
    const pairs = new Float32Array(8 * 8 * 2)
    for (let i = 0; i < 64; i++) ((pairs[i * 2] = 0.9), (pairs[i * 2 + 1] = i === 5 ? 0.8 : 0.1))
    const last = readMask(pairs.buffer as ArrayBuffer, tensor([1, 8, 8, 2], 'float32'))
    expect([last.width, last.height, last.prob[5], last.prob[6]]).toEqual([8, 8, expect.closeTo(0.8, 5), expect.closeTo(0.1, 5)])
    // Two classes, channel first: the second plane is "page".
    const planes = new Float32Array(2 * 64)
    planes.fill(0.9, 0, 64)
    planes.fill(0.1, 64)
    planes[64 + 7] = 0.7
    const first = readMask(planes.buffer as ArrayBuffer, tensor([1, 2, 8, 8], 'float32'))
    expect([first.width, first.height, first.prob[7], first.prob[8]]).toEqual([8, 8, expect.closeTo(0.7, 5), expect.closeTo(0.1, 5)])
    const logits = readMask(new Float32Array([-6, 6, 6, -6]).buffer as ArrayBuffer, tensor([1, 2, 2], 'float32'))
    expect(logits.prob[0]).toBeLessThan(0.01)
    expect(logits.prob[1]).toBeGreaterThan(0.99)
    const bytes = readMask(new Uint8Array([0, 255, 255, 0]).buffer as ArrayBuffer, tensor([1, 2, 2], 'uint8'))
    expect(Array.from(bytes.prob)).toEqual([0, 1, 1, 0])
  })
})

describe('the detector with a stand-in model', () => {
  const scenes = buildScenes()
  const fake = (truthOf: (w: number, h: number) => Quad | null): TfliteModel => {
    const size = 128
    return {
      inputs: [{ name: 'in', shape: [1, size, size, 3], dataType: 'uint8' }],
      outputs: [{ name: 'out', shape: [1, size, size, 1], dataType: 'float32' }],
      delegates: [],
      runSync: () => [],
      run: async () => {
        const q = truthOf(size, size)
        return [(q ? rasterize(q, size, size, 0.15) : new Float32Array(size * size).fill(0.02)).buffer as ArrayBuffer]
      },
    } as unknown as TfliteModel
  }

  it.each(['clean-dark', 'wood-rotated', 'wood-perspective', 'landscape-page'])('finds the page in %s', async (name) => {
    const s = scenes.find((x) => x.name === name)!
    const detector = createMlDetector(
      fake((w, h) => (s.truth ? (s.truth.map((p) => ({ x: (p.x / s.width) * w, y: (p.y / s.height) * h })) as unknown as Quad) : null)),
    )
    const look = await detector.look(s.gray, s.width, s.height)
    expect(look.quad).not.toBeNull()
    expect(look.score).toBeGreaterThan(0.76)
    const found = scale(flatToQuad(look.quad!), 1).map((p) => ({ x: p.x * s.width, y: p.y * s.height })) as unknown as Quad
    expect(iou(found, s.truth!, s.width, s.height)).toBeGreaterThan(0.9)
  })

  it('reports no page when the model sees none', async () => {
    const s = scenes.find((x) => x.name === 'no-page')!
    const look = await createMlDetector(fake(() => null)).look(s.gray, s.width, s.height)
    expect(look.quad).toBeNull()
  })
})
