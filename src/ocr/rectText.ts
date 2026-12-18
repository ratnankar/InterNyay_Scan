import { orderWords, type PickWord } from './select'
import type { OcrWord } from './types'

type PxRect = { x: number; y: number; w: number; h: number }

// Words the selection touches. A word cut through by the edge of the selection still counts, whole,
// so the text never starts or ends in the middle of a word ("ne" instead of "Time").
export function wordsInRect(words: OcrWord[], rect: PxRect, minShare = 0.25): OcrWord[] {
  return words.filter((w) => {
    const ix = Math.min(rect.x + rect.w, w.x + w.w) - Math.max(rect.x, w.x)
    const iy = Math.min(rect.y + rect.h, w.y + w.h) - Math.max(rect.y, w.y)
    if (ix <= 0 || iy <= 0) return false
    return (ix * iy) / Math.max(1, w.w * w.h) >= minShare
  })
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  return s.length === 0 ? 0 : s[Math.floor(s.length / 2)]
}

// Text of the selection in reading order, one row at a time. Rows that look like a table (wide gaps
// between cells) keep their line breaks and get " | " between cells; ordinary text is joined into a paragraph.
export function rectText(words: OcrWord[], rect: PxRect): string {
  const picked = orderWords(wordsInRect(words, rect))
  if (picked.length === 0) return ''
  const rows: PickWord[][] = []
  for (const w of picked) {
    const row = rows[rows.length - 1]
    if (row && row[0].line === w.line) row.push(w)
    else rows.push([w])
  }
  const gap = median(picked.map((w) => w.h)) * 1.8
  const cells = (row: PickWord[]) => {
    const out: string[][] = [[row[0].t]]
    for (let i = 1; i < row.length; i++) {
      const space = row[i].x - (row[i - 1].x + row[i - 1].w)
      if (space > gap) out.push([row[i].t])
      else out[out.length - 1].push(row[i].t)
    }
    return out.map((c) => c.join(' '))
  }
  const split = rows.map(cells)
  const tabular = rows.length >= 3 && split.filter((c) => c.length >= 2).length >= Math.ceil(rows.length / 2)
  if (tabular) return split.map((c) => c.join(' | ')).join('\n')
  return split
    .map((c) => c.join(' '))
    .join(' ')
    .replace(/-\s(?=[a-z])/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}
