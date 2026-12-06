import type { OcrWord } from './types'

export type PickWord = OcrWord & { line: number }

// Puts recognised words into reading order (top to bottom, then left to right) and numbers the lines.
// Words whose vertical centre falls inside the current line's band belong to that line.
export function orderWords(words: OcrWord[]): PickWord[] {
  const sorted = [...words].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))
  const lines: OcrWord[][] = []
  let band: { cy: number; h: number } | null = null
  for (const w of sorted) {
    const cy = w.y + w.h / 2
    if (band && Math.abs(cy - band.cy) <= band.h * 0.6) {
      const line = lines[lines.length - 1]
      line.push(w)
      band = { cy: (band.cy * (line.length - 1) + cy) / line.length, h: Math.max(band.h, w.h) }
    } else {
      lines.push([w])
      band = { cy, h: w.h }
    }
  }
  const out: PickWord[] = []
  lines.forEach((line, i) => {
    for (const w of [...line].sort((a, b) => a.x - b.x)) out.push({ ...w, line: i })
  })
  return out
}

// Index of the word under a point (page pixels). `pad` widens every box so small words are easy to hit.
export function wordAt(words: PickWord[], x: number, y: number, pad = 0): number {
  let best = -1
  let bestDist = Infinity
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (x < w.x - pad || x > w.x + w.w + pad || y < w.y - pad || y > w.y + w.h + pad) continue
    const d = Math.hypot(x - (w.x + w.w / 2), y - (w.y + w.h / 2))
    if (d < bestDist) {
      best = i
      bestDist = d
    }
  }
  return best
}

export function rangeBetween(a: number, b: number): number[] {
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
}

// Joins the chosen words back into text: spaces inside a line, a line break between lines.
export function joinWords(words: PickWord[], chosen: Iterable<number>): string {
  const idx = [...new Set(chosen)].filter((i) => i >= 0 && i < words.length).sort((a, b) => a - b)
  let text = ''
  let last = -1
  for (const i of idx) {
    const w = words[i]
    if (last !== -1) text += w.line === last ? ' ' : '\n'
    text += w.t
    last = w.line
  }
  return text
}

// Closest word to a point (page pixels), even when the point is not on any word. Used while dragging
// a selection handle, so the handle always lands on some word.
export function nearestWord(words: PickWord[], x: number, y: number): number {
  let best = -1
  let bestDist = Infinity
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const dx = x < w.x ? w.x - x : x > w.x + w.w ? x - (w.x + w.w) : 0
    const dy = y < w.y ? w.y - y : y > w.y + w.h ? y - (w.y + w.h) : 0
    // Lines matter more than columns: moving up or down should change line before the word on it.
    const d = Math.hypot(dx, dy * 2)
    if (d < bestDist) {
      best = i
      bestDist = d
    }
  }
  return best
}

// First and last picked word, or null when nothing is picked.
export function selectionExtent(selected: Iterable<number>, count: number): { lo: number; hi: number } | null {
  let lo = Infinity
  let hi = -1
  for (const i of selected) {
    if (i < 0 || i >= count) continue
    if (i < lo) lo = i
    if (i > hi) hi = i
  }
  return hi < 0 ? null : { lo, hi }
}
