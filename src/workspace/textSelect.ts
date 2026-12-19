import { joinWords, nearestWord, orderWords, rangeBetween, type PickWord } from '@/ocr/select'
import type { OcrWord } from '@/ocr/types'
import type { Rect } from './types'

export type PageWords = { width: number; height: number; words: PickWord[] }

export function toPageWords(page: { width: number; height: number; words: OcrWord[] }): PageWords {
  return { width: page.width, height: page.height, words: orderWords(page.words.filter((w) => w.t.trim().length > 0 && w.w > 0 && w.h > 0)) }
}

export function wordGap(w: PickWord, x: number, y: number): number {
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

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

type Run = { x1: number; y1: number; x2: number; y2: number; h: number }

// Hugs the words: one box per run of words on a line. A run breaks where the gap between two
// neighbouring words is wide (table columns, side-by-side text), so empty space is never painted.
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
  for (const [, list] of [...byLine.entries()].sort((p, q) => p[0] - q[0])) {
    list.sort((p, q) => p.x - q.x)
    let cur: Run | null = null
    for (const w of list) {
      if (cur && w.x - cur.x2 <= Math.max(cur.h, w.h) * 1.4) {
        cur.x2 = Math.max(cur.x2, w.x + w.w)
        cur.y1 = Math.min(cur.y1, w.y)
        cur.y2 = Math.max(cur.y2, w.y + w.h)
        cur.h = Math.max(cur.h, w.h)
      } else {
        if (cur) runs.push(cur)
        cur = { x1: w.x, y1: w.y, x2: w.x + w.w, y2: w.y + w.h, h: w.h }
      }
    }
    if (cur) runs.push(cur)
  }
  return runs
}

function runsToRects(pw: PageWords, runs: Run[]): Rect[] {
  return runs.map((l) => {
    const padX = l.h * 0.12
    const padY = l.h * 0.06
    const x = clamp01((l.x1 - padX) / pw.width)
    const y = clamp01((l.y1 - padY) / pw.height)
    return { x, y, w: clamp01((l.x2 + padX) / pw.width) - x, h: clamp01((l.y2 + padY) / pw.height) - y }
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
