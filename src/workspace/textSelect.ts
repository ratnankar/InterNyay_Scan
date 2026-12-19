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

export function selectionRects(pw: PageWords, a: number, b: number): Rect[] {
  if (pw.words.length === 0 || pw.width <= 0 || pw.height <= 0) return []
  const lo = Math.max(0, Math.min(a, b))
  const hi = Math.min(pw.words.length - 1, Math.max(a, b))
  const byLine = new Map<number, { x1: number; y1: number; x2: number; y2: number; h: number }>()
  for (const i of rangeBetween(lo, hi)) {
    const w = pw.words[i]
    if (!w) continue
    const cur = byLine.get(w.line)
    if (!cur) byLine.set(w.line, { x1: w.x, y1: w.y, x2: w.x + w.w, y2: w.y + w.h, h: w.h })
    else {
      cur.x1 = Math.min(cur.x1, w.x)
      cur.y1 = Math.min(cur.y1, w.y)
      cur.x2 = Math.max(cur.x2, w.x + w.w)
      cur.y2 = Math.max(cur.y2, w.y + w.h)
      cur.h = Math.max(cur.h, w.h)
    }
  }
  const clamp = (n: number) => Math.min(1, Math.max(0, n))
  return [...byLine.entries()]
    .sort((p, q) => p[0] - q[0])
    .map(([, l]) => {
      const padX = l.h * 0.18
      const padY = l.h * 0.1
      const x = clamp((l.x1 - padX) / pw.width)
      const y = clamp((l.y1 - padY) / pw.height)
      return { x, y, w: clamp((l.x2 + padX) / pw.width) - x, h: clamp((l.y2 + padY) / pw.height) - y }
    })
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
