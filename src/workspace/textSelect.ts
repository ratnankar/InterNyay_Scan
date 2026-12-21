import { joinWords, nearestWord, orderWords, rangeBetween, type PickWord } from '@/ocr/select'
import { clamp01 } from '@/imaging/marks'
import type { OcrWord } from '@/ocr/types'
import type { Rect } from './types'

export type PageWords = { width: number; height: number; words: PickWord[] }

export function toPageWords(page: { width: number; height: number; words: OcrWord[] }): PageWords {
  return { width: page.width, height: page.height, words: orderWords(page.words.filter((w) => w.t.trim().length > 0 && w.w > 0 && w.h > 0)) }
}

function wordGap(w: PickWord, x: number, y: number): number {
  const dx = x < w.x ? w.x - x : x > w.x + w.w ? x - (w.x + w.w) : 0
  const dy = y < w.y ? w.y - y : y > w.y + w.h ? y - (w.y + w.h) : 0
  return Math.hypot(dx, dy)
}

export function wordNear(pw: PageWords, x: number, y: number, factor = 1.8): number {
  const i = nearestWord(pw.words, x, y)
  if (i < 0) return -1
  const w = pw.words[i]
  return wordGap(w, x, y) <= Math.max(8, w.h * factor) ? i : -1
}

type Band = { top: number; bottom: number }
type Run = { line: number; x1: number; x2: number; h: number }

const bandCache = new WeakMap<PageWords, Map<number, Band>>()

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (sorted.length - 1) * q
  const lo = Math.floor(at)
  const hi = Math.ceil(at)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo)
}

function bandsOf(pw: PageWords): Map<number, Band> {
  const known = bandCache.get(pw)
  if (known) return known
  const byLine = new Map<number, PickWord[]>()
  for (const w of pw.words) {
    const list = byLine.get(w.line)
    if (list) list.push(w)
    else byLine.set(w.line, [w])
  }
  const ids = [...byLine.keys()].sort((a, b) => a - b)
  const raw = ids.map((id) => {
    const list = byLine.get(id) ?? []
    const top = quantile(list.map((w) => w.y), 0.25)
    const bottom = Math.max(quantile(list.map((w) => w.y + w.h), 0.75), top + quantile(list.map((w) => w.h), 0.5))
    return { id, top, bottom }
  })
  const out = new Map<number, Band>()
  raw.forEach((b, i) => {
    const h = Math.max(1, b.bottom - b.top)
    const gapUp = i > 0 ? Math.max(0, b.top - raw[i - 1].bottom) : h
    const gapDown = i < raw.length - 1 ? Math.max(0, raw[i + 1].top - b.bottom) : h
    out.set(b.id, { top: b.top - Math.min(h * 0.2, gapUp / 2), bottom: b.bottom + Math.min(h * 0.2, gapDown / 2) })
  })
  bandCache.set(pw, out)
  return out
}

function runsOf(pw: PageWords, indices: number[]): Run[] {
  const byLine = new Map<number, PickWord[]>()
  for (const i of indices) {
    const w = pw.words[i]
    if (!w) continue
    const list = byLine.get(w.line)
    if (list) list.push(w)
    else byLine.set(w.line, [w])
  }
  const runs: Run[] = []
  for (const [line, list] of [...byLine.entries()].sort((p, q) => p[0] - q[0])) {
    list.sort((p, q) => p.x - q.x)
    let cur: Run | null = null
    for (const w of list) {
      if (cur && w.x - cur.x2 <= Math.max(cur.h, w.h) * 1.4) {
        cur.x2 = Math.max(cur.x2, w.x + w.w)
        cur.h = Math.max(cur.h, w.h)
      } else {
        if (cur) runs.push(cur)
        cur = { line, x1: w.x, x2: w.x + w.w, h: w.h }
      }
    }
    if (cur) runs.push(cur)
  }
  return runs
}

function runsToRects(pw: PageWords, runs: Run[]): Rect[] {
  const bands = bandsOf(pw)
  return runs.map((r) => {
    const band = bands.get(r.line) ?? { top: 0, bottom: r.h }
    const padX = r.h * 0.12
    const x = clamp01((r.x1 - padX) / pw.width)
    const y = clamp01(band.top / pw.height)
    return { x, y, w: clamp01((r.x2 + padX) / pw.width) - x, h: clamp01(band.bottom / pw.height) - y }
  })
}

export function selectionRects(pw: PageWords, a: number, b: number): Rect[] {
  if (pw.words.length === 0 || pw.width <= 0 || pw.height <= 0) return []
  const lo = Math.max(0, Math.min(a, b))
  const hi = Math.min(pw.words.length - 1, Math.max(a, b))
  return runsToRects(pw, runsOf(pw, rangeBetween(lo, hi)))
}

// The words that sit inside a dragged area (rect is 0..1 of the page). A word counts when its centre
// is inside, so a word the edge only grazes is left out. Used to turn an area pick into tight line boxes.
export function wordsInRect(pw: PageWords, rect: Rect): number[] {
  if (pw.width <= 0 || pw.height <= 0) return []
  const out: number[] = []
  for (let i = 0; i < pw.words.length; i++) {
    const w = pw.words[i]
    const cx = (w.x + w.w / 2) / pw.width
    const cy = (w.y + w.h / 2) / pw.height
    if (cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h) out.push(i)
  }
  return out
}

// Tight boxes for an area pick, or [] when there is no text in it (a picture).
export function areaRects(pw: PageWords, rect: Rect): Rect[] {
  const inside = wordsInRect(pw, rect)
  if (inside.length === 0) return []
  return runsToRects(pw, runsOf(pw, inside))
}

export function rectsBounds(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null
  const x1 = Math.min(...rects.map((r) => r.x))
  const y1 = Math.min(...rects.map((r) => r.y))
  const x2 = Math.max(...rects.map((r) => r.x + r.w))
  const y2 = Math.max(...rects.map((r) => r.y + r.h))
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

export function selectionText(pw: PageWords, a: number, b: number): string {
  return joinWords(pw.words, rangeBetween(Math.max(0, Math.min(a, b)), Math.min(pw.words.length - 1, Math.max(a, b))))
}

export function pointInRects(rects: Rect[], x: number, y: number): boolean {
  return rects.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)
}

// A level marker swipe over text is fitted to that line: centred on it, as tall as the letters, and out
// to whole words. `points` are normalized to the page. Returns null when the swipe is not along one line.
export function fitToText(points: number[], page: PageWords): { points: number[]; width: number } | null {
  const xs = points.filter((_, i) => i % 2 === 0).map((v) => v * page.width)
  const ys = points.filter((_, i) => i % 2 === 1).map((v) => v * page.height)
  if (xs.length < 2) return null
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  const y = ys.reduce((a, v) => a + v, 0) / ys.length
  const line = page.words.filter((w) => y >= w.y && y <= w.y + w.h && w.x < x1 && w.x + w.w > x0)
  if (line.length === 0) return null
  const h = line.map((w) => w.h).sort((a, b) => a - b)[Math.floor(line.length / 2)]
  if (Math.max(...ys) - Math.min(...ys) > h) return null
  const mid = line.reduce((a, w) => a + w.y + w.h / 2, 0) / line.length / page.height
  const left = Math.min(...line.map((w) => w.x))
  const right = Math.max(...line.map((w) => w.x + w.w))
  const inset = Math.min(h * 0.4, (right - left) / 2)
  return { points: [(left + inset) / page.width, mid, (right - inset) / page.width, mid], width: (h * 1.15) / Math.min(page.width, page.height) }
}
