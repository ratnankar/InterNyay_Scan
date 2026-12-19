import { CARD_WIDTH, type Entry, type Rect, type Workspace } from './types'

const GAP = 16
const MARGIN = 24

export function normRect(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

export function isUsableRect(r: Rect, pageW: number, pageH: number, minPx = 14): boolean {
  return r.w * pageW >= minPx && r.h * pageH >= minPx
}

export function cropBox(r: Rect, imgW: number, imgH: number): { originX: number; originY: number; width: number; height: number } {
  const originX = Math.max(0, Math.min(imgW - 1, Math.floor(r.x * imgW)))
  const originY = Math.max(0, Math.min(imgH - 1, Math.floor(r.y * imgH)))
  const width = Math.max(1, Math.min(imgW - originX, Math.ceil(r.w * imgW)))
  const height = Math.max(1, Math.min(imgH - originY, Math.ceil(r.h * imgH)))
  return { originX, originY, width, height }
}

export function cardHeightFor(cropW: number, cropH: number): number {
  const h = (CARD_WIDTH * cropH) / Math.max(1, cropW)
  return Math.round(Math.min(360, Math.max(64, h)))
}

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

export function pickWorkspace(list: Workspace[], caseId: number | null): Workspace | null {
  const live = list.filter((w) => !w.deleted).sort((a, b) => b.updatedAt - a.updatedAt)
  if (caseId != null) {
    const hit = live.find((w) => w.caseId === caseId)
    if (hit) return hit
  }
  return caseId == null ? (live[0] ?? null) : null
}

export function tidyExcerptText(raw: string): string {
  return raw
    .replace(/-\n(?=[a-z])/g, '')
    .replace(/[ \t]*\n[ \t]*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function textCardHeight(text: string, kind: 'excerpt' | 'note' | 'heading', hasSource: boolean): number {
  const perLine = kind === 'heading' ? 14 : 22
  const lines = text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perLine)), 0)
  const lineH = kind === 'heading' ? 26 : 20
  const base = 24 + (hasSource ? 22 : 0)
  return Math.min(480, Math.max(kind === 'heading' ? 44 : 72, base + lines * lineH))
}

const MAX_INK_POINTS = 300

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

export function inkPoints(e: Pick<Entry, 'x' | 'y' | 'body'>): number[] {
  try {
    const rel = JSON.parse(e.body) as unknown
    if (!Array.isArray(rel) || rel.length < 2 || rel.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return []
    return (rel as number[]).map((v, i) => v + (i % 2 === 0 ? e.x : e.y))
  } catch {
    return []
  }
}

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

export type ViewSpot = { page: number; frac: number; s: number; xr: number }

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

export function hsvToHex(h: number, s: number, v: number): string {
  const sat = Math.min(100, Math.max(0, s)) / 100
  const val = Math.min(100, Math.max(0, v)) / 100
  const hue = (((h % 360) + 360) % 360) / 60
  const c = val * sat
  const x = c * (1 - Math.abs((hue % 2) - 1))
  const m = val - c
  const [r, g, b] = hue < 1 ? [c, x, 0] : hue < 2 ? [x, c, 0] : hue < 3 ? [0, c, x] : hue < 4 ? [0, x, c] : hue < 5 ? [x, 0, c] : [c, 0, x]
  const hex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase()
}

export function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return { h: 0, s: 0, v: 0 }
  const n = parseInt(m[1], 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d !== 0) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: Math.round(((h * 60) % 360 + 360) % 360), s: Math.round((max === 0 ? 0 : d / max) * 100), v: Math.round(max * 100) }
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

export function normalizeHex(value: string): string | null {
  const raw = value.trim().replace(/^#/, '')
  const full = /^[0-9a-f]{3}$/i.test(raw) ? raw.split('').map((c) => c + c).join('') : raw
  return /^[0-9a-f]{6}$/i.test(full) ? `#${full.toUpperCase()}` : null
}

export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return '#0A1628'
  const n = parseInt(m[1], 16)
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return lum > 0.58 ? '#0A1628' : '#FFFFFF'
}

export type SourceFocus = { page: number; rect: Rect | null }

export function focusParam(entry: Pick<Entry, 'page' | 'rx' | 'ry' | 'rw' | 'rh'>): string {
  const page = Math.max(1, entry.page ?? 1)
  if (entry.rx == null || entry.ry == null || entry.rw == null || entry.rh == null) return String(page)
  return [page, entry.rx, entry.ry, entry.rw, entry.rh].map((v) => (Number.isInteger(v) ? String(v) : v.toFixed(4))).join(':')
}

export function parseFocus(raw: string | null | undefined): SourceFocus | null {
  if (!raw) return null
  const parts = raw.split(':').map(Number)
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) return null
  const page = Math.floor(parts[0])
  if (page < 1) return null
  if (parts.length < 5) return { page: page - 1, rect: null }
  const clamp = (n: number) => Math.min(1, Math.max(0, n))
  const x = clamp(parts[1])
  const y = clamp(parts[2])
  const w = Math.min(1 - x, Math.max(0, parts[3]))
  const h = Math.min(1 - y, Math.max(0, parts[4]))
  if (w <= 0 || h <= 0) return { page: page - 1, rect: null }
  return { page: page - 1, rect: { x, y, w, h } }
}

export type PageSlot = { top: number; height: number }

export function focusView(
  focus: SourceFocus,
  tops: PageSlot[],
  view: { w: number; h: number },
  layout: { pageWidth: number; gutter: number },
  current: { x: number; y: number; s: number },
  maxZoom = 2.5,
): { x: number; y: number; s: number } | null {
  const slot = tops[focus.page]
  if (!slot || view.w <= 0 || view.h <= 0) return null
  const innerH = slot.height - 2
  if (!focus.rect) return { x: current.x, y: -slot.top * current.s + 8 * current.s, s: current.s }
  const r = focus.rect
  const rw = Math.max(1, r.w * layout.pageWidth)
  const rh = Math.max(1, r.h * innerH)
  const fit = Math.min((view.w * 0.86) / rw, (view.h * 0.5) / rh)
  const s = Math.min(maxZoom, Math.max(current.s, Math.min(fit, maxZoom)))
  const cx = layout.gutter + (r.x + r.w / 2) * layout.pageWidth
  const cy = slot.top + 1 + (r.y + r.h / 2) * innerH
  return { x: view.w / 2 - cx * s, y: view.h * 0.42 - cy * s, s }
}

export function linkCurve(a: { x: number; y: number }, b: { x: number; y: number }): { c1: { x: number; y: number }; c2: { x: number; y: number }; mid: { x: number; y: number } } {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const horizontal = Math.abs(dx) >= Math.abs(dy)
  const pull = Math.min(90, Math.hypot(dx, dy) * 0.35)
  const c1 = horizontal ? { x: a.x + Math.sign(dx || 1) * pull, y: a.y } : { x: a.x, y: a.y + Math.sign(dy || 1) * pull }
  const c2 = horizontal ? { x: b.x - Math.sign(dx || 1) * pull, y: b.y } : { x: b.x, y: b.y - Math.sign(dy || 1) * pull }
  const t = 0.5
  const u = 1 - t
  const mid = {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  }
  return { c1, c2, mid }
}

export function contentBounds(entries: Entry[], workspaceId: string): Rect | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const e of entries) {
    if (e.deleted || e.workspaceId !== workspaceId || e.kind === 'link') continue
    if (e.kind === 'ink') {
      if (e.fromId) continue
      const pts = inkPoints(e)
      for (let i = 0; i + 1 < pts.length; i += 2) {
        minX = Math.min(minX, pts[i])
        maxX = Math.max(maxX, pts[i])
        minY = Math.min(minY, pts[i + 1])
        maxY = Math.max(maxY, pts[i + 1])
      }
      continue
    }
    minX = Math.min(minX, e.x)
    minY = Math.min(minY, e.y)
    maxX = Math.max(maxX, e.x + e.w)
    maxY = Math.max(maxY, e.y + e.h)
  }
  if (!Number.isFinite(minX)) return null
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

export function fitCamera(bounds: Rect, view: { w: number; h: number }, minZoom: number, maxZoom: number, pad = 24): { x: number; y: number; s: number } {
  const s = Math.min(maxZoom, Math.max(minZoom, Math.min((view.w - pad * 2) / Math.max(1, bounds.w), (view.h - pad * 2) / Math.max(1, bounds.h))))
  return { s, x: view.w / 2 - (bounds.x + bounds.w / 2) * s, y: view.h / 2 - (bounds.y + bounds.h / 2) * s }
}

export function centerCamera(rect: Rect, view: { w: number; h: number }, s: number): { x: number; y: number; s: number } {
  return { s, x: view.w / 2 - (rect.x + rect.w / 2) * s, y: view.h / 2 - (rect.y + rect.h / 2) * s }
}

export function clampCardSize(w: number, h: number, kind: Entry['kind']): { w: number; h: number } {
  const minH = kind === 'heading' ? 36 : 56
  return { w: Math.round(Math.min(520, Math.max(110, w))), h: Math.round(Math.min(720, Math.max(minH, h))) }
}

export function sourceMarks(entries: Entry[], workspaceId: string, docId: string | null, docName: string | null, page: number): { id: string; rect: Rect; color: string | null }[] {
  const out: { id: string; rect: Rect; color: string | null }[] = []
  for (const e of entries) {
    if (e.deleted || e.workspaceId !== workspaceId || e.kind !== 'excerpt' || e.page !== page + 1) continue
    if (e.rx == null || e.ry == null || e.rw == null || e.rh == null) continue
    const same = e.docId ? e.docId === docId : !!docName && e.docName === docName
    if (!same) continue
    out.push({ id: e.id, rect: { x: e.rx, y: e.ry, w: e.rw, h: e.rh }, color: e.color })
  }
  return out
}

export function allSourceMarks(entries: Entry[], workspaceId: string, docId: string | null, docName: string | null): { id: string; page: number; rect: Rect }[] {
  const out: { id: string; page: number; rect: Rect }[] = []
  for (const e of entries) {
    if (e.deleted || e.workspaceId !== workspaceId || e.kind !== 'excerpt' || !e.page) continue
    if (e.rx == null || e.ry == null || e.rw == null || e.rh == null) continue
    const same = e.docId ? e.docId === docId : !!docName && e.docName === docName
    if (!same) continue
    out.push({ id: e.id, page: e.page - 1, rect: { x: e.rx, y: e.ry, w: e.rw, h: e.rh } })
  }
  return out
}

export function markAt(marks: { id: string; rect: Rect }[], x: number, y: number): string | null {
  let best: { id: string; area: number } | null = null
  for (const m of marks) {
    if (x < m.rect.x || x > m.rect.x + m.rect.w || y < m.rect.y || y > m.rect.y + m.rect.h) continue
    const area = m.rect.w * m.rect.h
    if (!best || area < best.area) best = { id: m.id, area }
  }
  return best ? best.id : null
}
