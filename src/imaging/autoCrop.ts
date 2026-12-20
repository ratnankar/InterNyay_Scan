'worklet'

import { type Point, type Quad, polygonArea } from './geometry'

export function rgbaToGray(rgba: ArrayLike<number>, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height)
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2])
  }
  return gray
}

// Interleaved red, green, blue (no alpha), for the page model.
export function rgbaToRgb(rgba: ArrayLike<number>, width: number, height: number): Uint8Array {
  const rgb = new Uint8Array(width * height * 3)
  for (let i = 0, j = 0, k = 0; i < width * height; i++, j += 4, k += 3) {
    rgb[k] = rgba[j]
    rgb[k + 1] = rgba[j + 1]
    rgb[k + 2] = rgba[j + 2]
  }
  return rgb
}

function otsuThreshold(gray: Uint8Array): number {
  const hist = new Array<number>(256).fill(0)
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++
  const total = gray.length
  let sum = 0
  for (let t = 0; t < 256; t++) sum += t * hist[t]
  let sumB = 0
  let weightB = 0
  let best = 0
  let threshold = 127
  for (let t = 0; t < 256; t++) {
    weightB += hist[t]
    if (weightB === 0) continue
    const weightF = total - weightB
    if (weightF === 0) break
    sumB += t * hist[t]
    const meanB = sumB / weightB
    const meanF = (sum - sumB) / weightF
    const between = weightB * weightF * (meanB - meanF) * (meanB - meanF)
    if (between > best) {
      best = between
      threshold = t
    }
  }
  return threshold
}

function sampleGray(gray: Uint8Array, width: number, height: number, x: number, y: number): number {
  const cx = Math.min(width - 1.001, Math.max(0, x))
  const cy = Math.min(height - 1.001, Math.max(0, y))
  const x0 = Math.floor(cx)
  const y0 = Math.floor(cy)
  const fx = cx - x0
  const fy = cy - y0
  const i = y0 * width + x0
  const top = gray[i] * (1 - fx) + gray[i + 1] * fx
  const bottom = gray[i + width] * (1 - fx) + gray[i + width + 1] * fx
  return top * (1 - fy) + bottom * fy
}

function largestComponent(mask: Uint8Array, width: number): { mask: Uint8Array; size: number } | null {
  const labels = new Int32Array(mask.length)
  const queue = new Int32Array(mask.length)
  const sizes: number[] = [0]
  let best = 0
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue
    const label = sizes.length
    let head = 0
    let tail = 0
    queue[tail++] = start
    labels[start] = label
    while (head < tail) {
      const idx = queue[head++]
      const x = idx % width
      if (x > 0 && mask[idx - 1] && !labels[idx - 1]) {
        labels[idx - 1] = label
        queue[tail++] = idx - 1
      }
      if (x < width - 1 && mask[idx + 1] && !labels[idx + 1]) {
        labels[idx + 1] = label
        queue[tail++] = idx + 1
      }
      if (idx >= width && mask[idx - width] && !labels[idx - width]) {
        labels[idx - width] = label
        queue[tail++] = idx - width
      }
      if (idx < mask.length - width && mask[idx + width] && !labels[idx + width]) {
        labels[idx + width] = label
        queue[tail++] = idx + width
      }
    }
    sizes.push(tail)
    if (!best || tail > sizes[best]) best = label
  }
  if (!best) return null
  const out = new Uint8Array(mask.length)
  for (let i = 0; i < mask.length; i++) if (labels[i] === best) out[i] = 1
  return { mask: out, size: sizes[best] }
}

// Marks every empty cell that can be reached from the picture's border without crossing a set cell.
function floodOutside(mask: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(mask.length)
  const queue = new Int32Array(mask.length)
  let head = 0
  let tail = 0
  const seed = (idx: number) => {
    if (!mask[idx] && !outside[idx]) {
      outside[idx] = 1
      queue[tail++] = idx
    }
  }
  for (let x = 0; x < width; x++) {
    seed(x)
    seed((height - 1) * width + x)
  }
  for (let y = 0; y < height; y++) {
    seed(y * width)
    seed(y * width + width - 1)
  }
  while (head < tail) {
    const idx = queue[head++]
    const x = idx % width
    if (x > 0) seed(idx - 1)
    if (x < width - 1) seed(idx + 1)
    if (idx >= width) seed(idx - width)
    if (idx < mask.length - width) seed(idx + width)
  }
  return outside
}

function fillHoles(mask: Uint8Array, width: number, height: number): { mask: Uint8Array; size: number } {
  const outside = floodOutside(mask, width, height)
  const out = new Uint8Array(mask.length)
  let size = 0
  for (let i = 0; i < mask.length; i++) {
    if (!outside[i]) {
      out[i] = 1
      size++
    }
  }
  return { mask: out, size }
}

function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (sorted.length < 3) return sorted
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Point[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Point[] = []
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

function intersect(a: Point, b: Point, c: Point, d: Point): Point | null {
  const r = { x: b.x - a.x, y: b.y - a.y }
  const s = { x: d.x - c.x, y: d.y - c.y }
  const denom = r.x * s.y - r.y * s.x
  if (Math.abs(denom) < 1e-9) return null
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / denom
  return { x: a.x + t * r.x, y: a.y + t * r.y }
}

function reduceToQuad(hull: Point[]): Point[] | null {
  let pts = hull
  if (pts.length < 4) return null
  while (pts.length > 4) {
    const n = pts.length
    let bestIndex = -1
    let bestArea = Infinity
    let bestPoint: Point | null = null
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n]
      const b = pts[i]
      const c = pts[(i + 1) % n]
      const d = pts[(i + 2) % n]
      const p = intersect(a, b, c, d)
      if (!p) continue
      const side = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x)
      if (side >= 0) continue
      const added = Math.abs(side) / 2
      if (added < bestArea) {
        bestArea = added
        bestIndex = i
        bestPoint = p
      }
    }
    if (bestIndex < 0 || !bestPoint) return null
    const next: Point[] = []
    for (let k = 2; k < n; k++) next.push(pts[(bestIndex + k) % n])
    next.push(bestPoint)
    pts = next
  }
  return pts
}

export function orderQuad(points: Point[]): Quad {
  const cx = points.reduce((s, p) => s + p.x, 0) / 4
  const cy = points.reduce((s, p) => s + p.y, 0) / 4
  const sorted = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx))
  let first = 0
  for (let i = 1; i < 4; i++) if (sorted[i].x + sorted[i].y < sorted[first].x + sorted[first].y) first = i
  return [sorted[first], sorted[(first + 1) % 4], sorted[(first + 2) % 4], sorted[(first + 3) % 4]]
}

function validQuad(q: Quad): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    const c = q[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    const lenA = Math.hypot(b.x - a.x, b.y - a.y)
    const lenB = Math.hypot(c.x - b.x, c.y - b.y)
    if (lenA < 8 || lenB < 8) return false
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
    const cos = ((a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y)) / (lenA * lenB)
    if (cos > 0.7 || cos < -0.7) return false
  }
  return true
}

function edgeStrength(gray: Uint8Array, width: number, height: number, a: Point, b: Point): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const ux = (b.x - a.x) / len
  const uy = (b.y - a.y) / len
  const nx = -uy
  const ny = ux
  const steps = Math.max(8, Math.round(len / 3))
  let total = 0
  let count = 0
  for (let k = 1; k < steps; k++) {
    const t = (k / steps) * len
    const x = a.x + ux * t
    const y = a.y + uy * t
    if (x < 2 || y < 2 || x > width - 3 || y > height - 3) continue
    let peak = 0
    for (let o = -2; o <= 2; o += 1) {
      const g = Math.abs(
        sampleGray(gray, width, height, x + nx * (o + 1.5), y + ny * (o + 1.5)) -
          sampleGray(gray, width, height, x + nx * (o - 1.5), y + ny * (o - 1.5)),
      )
      if (g > peak) peak = g
    }
    total += peak
    count++
  }
  return count > 0 ? total / count : 0
}

type Line = { x: number; y: number; dx: number; dy: number }

function fitLine(points: Point[]): Line | null {
  if (points.length < 2) return null
  const n = points.length
  const mx = points.reduce((s, p) => s + p.x, 0) / n
  const my = points.reduce((s, p) => s + p.y, 0) / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of points) {
    sxx += (p.x - mx) * (p.x - mx)
    syy += (p.y - my) * (p.y - my)
    sxy += (p.x - mx) * (p.y - my)
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  return { x: mx, y: my, dx: Math.cos(angle), dy: Math.sin(angle) }
}

function lineDistance(line: Line, p: Point): number {
  return Math.abs((p.x - line.x) * line.dy - (p.y - line.y) * line.dx)
}

function refineEdge(gray: Uint8Array, width: number, height: number, a: Point, b: Point, range: number): Line | null {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const ux = (b.x - a.x) / len
  const uy = (b.y - a.y) / len
  const nx = -uy
  const ny = ux
  const samples = Math.max(12, Math.min(48, Math.round(len / 5)))
  const found: Point[] = []
  for (let k = 0; k < samples; k++) {
    const t = len * (0.08 + (0.84 * k) / (samples - 1))
    const x = a.x + ux * t
    const y = a.y + uy * t
    let bestOffset = 0
    let bestGrad = 0
    for (let o = -range; o <= range; o += 0.5) {
      const g = Math.abs(
        sampleGray(gray, width, height, x + nx * (o + 1), y + ny * (o + 1)) - sampleGray(gray, width, height, x + nx * (o - 1), y + ny * (o - 1)),
      )
      if (g > bestGrad) {
        bestGrad = g
        bestOffset = o
      }
    }
    if (bestGrad >= 14) found.push({ x: x + nx * bestOffset, y: y + ny * bestOffset })
  }
  if (found.length < Math.max(8, samples * 0.4)) return null
  let line = fitLine(found)
  if (!line) return null
  const residuals = found.map((p) => lineDistance(line as Line, p)).sort((p, q) => p - q)
  const limit = Math.max(1.2, residuals[Math.floor(residuals.length / 2)] * 2.5)
  const kept = found.filter((p) => lineDistance(line as Line, p) <= limit)
  if (kept.length < 8) return null
  line = fitLine(kept)
  if (!line) return null
  const dot = Math.abs(line.dx * ux + line.dy * uy)
  if (dot < Math.cos((10 * Math.PI) / 180)) return null
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  if (lineDistance(line, mid) > range * 1.5) return null
  return line
}

function refineQuad(q: Quad, gray: Uint8Array, width: number, height: number): Quad {
  const range = Math.max(3, Math.round(Math.min(width, height) * 0.02))
  const lines: (Line | null)[] = []
  for (let i = 0; i < 4; i++) lines.push(refineEdge(gray, width, height, q[i], q[(i + 1) % 4], range))
  const out: Quad = [q[0], q[1], q[2], q[3]]
  for (let i = 0; i < 4; i++) {
    const prev = lines[(i + 3) % 4]
    const next = lines[i]
    if (!prev || !next) continue
    const a = { x: prev.x, y: prev.y }
    const b = { x: prev.x + prev.dx, y: prev.y + prev.dy }
    const c = { x: next.x, y: next.y }
    const d = { x: next.x + next.dx, y: next.y + next.dy }
    const p = intersect(a, b, c, d)
    if (!p) continue
    if (Math.hypot(p.x - q[i].x, p.y - q[i].y) > range * 3) continue
    out[i] = p
  }
  return validQuad(out) ? out : q
}

type Candidate = { quad: Quad; score: number; map: Uint8Array }

// Grow (dilate) or shrink (erode) a mask by `radius` pixels in every direction. Uses running sums, so the
// time does not grow with the radius. Outside the picture counts as empty when growing and as full when shrinking.
function morph(mask: Uint8Array, width: number, height: number, radius: number, grow: boolean): Uint8Array {
  const span = radius * 2 + 1
  const horizontal = new Uint8Array(mask.length)
  const out = new Uint8Array(mask.length)
  const line = new Int32Array(Math.max(width, height) + 1)
  const pass = (length: number, read: (i: number) => number, write: (i: number, v: number) => void) => {
    line[0] = 0
    for (let i = 0; i < length; i++) line[i + 1] = line[i] + read(i)
    for (let i = 0; i < length; i++) {
      const lo = Math.max(0, i - radius)
      const hi = Math.min(length - 1, i + radius)
      const ones = line[hi + 1] - line[lo]
      if (grow) write(i, ones > 0 ? 1 : 0)
      else write(i, ones + (span - (hi - lo + 1)) === span ? 1 : 0)
    }
  }
  for (let y = 0; y < height; y++) {
    const row = y * width
    pass(width, (x) => mask[row + x], (x, v) => (horizontal[row + x] = v))
  }
  for (let x = 0; x < width; x++) {
    pass(height, (y) => horizontal[y * width + x], (y, v) => (out[y * width + x] = v))
  }
  return out
}

function openMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  return morph(morph(mask, width, height, radius, false), width, height, radius, true)
}

function quadAspectFactor(q: Quad): number {
  const w = (Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y) + Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y)) / 2
  const h = (Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y) + Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y)) / 2
  const ratio = Math.max(w, h) / Math.max(1, Math.min(w, h))
  if (ratio <= 1.9) return 1
  return Math.max(0.7, 1 - (ratio - 1.9) * 0.15)
}

function centerFactor(q: Quad, width: number, height: number): number {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4
  const dx = Math.abs(cx - width / 2) / width
  const dy = Math.abs(cy - height / 2) / height
  return 1 - Math.min(0.12, (dx + dy) * 0.25)
}

const EDGE_HIT = 6

function sideSupport(gray: Uint8Array, width: number, height: number, a: Point, b: Point): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (len < 1) return 0
  const ux = (b.x - a.x) / len
  const uy = (b.y - a.y) / len
  const nx = -uy
  const ny = ux
  const steps = Math.max(8, Math.round(len / 2.5))
  let bright = 0
  let dark = 0
  let count = 0
  for (let k = 1; k < steps; k++) {
    const t = (k / steps) * len
    const x = a.x + ux * t
    const y = a.y + uy * t
    if (x < 3 || y < 3 || x > width - 4 || y > height - 4) continue
    let best = 0
    for (let o = -2; o <= 2; o++) {
      const g = sampleGray(gray, width, height, x + nx * (o + 1.5), y + ny * (o + 1.5)) - sampleGray(gray, width, height, x + nx * (o - 1.5), y + ny * (o - 1.5))
      if (Math.abs(g) > Math.abs(best)) best = g
    }
    if (best >= EDGE_HIT) bright++
    else if (best <= -EDGE_HIT) dark++
    count++
  }
  return count < 6 ? 0.6 : Math.max(bright, dark) / count
}

export function quadSupport(gray: Uint8Array, width: number, height: number, q: Quad): number[] {
  const out: number[] = []
  for (let i = 0; i < 4; i++) out.push(sideSupport(gray, width, height, q[i], q[(i + 1) % 4]))
  return out
}

type Attempt = { status: 'skip' } | { status: 'retry' } | { status: 'ok'; found: Candidate }

function candidateQuad(map: Uint8Array, width: number, height: number, mask: Uint8Array): Attempt {
  let count = 0
  for (let i = 0; i < mask.length; i++) count += mask[i]
  const coverage = count / mask.length
  if (coverage < 0.1 || coverage > 0.97) return { status: 'skip' }

  const largest = largestComponent(mask, width)
  if (!largest || largest.size < map.length * 0.1) return { status: 'skip' }
  const filled = fillHoles(largest.mask, width, height)

  const points: Point[] = []
  for (let y = 0; y < height; y++) {
    let left = -1
    let right = -1
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (filled.mask[row + x]) {
        if (left < 0) left = x
        right = x
      }
    }
    if (left >= 0) {
      points.push({ x: left, y })
      points.push({ x: right, y })
    }
  }
  const reduced = reduceToQuad(convexHull(points))
  if (!reduced) return { status: 'retry' }
  const quad = orderQuad(reduced)
  if (!validQuad(quad)) return { status: 'retry' }

  const area = polygonArea(quad)
  const frame = width * height
  if (area < frame * 0.05 || area > frame * 0.985) return { status: 'skip' }
  const fit = Math.min(1, filled.size / area)
  if (fit < 0.8) return { status: 'retry' }

  let edge = 0
  for (let i = 0; i < 4; i++) edge += edgeStrength(map, width, height, quad[i], quad[(i + 1) % 4])
  edge /= 4
  const base = fit * fit * (0.4 + 0.6 * Math.min(1, edge / 36))
  return { status: 'ok', found: { quad, map, score: base * quadAspectFactor(quad) * centerFactor(quad, width, height) } }
}

function evaluate(map: Uint8Array, width: number, height: number, mask: Uint8Array, thorough: boolean): Candidate | null {
  const first = candidateQuad(map, width, height, mask)
  if (first.status === 'skip' || !thorough) return first.status === 'ok' ? first.found : null
  if (first.status === 'ok' && first.found.score >= 0.93) return first.found
  const radius = Math.max(2, Math.round(Math.min(width, height) * 0.012))
  const second = candidateQuad(map, width, height, openMask(mask, width, height, radius))
  if (second.status !== 'ok') return first.status === 'ok' ? first.found : null
  return first.status === 'ok' && first.found.score >= second.found.score ? first.found : second.found
}

function borderBackground(rgba: ArrayLike<number>, width: number, height: number): [number, number, number] {
  const ring = Math.max(2, Math.round(Math.min(width, height) * 0.03))
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  let total = 0
  const add = (x: number, y: number) => {
    const j = (y * width + x) * 4
    hist[0][rgba[j]]++
    hist[1][rgba[j + 1]]++
    hist[2][rgba[j + 2]]++
    total++
  }
  for (let y = 0; y < height; y++) {
    const edgeRow = y < ring || y >= height - ring
    for (let x = 0; x < width; x++) {
      if (edgeRow || x < ring || x >= width - ring) add(x, y)
    }
  }
  const median = (h: Uint32Array) => {
    let acc = 0
    for (let v = 0; v < 256; v++) {
      acc += h[v]
      if (acc * 2 >= total) return v
    }
    return 255
  }
  return [median(hist[0]), median(hist[1]), median(hist[2])]
}

function backgroundDistance(rgba: ArrayLike<number>, width: number, height: number): Uint8Array {
  const [br, bg, bb] = borderBackground(rgba, width, height)
  const out = new Uint8Array(width * height)
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    const dr = rgba[j] - br
    const dg = rgba[j + 1] - bg
    const db = rgba[j + 2] - bb
    out[i] = Math.min(255, Math.round(Math.sqrt(dr * dr * 0.3 + dg * dg * 0.5 + db * db * 0.2) * 1.8))
  }
  return out
}

type Gradient = { gx: Float32Array; gy: Float32Array; mag: Float32Array }

function gradients(gray: Uint8Array, width: number, height: number): Gradient {
  const gx = new Float32Array(width * height)
  const gy = new Float32Array(width * height)
  const mag = new Float32Array(width * height)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const dx =
        (gray[i - width + 1] + 2 * gray[i + 1] + gray[i + width + 1] - gray[i - width - 1] - 2 * gray[i - 1] - gray[i + width - 1]) / 4
      const dy =
        (gray[i + width - 1] + 2 * gray[i + width] + gray[i + width + 1] - gray[i - width - 1] - 2 * gray[i - width] - gray[i - width + 1]) / 4
      gx[i] = dx
      gy[i] = dy
      mag[i] = Math.sqrt(dx * dx + dy * dy)
    }
  }
  return { gx, gy, mag }
}

function edgeEnclosedMask(mag: Float32Array, width: number, height: number): Uint8Array | null {
  const hist = new Uint32Array(256)
  for (let i = 0; i < mag.length; i++) hist[Math.min(255, Math.round(mag[i]))]++
  let acc = 0
  let p97 = 255
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= mag.length * 0.97) {
      p97 = v
      break
    }
  }
  const limit = Math.max(14, p97 * 0.4)
  const edges = new Uint8Array(mag.length)
  let strong = 0
  for (let i = 0; i < mag.length; i++) {
    if (mag[i] > limit) {
      edges[i] = 1
      strong++
    }
  }
  if (strong < Math.max(width, height) || strong > mag.length * 0.35) return null
  const closed = morph(edges, width, height, 2, true)
  const outside = floodOutside(closed, width, height)
  const inside = new Uint8Array(closed.length)
  for (let i = 0; i < closed.length; i++) inside[i] = outside[i] ? 0 : 1
  return morph(inside, width, height, 2, false)
}

function midpointSplit(values: Uint8Array): { threshold: number; gap: number } {
  const t = otsuThreshold(values)
  let lowSum = 0
  let lowCount = 0
  let highSum = 0
  let highCount = 0
  for (let i = 0; i < values.length; i++) {
    if (values[i] <= t) {
      lowSum += values[i]
      lowCount++
    } else {
      highSum += values[i]
      highCount++
    }
  }
  if (lowCount === 0 || highCount === 0) return { threshold: t, gap: 0 }
  const low = lowSum / lowCount
  const high = highSum / highCount
  return { threshold: Math.round((low + high) / 2), gap: high - low }
}

function thresholdMask(values: Uint8Array, threshold: number, bright: boolean): Uint8Array {
  const mask = new Uint8Array(values.length)
  for (let i = 0; i < values.length; i++) mask[i] = bright ? (values[i] > threshold ? 1 : 0) : values[i] < threshold ? 1 : 0
  return mask
}

// ---- Finding the page from straight edges -------------------------------------------------------------
// Colour thresholds fail when the page and the table are almost the same shade (white paper on a white
// desk). Page edges are still there, only faint, so this looks for long straight edges instead: every edge
// pixel votes for the lines it could lie on (a Hough transform that also knows which way the page is), the
// strongest lines are combined into four-sided shapes, and the shape whose four sides are best backed by
// real edges wins.

const PHI_BINS = 180
const PHI_STEP = (Math.PI * 2) / PHI_BINS
const COS = Float32Array.from({ length: PHI_BINS }, (_, b) => Math.cos(b * PHI_STEP))
const SIN = Float32Array.from({ length: PHI_BINS }, (_, b) => Math.sin(b * PHI_STEP))

// An edge line: the points p with p . (cos phi, sin phi) = rho. The page lies on the side the normal points to.
type EdgeLine = { phi: number; rho: number; votes: number }

function houghLines(grad: Gradient, width: number, height: number, sign: 1 | -1, limit: number): EdgeLine[] {
  const { gx, gy, mag } = grad
  const diag = Math.ceil(Math.hypot(width, height))
  const rhoBins = diag * 2 + 1
  const acc = new Float32Array(PHI_BINS * rhoBins)
  let top = 0
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x
      const m = mag[i]
      if (m < 3.5) continue
      const ux = (sign * gx[i]) / m
      const uy = (sign * gy[i]) / m
      // Thin edges to one pixel: keep only the strongest pixel across the edge.
      const ox = Math.round(ux)
      const oy = Math.round(uy)
      if (mag[i + oy * width + ox] > m || mag[i - oy * width - ox] >= m) continue
      let b0 = Math.round(Math.atan2(uy, ux) / PHI_STEP)
      if (b0 < 0) b0 += PHI_BINS
      const w = Math.min(m, 20)
      for (let db = -3; db <= 3; db++) {
        const b = (b0 + db + PHI_BINS) % PHI_BINS
        const r = Math.round(x * COS[b] + y * SIN[b]) + diag
        const k = b * rhoBins + r
        acc[k] += w * (1 - Math.abs(db) / 4)
        if (acc[k] > top) top = acc[k]
      }
    }
  }
  if (top <= 0) return []
  const scale = Math.min(width, height) / 240
  const floor = Math.max(top * 0.08, 150 * scale)
  const found: EdgeLine[] = []
  for (let b = 0; b < PHI_BINS; b++) {
    for (let r = 2; r < rhoBins - 2; r++) {
      const v = acc[b * rhoBins + r]
      if (v < floor) continue
      // Local maximum among close angles and distances.
      let isPeak = true
      for (let db = -2; db <= 2 && isPeak; db++) {
        const row = ((b + db + PHI_BINS) % PHI_BINS) * rhoBins
        for (let dr = -3; dr <= 3; dr++) {
          const o = acc[row + r + dr]
          if (o > v || (o === v && (db < 0 || (db === 0 && dr < 0)))) {
            isPeak = false
            break
          }
        }
      }
      if (isPeak) found.push({ phi: b * PHI_STEP, rho: r - diag, votes: v })
    }
  }
  found.sort((p, q) => q.votes - p.votes)
  const kept: EdgeLine[] = []
  for (const f of found) {
    let near = false
    for (const k of kept) {
      let da = Math.abs(f.phi - k.phi)
      if (da > Math.PI) da = Math.PI * 2 - da
      if (da < 0.14 && Math.abs(f.rho - k.rho) < 9 * Math.max(0.5, scale)) {
        near = true
        break
      }
    }
    if (!near) kept.push(f)
    if (kept.length >= limit) break
  }
  return kept
}

function lineCorner(a: EdgeLine, b: EdgeLine): Point | null {
  const pa = { x: Math.cos(a.phi) * a.rho, y: Math.sin(a.phi) * a.rho }
  const pb = { x: Math.cos(b.phi) * b.rho, y: Math.sin(b.phi) * b.rho }
  return intersect(pa, { x: pa.x - Math.sin(a.phi), y: pa.y + Math.cos(a.phi) }, pb, { x: pb.x - Math.sin(b.phi), y: pb.y + Math.cos(b.phi) })
}

// A candidate line walked from end to end in steps of two pixels, remembering for every step whether a real
// edge (facing the way the line says) is there. Running totals make "how much of this stretch is edge?" a
// constant-time question, which is what lets many four-line combinations be tried cheaply.
type LineTrace = {
  line: EdgeLine
  hits: Int32Array
  seen: Int32Array
  run: number
  sx: number
  sy: number
}

function traceLine(grad: Gradient, width: number, height: number, line: EdgeLine, sign: 1 | -1): LineTrace {
  const nx = Math.cos(line.phi)
  const ny = Math.sin(line.phi)
  const reach = Math.ceil(Math.hypot(width, height))
  const sx = nx * line.rho + ny * reach
  const sy = ny * line.rho - nx * reach
  const hits = new Int32Array(reach + 2)
  const seen = new Int32Array(reach + 2)
  let run = 0
  let start = -1
  let last = -1
  let gap = 0
  for (let u = 0; u <= reach; u++) {
    const x = sx - ny * u * 2
    const y = sy + nx * u * 2
    let hit = 0
    let inFrame = 0
    if (x >= 3 && y >= 3 && x <= width - 4 && y <= height - 4) {
      inFrame = 1
      for (let o = -2; o <= 2; o++) {
        const i = Math.round(y + ny * o) * width + Math.round(x + nx * o)
        if (sign * (grad.gx[i] * nx + grad.gy[i] * ny) >= 2.5) {
          hit = 1
          break
        }
      }
      if (hit) {
        if (start < 0) start = u
        last = u
        gap = 0
      } else if (start >= 0 && ++gap > 2) {
        run = Math.max(run, (last - start) * 2)
        start = -1
        gap = 0
      }
    }
    hits[u + 1] = hits[u] + hit
    seen[u + 1] = seen[u] + inFrame
  }
  if (start >= 0) run = Math.max(run, (last - start) * 2)
  return { line, hits, seen, run, sx, sy }
}

// Share of the stretch p..q of a traced line that has a real edge on it (0 when mostly outside the picture).
function stretchSupport(t: LineTrace, p: Point, q: Point): number {
  const nx = Math.cos(t.line.phi)
  const ny = Math.sin(t.line.phi)
  const at = (pt: Point) => Math.round(((pt.x - t.sx) * -ny + (pt.y - t.sy) * nx) / 2)
  let from = at(p)
  let to = at(q)
  if (from > to) [from, to] = [to, from]
  from = Math.max(0, from)
  to = Math.min(t.hits.length - 2, to)
  if (to - from < 4) return 0
  const seen = t.seen[to + 1] - t.seen[from]
  if (seen < (to - from + 1) * 0.4) return 0
  return (t.hits[to + 1] - t.hits[from]) / seen
}

function bestQuadFromLines(grad: Gradient, width: number, height: number, sign: 1 | -1, keep: number): Candidate[] {
  const minRun = Math.min(width, height) * 0.2
  const traced = houghLines(grad, width, height, sign, 60)
    .map((line) => traceLine(grad, width, height, line, sign))
    .filter((t) => t.run >= minRun)
  if (traced.length < 4) return []
  // Text rows give many long, parallel lines inside the page. Keep the longest ones overall, and in every
  // 30 degree direction also the outermost long one, which is where a page edge sits.
  const byRun = [...traced].sort((p, q) => q.run - p.run)
  const chosen = new Set<LineTrace>(byRun.slice(0, 24))
  for (let sector = 0; sector < 12; sector++) {
    const inSector = traced.filter((t) => Math.floor(t.line.phi / (Math.PI / 6)) === sector)
    if (inSector.length === 0) continue
    const longest = Math.max(...inSector.map((t) => t.run))
    let outer: LineTrace | null = null
    for (const t of inSector) if (t.run >= longest * 0.6 && (!outer || t.line.rho < outer.line.rho)) outer = t
    if (outer) chosen.add(outer)
  }
  const lines = [...chosen].sort((p, q) => p.line.phi - q.line.phi)
  const n = lines.length
  const frame = width * height
  const gapOk = (from: number, to: number) => {
    let g = to - from
    if (g < 0) g += Math.PI * 2
    return g > 0.7 && g < 2.45
  }
  const best: Candidate[] = []
  for (let i = 0; i < n - 3; i++) {
    for (let j = i + 1; j < n - 2; j++) {
      if (!gapOk(lines[i].line.phi, lines[j].line.phi)) continue
      for (let k = j + 1; k < n - 1; k++) {
        if (!gapOk(lines[j].line.phi, lines[k].line.phi)) continue
        for (let l = k + 1; l < n; l++) {
          if (!gapOk(lines[k].line.phi, lines[l].line.phi) || !gapOk(lines[l].line.phi, lines[i].line.phi)) continue
          const set = [lines[i], lines[j], lines[k], lines[l]]
          // Corner c joins line c and line c+1.
          const corners: Point[] = []
          for (let c = 0; c < 4; c++) {
            const p = lineCorner(set[c].line, set[(c + 1) % 4].line)
            if (!p || p.x < -width * 0.06 || p.x > width * 1.06 || p.y < -height * 0.06 || p.y > height * 1.06) break
            corners.push(p)
          }
          if (corners.length < 4) continue
          const quad = orderQuad(corners)
          if (!validQuad(quad)) continue
          const area = polygonArea(quad)
          if (area < frame * 0.05 || area > frame * 0.985) continue
          // Line c runs between corner c-1 and corner c.
          let product = 1
          for (let c = 0; c < 4; c++) product *= Math.max(0.05, stretchSupport(set[c], corners[(c + 3) % 4], corners[c]))
          const support = Math.pow(product, 0.25)
          const score = support * (0.75 + 0.25 * Math.sqrt(area / frame)) * quadAspectFactor(quad)
          if (best.length < keep || score > best[best.length - 1].score) {
            let at = best.length
            while (at > 0 && best[at - 1].score < score) at--
            best.splice(at, 0, { quad, score, map: new Uint8Array(0) })
            if (best.length > keep) best.pop()
          }
        }
      }
    }
  }
  return best
}

function supportOf(map: Uint8Array, width: number, height: number, q: Quad): { min: number; mean: number } {
  const sides = quadSupport(map, width, height, q)
  let product = 1
  let min = 1
  for (const v of sides) {
    product *= Math.max(0.05, v)
    if (v < min) min = v
  }
  return { min, mean: Math.pow(product, 0.25) }
}

function cornerSkew(q: Quad): number {
  let worst = 0
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4]
    const b = q[i]
    const c = q[(i + 1) % 4]
    const la = Math.hypot(a.x - b.x, a.y - b.y)
    const lc = Math.hypot(c.x - b.x, c.y - b.y)
    if (la < 1 || lc < 1) return 1
    worst = Math.max(worst, Math.abs(((a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y)) / (la * lc)))
  }
  return worst
}

function squareness(q: Quad): number {
  return 1 - 0.4 * Math.min(1, Math.max(0, (cornerSkew(q) - 0.35) / 0.35))
}

function clampQuadTo(q: Quad, width: number, height: number): Quad {
  const maxX = width - 1
  const maxY = height - 1
  return q.map((p) => ({ x: Math.min(maxX, Math.max(0, p.x)), y: Math.min(maxY, Math.max(0, p.y)) })) as Quad
}

export type Detection = { quad: Quad; score: number }

// ---- Comparing the shapes against each other -----------------------------------------------------------
// Every method scores itself differently, so all shapes are judged again here in one way. A side counts
// when the picture differs between a little inside and a little outside it. A printed border or table rule
// has paper on both sides, so it scores low; the real edge of the page does not.

const STEP_REACH = 5

function sideStep(gray: Uint8Array, width: number, height: number, a: Point, b: Point): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (len < 1) return 0
  const ux = (b.x - a.x) / len
  const uy = (b.y - a.y) / len
  const steps = Math.max(8, Math.round(len / 4))
  let bright = 0
  let dark = 0
  let count = 0
  for (let k = 1; k < steps; k++) {
    const t = (k / steps) * len
    const x = a.x + ux * t
    const y = a.y + uy * t
    if (x < STEP_REACH || y < STEP_REACH || x > width - 1 - STEP_REACH || y > height - 1 - STEP_REACH) continue
    const d =
      sampleGray(gray, width, height, x - uy * STEP_REACH, y + ux * STEP_REACH) -
      sampleGray(gray, width, height, x + uy * STEP_REACH, y - ux * STEP_REACH)
    if (d >= EDGE_HIT) bright++
    else if (d <= -EDGE_HIT) dark++
    count++
  }
  return count < 6 ? 0.5 : Math.max(bright, dark) / count
}

function pageRank(gray: Uint8Array, width: number, height: number, c: Candidate): number {
  const q = c.quad
  let step = 1
  for (let i = 0; i < 4; i++) step *= Math.max(0.05, sideStep(gray, width, height, q[i], q[(i + 1) % 4]))
  const edge = supportOf(c.map, width, height, q).mean
  const size = Math.sqrt(polygonArea(q) / (width * height))
  return Math.pow(step, 0.25) * edge * (0.45 + 0.55 * size) * quadAspectFactor(q) * squareness(q) * centerFactor(q, width, height)
}

export function judgeQuad(gray: Uint8Array, width: number, height: number, quad: Quad): Detection | null {
  if (!validQuad(quad)) return null
  const area = polygonArea(quad)
  const frame = width * height
  if (area < frame * 0.05 || area > frame * 0.985) return null
  const sides = supportOf(gray, width, height, quad)
  if (sides.min < 0.3) return null
  const score = pageRank(gray, width, height, { quad, score: sides.mean, map: gray }) + 0.15 * sides.mean
  return { quad, score }
}

export function refineOn(q: Quad, gray: Uint8Array, width: number, height: number): Quad {
  return clampQuadTo(refineQuad(q, gray, width, height), width, height)
}

// A dark band across the top or bottom of a page (a letterhead, a certificate heading) looks like the end
// of the page. It is not when the two neighbouring sides carry straight on past it and a further edge
// closes them off, so each side is pushed out to the farthest place where that holds.
function extendQuad(gray: Uint8Array, width: number, height: number, quad: Quad): Quad {
  let out = quad
  for (let i = 0; i < 4; i++) {
    const a = out[i]
    const b = out[(i + 1) % 4]
    const before = out[(i + 3) % 4]
    const after = out[(i + 2) % 4]
    const lenA = Math.hypot(a.x - before.x, a.y - before.y)
    const lenB = Math.hypot(b.x - after.x, b.y - after.y)
    if (lenA < 1 || lenB < 1) continue
    let best: Quad | null = null
    for (let d = 8; d <= Math.min(lenA, lenB) * 0.35; d += 2) {
      const na = { x: a.x + ((a.x - before.x) / lenA) * d, y: a.y + ((a.y - before.y) / lenA) * d }
      const nb = { x: b.x + ((b.x - after.x) / lenB) * d, y: b.y + ((b.y - after.y) / lenB) * d }
      if (na.x < 0 || na.y < 0 || nb.x < 0 || nb.y < 0 || na.x > width - 1 || nb.x > width - 1 || na.y > height - 1 || nb.y > height - 1) break
      if (sideStep(gray, width, height, na, nb) < 0.8) continue
      if (sideStep(gray, width, height, a, na) < 0.8 || sideStep(gray, width, height, nb, b) < 0.8) continue
      const next: Quad = [out[0], out[1], out[2], out[3]]
      next[i] = na
      next[(i + 1) % 4] = nb
      best = next
    }
    if (best) out = best
  }
  return out
}

export function detectDocument(gray: Uint8Array, width: number, height: number, fast = false, rgba?: ArrayLike<number>, refine = true): Detection | null {
  const found: Candidate[] = []
  const run = (map: Uint8Array, mask: Uint8Array) => {
    const c = evaluate(map, width, height, mask, !fast)
    if (c) found.push(c)
  }

  const base = otsuThreshold(gray)
  run(gray, thresholdMask(gray, base, true))
  run(gray, thresholdMask(gray, base, false))
  if (rgba && rgba.length >= width * height * 4) {
    const distance = backgroundDistance(rgba, width, height)
    const split = midpointSplit(distance)
    if (split.gap >= 24) run(distance, thresholdMask(distance, split.threshold, true))
  }
  if (!fast) {
    run(gray, thresholdMask(gray, base - 16, true))
    run(gray, thresholdMask(gray, base + 16, true))
  }

  const grad = gradients(gray, width, height)
  for (const c of bestQuadFromLines(grad, width, height, 1, fast ? 8 : 24)) {
    if (c.score >= 0.5) found.push({ quad: c.quad, score: c.score, map: gray })
  }
  if (!fast) {
    const enclosed = edgeEnclosedMask(grad.mag, width, height)
    if (enclosed) run(gray, enclosed)
  }

  let chosen: Candidate | null = null
  let top = 0
  for (const c of found) {
    if (c.score < 0.4 || supportOf(c.map, width, height, c.quad).min < 0.3) continue
    const rank = pageRank(gray, width, height, c) + 0.15 * c.score
    if (rank > top) {
      top = rank
      chosen = c
    }
  }
  if (!chosen) return null
  const final = supportOf(chosen.map, width, height, chosen.quad)
  const whole = extendQuad(gray, width, height, chosen.quad)
  // An extended side is snapped to the edge on the brightness picture, where it was found.
  const map = whole === chosen.quad ? chosen.map : gray
  const refined = refine ? clampQuadTo(refineQuad(whole, map, width, height), width, height) : whole
  return { quad: refined, score: chosen.score * (0.7 + 0.3 * final.mean) * squareness(refined) }
}

export function findDocumentQuad(gray: Uint8Array, width: number, height: number, fast = false, rgba?: ArrayLike<number>): Quad | null {
  return detectDocument(gray, width, height, fast, rgba)?.quad ?? null
}
