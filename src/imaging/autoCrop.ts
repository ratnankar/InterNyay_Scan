import { type Point, type Quad, polygonArea } from './geometry'

export function rgbaToGray(rgba: ArrayLike<number>, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height)
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2])
  }
  return gray
}

export function otsuThreshold(gray: Uint8Array): number {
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

function fillHoles(mask: Uint8Array, width: number, height: number): { mask: Uint8Array; size: number } {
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

function orderQuad(points: Point[]): Quad {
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

function morph(mask: Uint8Array, width: number, height: number, radius: number, grow: boolean): Uint8Array {
  const horizontal = new Uint8Array(mask.length)
  const out = new Uint8Array(mask.length)
  const target = grow ? 1 : 0
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      let hit = !grow
      for (let o = -radius; o <= radius; o++) {
        const xx = x + o
        const v = xx < 0 || xx >= width ? (grow ? 0 : 1) : mask[row + xx]
        if (v === target) {
          hit = grow
          break
        }
      }
      horizontal[row + x] = hit ? 1 : 0
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let hit = !grow
      for (let o = -radius; o <= radius; o++) {
        const yy = y + o
        const v = yy < 0 || yy >= height ? (grow ? 0 : 1) : horizontal[yy * width + x]
        if (v === target) {
          hit = grow
          break
        }
      }
      out[y * width + x] = hit ? 1 : 0
    }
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
  if (area < frame * 0.15 || area > frame * 0.985) return { status: 'skip' }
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

function gradientMagnitude(gray: Uint8Array, width: number, height: number): Float32Array {
  const mag = new Float32Array(width * height)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const gx =
        gray[i - width + 1] + 2 * gray[i + 1] + gray[i + width + 1] - gray[i - width - 1] - 2 * gray[i - 1] - gray[i + width - 1]
      const gy =
        gray[i + width - 1] + 2 * gray[i + width] + gray[i + width + 1] - gray[i - width - 1] - 2 * gray[i - width] - gray[i - width + 1]
      mag[i] = Math.sqrt(gx * gx + gy * gy) / 4
    }
  }
  return mag
}

function edgeEnclosedMask(gray: Uint8Array, width: number, height: number): Uint8Array | null {
  const mag = gradientMagnitude(gray, width, height)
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
  const outside = new Uint8Array(closed.length)
  const queue = new Int32Array(closed.length)
  let head = 0
  let tail = 0
  const seed = (idx: number) => {
    if (!closed[idx] && !outside[idx]) {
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
    if (idx < closed.length - width) seed(idx + width)
  }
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

export function findDocumentQuad(gray: Uint8Array, width: number, height: number, fast = false, rgba?: ArrayLike<number>): Quad | null {
  const base = otsuThreshold(gray)
  const jobs: { map: Uint8Array; mask: Uint8Array }[] = [
    { map: gray, mask: thresholdMask(gray, base, true) },
    { map: gray, mask: thresholdMask(gray, base, false) },
  ]
  if (!fast) {
    jobs.push({ map: gray, mask: thresholdMask(gray, base - 16, true) }, { map: gray, mask: thresholdMask(gray, base + 16, true) })
  }
  if (rgba && rgba.length >= width * height * 4) {
    const distance = backgroundDistance(rgba, width, height)
    const split = midpointSplit(distance)
    if (split.gap >= 24) jobs.push({ map: distance, mask: thresholdMask(distance, split.threshold, true) })
  }
  let best: Candidate | null = null
  for (const job of jobs) {
    const found = evaluate(job.map, width, height, job.mask, !fast)
    if (found && (!best || found.score > best.score)) best = found
  }
  if (!fast && (!best || best.score < 0.6)) {
    const enclosed = edgeEnclosedMask(gray, width, height)
    if (enclosed) {
      const found = evaluate(gray, width, height, enclosed, true)
      if (found && (!best || found.score > best.score)) best = found
    }
  }
  if (!best || best.score < 0.4) return null
  const refined = refineQuad(best.quad, best.map, width, height)
  const maxX = width - 1
  const maxY = height - 1
  return refined.map((p) => ({ x: Math.min(maxX, Math.max(0, p.x)), y: Math.min(maxY, Math.max(0, p.y)) })) as Quad
}
