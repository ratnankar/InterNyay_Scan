import type { OcrWord } from '@/ocr/types'

export function packWords(width: number, height: number, words: OcrWord[]): string {
  const r = (n: number) => Math.round(n * 10) / 10
  return JSON.stringify({ v: 1, w: width, h: height, k: words.map((x) => [x.t, r(x.x), r(x.y), r(x.w), r(x.h)]) })
}

export function unpackWords(raw: string | null, width: number, height: number): OcrWord[] | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as { v?: number; w?: number; h?: number; k?: unknown }
    if (v.v !== 1 || !Array.isArray(v.k)) return null
    if (Math.abs((v.w ?? 0) - width) > 1 || Math.abs((v.h ?? 0) - height) > 1) return null
    const out: OcrWord[] = []
    for (const row of v.k) {
      if (!Array.isArray(row) || row.length !== 5 || typeof row[0] !== 'string') return null
      const [t, x, y, w, h] = row as [string, number, number, number, number]
      if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
      out.push({ t, x, y, w, h })
    }
    return out
  } catch {
    return null
  }
}
