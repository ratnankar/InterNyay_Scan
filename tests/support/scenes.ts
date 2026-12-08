import type { Point, Quad } from '../../src/imaging/geometry'

export type Scene = {
  name: string
  rgba: Uint8ClampedArray
  gray: Uint8Array
  width: number
  height: number
  truth: Quad | null
}

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function inside(q: Quad, x: number, y: number): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

export function pageQuad(w: number, h: number, cx: number, cy: number, pw: number, ph: number, angle: number, tilt: number): Quad {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const pts: Point[] = [
    { x: -pw / 2, y: -ph / 2 },
    { x: pw / 2, y: -ph / 2 },
    { x: pw / 2, y: ph / 2 },
    { x: -pw / 2, y: ph / 2 },
  ]
  const out = pts.map((p) => {
    const k = 1 + tilt * (p.y / ph)
    const x = p.x * k
    return { x: cx + x * c - p.y * s, y: cy + x * s + p.y * c }
  })
  return out as Quad
}

type Opts = {
  name: string
  seed: number
  w?: number
  h?: number
  quad: (w: number, h: number) => Quad | null
  table: (x: number, y: number, r: () => number) => [number, number, number]
  paper: [number, number, number]
  shadow?: number
  text?: boolean
  noise?: number
  blur?: number
  finger?: boolean
  clutter?: boolean
}

export function makeScene(o: Opts): Scene {
  const w = o.w ?? 240
  const h = o.h ?? 320
  const r = rng(o.seed)
  const truth = o.quad(w, h)
  const rgba = new Float32Array(w * h * 4)
  const noise = o.noise ?? 6
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c: [number, number, number] = o.table(x, y, r)
      if (truth && inside(truth, x + 0.5, y + 0.5)) {
        let v = 1
        if (o.shadow) v -= o.shadow * ((x / w) * 0.6 + (y / h) * 0.4)
        c = [o.paper[0] * v, o.paper[1] * v, o.paper[2] * v]
        if (o.text && truth) {
          const row = Math.floor((y * 1.0) / 6)
          const col = Math.floor(x / 4)
          const on = (row * 13 + col * 7) % 5 < 2 && row % 2 === 0
          if (on && r() > 0.25) c = [c[0] * 0.25, c[1] * 0.25, c[2] * 0.3]
        }
      }
      const i = (y * w + x) * 4
      rgba[i] = c[0]
      rgba[i + 1] = c[1]
      rgba[i + 2] = c[2]
      rgba[i + 3] = 255
    }
  }
  if (o.finger && truth) {
    const a = truth[0]
    const b = truth[1]
    const fx = a.x + (b.x - a.x) * 0.45
    const fy = a.y + (b.y - a.y) * 0.45
    for (let y = -14; y < 22; y++) {
      for (let x = -9; x < 9; x++) {
        const px = Math.round(fx + x)
        const py = Math.round(fy + y - 8)
        if (px < 0 || py < 0 || px >= w || py >= h) continue
        const i = (py * w + px) * 4
        rgba[i] = 205
        rgba[i + 1] = 150
        rgba[i + 2] = 125
      }
    }
  }
  if (o.clutter) {
    for (let k = 0; k < 6; k++) {
      const bx = Math.floor(r() * w)
      const by = Math.floor(r() * h)
      const bw = 10 + Math.floor(r() * 30)
      const bh = 10 + Math.floor(r() * 30)
      const shade = 30 + r() * 200
      for (let y = by; y < Math.min(h, by + bh); y++) {
        for (let x = bx; x < Math.min(w, bx + bw); x++) {
          if (truth && inside(truth, x, y)) continue
          const i = (y * w + x) * 4
          rgba[i] = shade
          rgba[i + 1] = shade * 0.95
          rgba[i + 2] = shade * 0.9
        }
      }
    }
  }
  const blurred = new Float32Array(rgba)
  const passes = o.blur ?? 1
  for (let p = 0; p < passes; p++) {
    const src = new Float32Array(blurred)
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        for (let ch = 0; ch < 3; ch++) {
          let s = 0
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += src[((y + dy) * w + x + dx) * 4 + ch] * (dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1)
          blurred[(y * w + x) * 4 + ch] = s / 16
        }
      }
    }
  }
  const out = new Uint8ClampedArray(w * h * 4)
  const gray = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const n = (r() - 0.5) * noise * 2
    out[i * 4] = blurred[i * 4] + n
    out[i * 4 + 1] = blurred[i * 4 + 1] + n
    out[i * 4 + 2] = blurred[i * 4 + 2] + n
    out[i * 4 + 3] = 255
    gray[i] = Math.round(0.299 * out[i * 4] + 0.587 * out[i * 4 + 1] + 0.114 * out[i * 4 + 2])
  }
  return { name: o.name, rgba: out, gray, width: w, height: h, truth }
}

const wood = (x: number, y: number, r: () => number): [number, number, number] => {
  const g = 0.5 + 0.5 * Math.sin(y * 0.45 + Math.sin(x * 0.08) * 3)
  return [120 + g * 40 + r() * 8, 80 + g * 28 + r() * 6, 45 + g * 18 + r() * 5]
}
const dark = (_x: number, _y: number, r: () => number): [number, number, number] => [38 + r() * 6, 40 + r() * 6, 44 + r() * 6]
const grey = (x: number, y: number): [number, number, number] => [150 + x * 0.05, 148 + y * 0.03, 146]
const whiteDesk = (x: number, y: number): [number, number, number] => [226 - y * 0.03, 224 - y * 0.03, 220]
const gradient = (x: number, y: number): [number, number, number] => {
  const v = 40 + (x / 240) * 190
  return [v, v, v + 4]
}
const carpet = (_x: number, _y: number, r: () => number): [number, number, number] => {
  const v = 95 + r() * 55
  return [v * 0.8, v * 0.9, v]
}

type Spec = {
  name: string
  page: [number, number, number, number, number, number] | null
  table: Opts['table']
  paper: [number, number, number]
  shadow?: number
  text?: boolean
  noise?: number
  blur?: number
  finger?: boolean
  clutter?: boolean
}

const white: [number, number, number] = [236, 234, 228]
const cream: [number, number, number] = [222, 214, 190]

export const SPECS: Spec[] = [
  { name: 'clean-dark', page: [120, 160, 150, 215, 0, 0], table: dark, paper: white },
  { name: 'wood-straight', page: [118, 165, 160, 220, 0.03, 0], table: wood, paper: white, text: true, shadow: 0.12 },
  { name: 'wood-rotated', page: [125, 150, 150, 205, 0.28, 0.1], table: wood, paper: white, text: true, shadow: 0.15 },
  { name: 'wood-perspective', page: [120, 165, 165, 220, -0.08, 0.22], table: wood, paper: cream, text: true, shadow: 0.1 },
  { name: 'white-on-white-desk', page: [120, 160, 150, 215, 0.05, 0.06], table: whiteDesk, paper: [250, 249, 245], text: true, noise: 3 },
  { name: 'white-on-grey', page: [122, 158, 160, 210, -0.12, 0.08], table: grey, paper: white, text: true, shadow: 0.2 },
  { name: 'gradient-bg', page: [120, 160, 150, 210, 0.06, 0.05], table: gradient, paper: [235, 235, 232], text: true },
  { name: 'carpet-noise', page: [120, 160, 150, 215, 0.1, 0.08], table: carpet, paper: white, text: true, noise: 10 },
  { name: 'dark-with-finger', page: [120, 165, 150, 210, 0.02, 0.04], table: dark, paper: white, text: true, finger: true },
  { name: 'wood-clutter', page: [120, 165, 140, 200, 0.05, 0.08], table: wood, paper: white, text: true, clutter: true },
  { name: 'small-page-far', page: [118, 150, 105, 150, 0.15, 0.05], table: dark, paper: white, text: true },
  { name: 'big-page-close', page: [120, 160, 215, 292, 0.03, 0.04], table: wood, paper: white, text: true },
  { name: 'landscape-page', page: [120, 160, 215, 150, 0.04, 0.05], table: dark, paper: white, text: true },
  { name: 'blurry-motion', page: [120, 160, 150, 215, 0.08, 0.06], table: wood, paper: white, text: true, blur: 4 },
  { name: 'low-contrast-shadow', page: [120, 160, 150, 215, 0.04, 0.05], table: grey, paper: [190, 190, 185], text: true, shadow: 0.25 },
  { name: 'no-page', page: null, table: wood, paper: white },
  { name: 'no-page-clutter', page: null, table: carpet, paper: white, clutter: true },
]

export function buildScenes(shift?: { dx: number; dy: number; da: number; ds?: number }): Scene[] {
  return SPECS.map((spec, i) => {
    const { page, ...rest } = spec
    return makeScene({
      ...rest,
      seed: 11 + i + (shift ? 100 : 0),
      quad: (w, h) => {
        if (!page) return null
        const [cx, cy, pw, ph, a, t] = page
        const k = shift?.ds ?? 1
        return pageQuad(w, h, cx + (shift?.dx ?? 0), cy + (shift?.dy ?? 0), pw * k, ph * k, a + (shift?.da ?? 0), t)
      },
    })
  })
}

export function iou(a: Quad, b: Quad, w: number, h: number): number {
  let both = 0
  let either = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ia = inside(a, x + 0.5, y + 0.5)
      const ib = inside(b, x + 0.5, y + 0.5)
      if (ia && ib) both++
      if (ia || ib) either++
    }
  }
  return either === 0 ? 0 : both / either
}
