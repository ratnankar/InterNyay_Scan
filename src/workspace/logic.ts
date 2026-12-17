import { CARD_WIDTH, type Entry, type Rect, type Workspace } from './types'

const GAP = 16
const MARGIN = 24

// A rectangle dragged on a page, as two corners in the page's 0..1 coordinates, becomes a normalised rectangle.
export function normRect(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

// Too small to be an excerpt: a tap or a slip of the finger.
export function isUsableRect(r: Rect, pageW: number, pageH: number, minPx = 14): boolean {
  return r.w * pageW >= minPx && r.h * pageH >= minPx
}

// The part of a page picture a normalised rectangle covers, in whole pixels that stay inside the picture.
export function cropBox(r: Rect, imgW: number, imgH: number): { originX: number; originY: number; width: number; height: number } {
  const originX = Math.max(0, Math.min(imgW - 1, Math.floor(r.x * imgW)))
  const originY = Math.max(0, Math.min(imgH - 1, Math.floor(r.y * imgH)))
  const width = Math.max(1, Math.min(imgW - originX, Math.ceil(r.w * imgW)))
  const height = Math.max(1, Math.min(imgH - originY, Math.ceil(r.h * imgH)))
  return { originX, originY, width, height }
}

// Height of a card that shows a crop of the page, for a card CARD_WIDTH wide. Keeps the crop's shape, within limits.
export function cardHeightFor(cropW: number, cropH: number): number {
  const h = (CARD_WIDTH * cropH) / Math.max(1, cropW)
  return Math.round(Math.min(360, Math.max(64, h)))
}

// Where a new card goes: under the lowest card of the workspace, so cards never land on top of each other.
export function nextSlot(entries: Entry[], workspaceId: string): { x: number; y: number } {
  let bottom = 0
  let any = false
  for (const e of entries) {
    if (e.deleted || e.kind === 'link' || e.kind === 'ink' || e.workspaceId !== workspaceId) continue
    any = true
    bottom = Math.max(bottom, e.y + e.h)
  }
  return { x: MARGIN, y: any ? bottom + GAP : MARGIN }
}

export function topZ(entries: Entry[], workspaceId: string): number {
  let z = 0
  for (const e of entries) if (!e.deleted && e.workspaceId === workspaceId) z = Math.max(z, e.z)
  return z + 1
}

// Where a link line meets a card: the point on the card's edge towards the other card's centre.
export function anchor(card: Rect, toward: { x: number; y: number }): { x: number; y: number } {
  const cx = card.x + card.w / 2
  const cy = card.y + card.h / 2
  const dx = toward.x - cx
  const dy = toward.y - cy
  if (dx === 0 && dy === 0) return { x: cx, y: cy }
  const hw = card.w / 2
  const hh = card.h / 2
  const k = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy))
  return { x: cx + dx * k, y: cy + dy * k }
}

// The line to draw for a link, or null when one end is gone (deleted card).
export function linkLine(link: Entry, byId: Map<string, Entry>): { a: { x: number; y: number }; b: { x: number; y: number } } | null {
  const from = link.fromId ? byId.get(link.fromId) : undefined
  const to = link.toId ? byId.get(link.toId) : undefined
  if (!from || !to || from.deleted || to.deleted) return null
  const fc = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
  const tc = { x: to.x + to.w / 2, y: to.y + to.h / 2 }
  return { a: anchor(from, tc), b: anchor(to, fc) }
}

export function hasLink(entries: Entry[], workspaceId: string, a: string, b: string): boolean {
  return entries.some(
    (e) => !e.deleted && e.kind === 'link' && e.workspaceId === workspaceId && ((e.fromId === a && e.toId === b) || (e.fromId === b && e.toId === a)),
  )
}

// Newest edit wins, the same rule the server uses. Returns the merged list and the rows that are ahead of the server.
export function mergeById<T extends { id: string; updatedAt: number }>(local: T[], remote: T[]): { merged: T[]; changed: T[] } {
  const map = new Map(local.map((r) => [r.id, r]))
  const changed: T[] = []
  for (const r of remote) {
    const mine = map.get(r.id)
    if (!mine || r.updatedAt > mine.updatedAt) {
      map.set(r.id, r)
      changed.push(r)
    }
  }
  return { merged: [...map.values()], changed }
}

// The workspace an excerpt from a case goes into: the newest workspace of that case, else the newest one overall.
export function pickWorkspace(list: Workspace[], caseId: number | null): Workspace | null {
  const live = list.filter((w) => !w.deleted).sort((a, b) => b.updatedAt - a.updatedAt)
  if (caseId != null) {
    const hit = live.find((w) => w.caseId === caseId)
    if (hit) return hit
  }
  return caseId == null ? (live[0] ?? null) : null
}

// Text read from a crop, tidied for a card: one paragraph, no stray line breaks inside a sentence.
export function tidyExcerptText(raw: string): string {
  return raw
    .replace(/-\n(?=[a-z])/g, '')
    .replace(/[ \t]*\n[ \t]*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

// Height of a text card, estimated from how much it says (a card is CARD_WIDTH wide, about 22 letters a line).
export function textCardHeight(text: string, kind: 'excerpt' | 'note' | 'heading', hasSource: boolean): number {
  const perLine = kind === 'heading' ? 14 : 22
  const lines = text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perLine)), 0)
  const lineH = kind === 'heading' ? 26 : 20
  const base = 24 + (hasSource ? 22 : 0)
  return Math.min(480, Math.max(kind === 'heading' ? 44 : 72, base + lines * lineH))
}

// ---- FingerDraw: freehand drawings on the canvas ----

const MAX_INK_POINTS = 300

// Fewer points for a long stroke: drops points closer than minDist to the one before, then thins evenly to the limit.
export function thinInk(points: number[], minDist = 2): number[] {
  if (points.length <= 4) return points.slice()
  const out: number[] = [points[0], points[1]]
  for (let i = 2; i < points.length - 2; i += 2) {
    if (Math.hypot(points[i] - out[out.length - 2], points[i + 1] - out[out.length - 1]) >= minDist) out.push(points[i], points[i + 1])
  }
  out.push(points[points.length - 2], points[points.length - 1])
  const n = out.length / 2
  if (n <= MAX_INK_POINTS) return out
  const keep: number[] = []
  for (let k = 0; k < MAX_INK_POINTS; k++) {
    const i = Math.round((k * (n - 1)) / (MAX_INK_POINTS - 1))
    keep.push(out[2 * i], out[2 * i + 1])
  }
  return keep
}

// A stroke in canvas coordinates becomes an entry: its box, and its points relative to the box's corner.
export function inkFields(points: number[]): { x: number; y: number; w: number; h: number; body: string } {
  const pts = thinInk(points)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i])
    minY = Math.min(minY, pts[i + 1]); maxY = Math.max(maxY, pts[i + 1])
  }
  const rel = pts.map((v, i) => Math.round((v - (i % 2 === 0 ? minX : minY)) * 10) / 10)
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY), body: JSON.stringify(rel) }
}

// The points of an ink entry in canvas coordinates; empty if the stored text is damaged.
export function inkPoints(e: Pick<Entry, 'x' | 'y' | 'body'>): number[] {
  try {
    const rel = JSON.parse(e.body) as unknown
    if (!Array.isArray(rel) || rel.length < 2 || rel.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return []
    return (rel as number[]).map((v, i) => v + (i % 2 === 0 ? e.x : e.y))
  } catch {
    return []
  }
}

// Whether a touch at (px, py) is within reach of the drawing.
export function inkNear(points: number[], px: number, py: number, reach: number): boolean {
  if (points.length === 2) return Math.hypot(points[0] - px, points[1] - py) <= reach
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i], ay = points[i + 1], bx = points[i + 2], by = points[i + 3]
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
    if (Math.hypot(ax + t * dx - px, ay + t * dy - py) <= reach) return true
  }
  return false
}

// ---- colours ----

// HSL (hue 0-360, saturation and lightness 0-100) to "#RRGGBB"
export function hslToHex(h: number, s: number, l: number): string {
  const sat = Math.min(100, Math.max(0, s)) / 100
  const lig = Math.min(100, Math.max(0, l)) / 100
  const hue = ((h % 360) + 360) % 360
  const k = (n: number) => (n + hue / 30) % 12
  const a = sat * Math.min(lig, 1 - lig)
  const f = (n: number) => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  const hex = (v: number) => Math.round(v * 255).toString(16).padStart(2, '0')
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`.toUpperCase()
}

// "#RRGGBB" to HSL; anything that is not a colour gives black.
export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return { h: 0, s: 0, l: 0 }
  const n = parseInt(m[1], 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l: Math.round(l * 100) }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h = (h * 60 + 360) % 360
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) }
}

// ---- remembering where a document was left ----

export type ViewSpot = { page: number; frac: number; s: number; xr: number }

// The camera of the PDF viewer (screen = (x, y) + s * layout) as a place that survives a change of pane width:
// the page at the top, how far down it, the zoom, and the sideways position as a share of the width.
export function packView(cam: { x: number; y: number; s: number }, tops: { top: number; height: number }[], viewW: number): ViewSpot | null {
  if (tops.length === 0 || viewW <= 0) return null
  const edge = -cam.y / cam.s
  let page = tops.findIndex((t) => edge < t.top + t.height)
  if (page < 0) page = tops.length - 1
  const t = tops[page]
  return { page, frac: Math.min(1, Math.max(0, (edge - t.top) / Math.max(1, t.height))), s: cam.s, xr: cam.x / viewW }
}

export function unpackView(spot: ViewSpot, tops: { top: number; height: number }[], viewW: number): { x: number; y: number; s: number } | null {
  const t = tops[spot.page]
  if (!t) return null
  return { x: spot.xr * viewW, y: -(t.top + spot.frac * t.height) * spot.s, s: spot.s }
}

// What is read back from storage may be damaged or from an older version: only a complete, sensible value is used.
export function parseSpot(raw: string | null): (ViewSpot & { layout: 'split' | 'pdf' | 'board'; strip: boolean; ws: boolean }) | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown>
    const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
    if (!num(v.page) || !num(v.frac) || !num(v.s) || !num(v.xr) || (v.page as number) < 0 || (v.s as number) <= 0) return null
    const layout = v.layout === 'pdf' || v.layout === 'board' ? v.layout : 'split'
    return { page: v.page as number, frac: v.frac as number, s: v.s as number, xr: v.xr as number, layout, strip: v.strip === true, ws: v.ws === true }
  } catch {
    return null
  }
}
