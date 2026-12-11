import { orderQuad, refineOn } from './autoCrop'
import { DOC_MODEL_DELEGATES, DOC_MODEL_INPUT_RANGE, DOC_MODEL_SOURCE, DOC_MODEL_THRESHOLD } from './docModel'
import type { LumaLook } from './frames'
import type { Point, Quad } from './geometry'
import type { Tensor, TfliteModel } from 'react-native-fast-tflite'

// Page search with a document-segmentation model (TFLite). The model gives, for every pixel of a small picture, how
// likely it is to belong to the page. The biggest blob of "page" pixels is reduced to four corners, which are then
// snapped to the real edges at the camera's own resolution. Nothing here depends on one particular model: sizes,
// layouts and types are read from the model's tensors.

// A blob must cover this share of the picture, and not be the whole picture, to be a page.
const MIN_SHARE = 0.09
const MAX_SHARE = 0.985
// The snapped corners may move this far (as a share of the frame width) from the model's corners; further is a mistake.
const SNAP_LIMIT = 0.04

// ---- Mask to corners ------------------------------------------------------------------------------------

export type MaskPage = { quad: Quad; share: number; sure: number }

// Rows of the biggest 4-connected blob: the left-most and right-most pixel of every row.
function biggestBlob(on: Uint8Array, w: number, h: number): { left: Int32Array; right: Int32Array; area: number } | null {
  const label = new Int32Array(w * h)
  const stack = new Int32Array(w * h)
  let best = 0
  let bestArea = 0
  let next = 0
  for (let start = 0; start < on.length; start++) {
    if (!on[start] || label[start]) continue
    next++
    let top = 0
    let area = 0
    stack[top++] = start
    label[start] = next
    while (top > 0) {
      const i = stack[--top]
      area++
      const x = i % w
      const y = (i - x) / w
      if (x > 0 && on[i - 1] && !label[i - 1]) ((label[i - 1] = next), (stack[top++] = i - 1))
      if (x < w - 1 && on[i + 1] && !label[i + 1]) ((label[i + 1] = next), (stack[top++] = i + 1))
      if (y > 0 && on[i - w] && !label[i - w]) ((label[i - w] = next), (stack[top++] = i - w))
      if (y < h - 1 && on[i + w] && !label[i + w]) ((label[i + w] = next), (stack[top++] = i + w))
    }
    if (area > bestArea) {
      bestArea = area
      best = next
    }
  }
  if (best === 0) return null
  const left = new Int32Array(h).fill(-1)
  const right = new Int32Array(h).fill(-1)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (label[y * w + x] !== best) continue
      if (left[y] < 0) left[y] = x
      right[y] = x
    }
  }
  return { left, right, area: bestArea }
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

// Convex hull (monotone chain), counter-clockwise in a y-up system, so clockwise on screen.
export function convexHull(points: Point[]): Point[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (pts.length < 3) return pts
  const lower: Point[] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Point[] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

function lineMeet(a: Point, b: Point, c: Point, d: Point): Point | null {
  const r = { x: b.x - a.x, y: b.y - a.y }
  const s = { x: d.x - c.x, y: d.y - c.y }
  const denom = r.x * s.y - r.y * s.x
  if (Math.abs(denom) < 1e-9) return null
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / denom
  return { x: a.x + t * r.x, y: a.y + t * r.y }
}

// Reduces a convex polygon to four corners. The shortest side is replaced by the point where its two neighbouring
// sides meet when extended, which keeps the shape's area (cutting a corner off would shrink it). When the neighbours
// do not meet beyond that side, the corner that loses the least area is dropped instead.
export function hullToQuad(hull: Point[]): Point[] | null {
  let pts = hull.slice()
  if (pts.length < 4) return null
  while (pts.length > 4) {
    const n = pts.length
    let at = 0
    let shortest = Infinity
    for (let i = 0; i < n; i++) {
      const len = Math.hypot(pts[(i + 1) % n].x - pts[i].x, pts[(i + 1) % n].y - pts[i].y)
      if (len < shortest) {
        shortest = len
        at = i
      }
    }
    const before = pts[(at + n - 1) % n]
    const a = pts[at]
    const b = pts[(at + 1) % n]
    const after = pts[(at + 2) % n]
    const meet = lineMeet(before, a, b, after)
    const centre = { x: pts.reduce((t, p) => t + p.x, 0) / n, y: pts.reduce((t, p) => t + p.y, 0) / n }
    const outside = meet !== null && cross(a, b, meet) * cross(a, b, centre) < 0
    if (meet && outside) {
      const rest: Point[] = []
      for (let k = 2; k < n; k++) rest.push(pts[(at + k) % n])
      rest.push(meet)
      pts = rest
    } else {
      const lossA = Math.abs(cross(before, a, b)) / 2
      const lossB = Math.abs(cross(a, b, after)) / 2
      const drop = lossA <= lossB ? at : (at + 1) % n
      pts = pts.filter((_, i) => i !== drop)
    }
  }
  return pts
}

// prob: one value (0..1) per pixel of a w x h mask. Returns the page as four corners in mask pixels, or null.
export function maskToPage(prob: ArrayLike<number>, w: number, h: number, threshold = DOC_MODEL_THRESHOLD): MaskPage | null {
  const on = new Uint8Array(w * h)
  for (let i = 0; i < on.length; i++) on[i] = prob[i] >= threshold ? 1 : 0
  const blob = biggestBlob(on, w, h)
  if (!blob) return null
  const share = blob.area / (w * h)
  if (share < MIN_SHARE || share > MAX_SHARE) return null

  const edge: Point[] = []
  for (let y = 0; y < h; y++) {
    if (blob.left[y] < 0) continue
    edge.push({ x: blob.left[y], y }, { x: blob.right[y] + 1, y: y + 1 })
    edge.push({ x: blob.right[y] + 1, y }, { x: blob.left[y], y: y + 1 })
  }
  const four = hullToQuad(convexHull(edge))
  if (!four) return null
  const quad = orderQuad(four)

  // How sure the model is inside the blob: the mean value over its pixels (a ragged, unsure mask scores lower).
  let sum = 0
  let count = 0
  for (let y = 0; y < h; y++) {
    if (blob.left[y] < 0) continue
    for (let x = blob.left[y]; x <= blob.right[y]; x++) {
      if (on[y * w + x]) {
        sum += prob[y * w + x]
        count++
      }
    }
  }
  return { quad, share, sure: count ? sum / count : 0 }
}

// ---- Model input and output -----------------------------------------------------------------------------

type Layout = { nchw: boolean; width: number; height: number; channels: number }

function inputLayout(t: Tensor): Layout {
  const s = t.shape
  if (s.length !== 4) throw new Error('The page model must take a 4-D image input.')
  const nchw = s[1] <= 4 && s[3] > 4
  return nchw ? { nchw, channels: s[1], height: s[2], width: s[3] } : { nchw, height: s[1], width: s[2], channels: s[3] }
}

// A grey picture (the camera's luma) made into the model's input: resized by bilinear sampling, the one grey value
// repeated into every colour channel.
export function buildInput(gray: Uint8Array, gw: number, gh: number, tensor: Tensor, range: 'unit' | 'signed' = DOC_MODEL_INPUT_RANGE): ArrayBuffer {
  const { nchw, width, height, channels } = inputLayout(tensor)
  const float = tensor.dataType === 'float32'
  if (!float && tensor.dataType !== 'uint8') throw new Error(`Unsupported model input type ${tensor.dataType}.`)
  const plane = width * height
  const out = float ? new Float32Array(plane * channels) : new Uint8Array(plane * channels)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(gh - 1, Math.max(0, ((y + 0.5) * gh) / height - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(gh - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < width; x++) {
      const sx = Math.min(gw - 1, Math.max(0, ((x + 0.5) * gw) / width - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(gw - 1, x0 + 1)
      const fx = sx - x0
      const top = gray[y0 * gw + x0] * (1 - fx) + gray[y0 * gw + x1] * fx
      const bottom = gray[y1 * gw + x0] * (1 - fx) + gray[y1 * gw + x1] * fx
      const v = top * (1 - fy) + bottom * fy
      const value = float ? (range === 'signed' ? v / 127.5 - 1 : v / 255) : Math.round(v)
      for (let c = 0; c < channels; c++) out[nchw ? c * plane + y * width + x : (y * width + x) * channels + c] = value
    }
  }
  return out.buffer as ArrayBuffer
}

const sigmoid = (v: number) => 1 / (1 + Math.exp(-v))

// The model's answer as one 0..1 value per pixel. Handles [1,H,W], [1,H,W,1], [1,1,H,W] and two-class outputs
// ([1,H,W,2] or [1,2,H,W], where the second class is "page"). Raw scores (outside 0..1) go through a sigmoid.
export function readMask(buffer: ArrayBuffer, tensor: Tensor): { prob: Float32Array; width: number; height: number } {
  const s = tensor.shape
  let height: number
  let width: number
  let classes = 1
  let nchw = false
  if (s.length === 3) {
    ;[, height, width] = s
  } else if (s.length === 4) {
    if (s[1] <= 4 && s[3] > 4) {
      nchw = true
      ;[, classes, height, width] = s
    } else {
      ;[, height, width, classes] = s
    }
  } else {
    throw new Error('Unsupported model output shape.')
  }
  const raw =
    tensor.dataType === 'uint8' ? Uint8Array.from(new Uint8Array(buffer)) : tensor.dataType === 'float32' ? new Float32Array(buffer) : null
  if (!raw) throw new Error(`Unsupported model output type ${tensor.dataType}.`)
  const scale = tensor.dataType === 'uint8' ? 1 / 255 : 1
  const pick = classes > 1 ? 1 : 0
  const prob = new Float32Array(width * height)
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < prob.length; i++) {
    const v = (nchw ? raw[pick * prob.length + i] : raw[i * classes + pick]) * scale
    prob[i] = v
    if (v < min) min = v
    if (v > max) max = v
  }
  if (min < 0 || max > 1) for (let i = 0; i < prob.length; i++) prob[i] = sigmoid(prob[i])
  return { prob, width, height }
}

// ---- Detector -----------------------------------------------------------------------------------------

export type MlDetector = {
  // The page in a grey picture, as the camera's look (corners as 0..1 of the picture). quad null: no page.
  look(gray: Uint8Array, width: number, height: number): Promise<LumaLook>
}

function distanceMoved(a: Quad, b: Quad): number {
  let t = 0
  for (let i = 0; i < 4; i++) t += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y)
  return t / 4
}

export function createMlDetector(model: TfliteModel): MlDetector {
  const input = model.inputs[0]
  const output = model.outputs[0]
  if (!input || !output) throw new Error('The page model has no input or output.')
  return {
    async look(gray, width, height) {
      const none: LumaLook = { quad: null, score: 0, width, height }
      const result = await model.run([buildInput(gray, width, height, input)])
      const { prob, width: mw, height: mh } = readMask(result[0], output)
      const page = maskToPage(prob, mw, mh)
      if (!page) return none
      const q = page.quad.map((p) => ({ x: (p.x / mw) * width, y: (p.y / mh) * height })) as unknown as Quad
      // Snapped to the real edges at the camera's resolution, unless that wanders off from what the model saw.
      const snapped = refineOn(q, gray, width, height)
      const final = distanceMoved(q, snapped) <= width * SNAP_LIMIT ? snapped : q
      const flat: number[] = []
      for (const p of final) flat.push(p.x / width, p.y / height)
      // A sure model is a sure page: the tracker believes anything from 0.76 up at once.
      return { quad: flat, score: Math.min(1, 0.8 + 0.2 * page.sure), width, height }
    },
  }
}

// ---- Loading ------------------------------------------------------------------------------------------

let loading: Promise<MlDetector | null> | undefined

// The detector, or null when no model is set up in docModel.ts, the library is not in this build, or the model
// would not load. Loaded once; later calls share the result.
export function loadDocModel(): Promise<MlDetector | null> {
  if (!loading) {
    loading = (async () => {
      if (DOC_MODEL_SOURCE === null) return null
      try {
        const { loadTensorflowModel } = require('react-native-fast-tflite') as typeof import('react-native-fast-tflite')
        const model = await loadTensorflowModel(DOC_MODEL_SOURCE, DOC_MODEL_DELEGATES)
        return createMlDetector(model)
      } catch {
        return null
      }
    })()
  }
  return loading
}
