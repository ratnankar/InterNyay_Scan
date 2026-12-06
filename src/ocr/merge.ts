import type { OcrWord } from './types'

export type RawLine = { text: string; x: number; y: number; w: number; h: number; elements: OcrWord[] }
export type RawBlock = { lines: RawLine[] }
export type RawResult = { blocks: RawBlock[] }

export type Turn = 90 | 180 | 270

const LETTER = /\p{L}/u
const MARK = /\p{M}/u
const LATIN_LETTER = /[A-Za-z]/
const VOWEL = /[aeiouAEIOU]/

function isDevanagari(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return code >= 0x0900 && code <= 0x097f
}

function tokenScore(token: string): number {
  const core = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, '')
  if (core.length < 2) return 0
  let latin = 0
  let deva = 0
  let digits = 0
  let other = 0
  for (const ch of core) {
    if (LATIN_LETTER.test(ch)) latin++
    else if (isDevanagari(ch) && (LETTER.test(ch) || MARK.test(ch) || /\p{N}/u.test(ch))) deva++
    else if (/\p{N}/u.test(ch)) digits++
    else other++
  }
  if (other > 0) return 0
  if (latin > 0 && deva > 0) return 0
  if (deva > 0) return LETTER.test(core[0]) || /\p{N}/u.test(core[0]) ? core.length : 0
  if (latin > 0) {
    if (VOWEL.test(core) || digits > 0 || core === core.toUpperCase()) return core.length
    return core.length >= 5 ? core.length * 0.5 : 0
  }
  return digits >= 2 ? digits : 0
}

export function readableChars(text: string): number {
  let total = 0
  for (const token of text.split(/\s+/)) if (token.length > 0) total += tokenScore(token)
  return total
}

export function resultText(raw: RawResult): string {
  return raw.blocks.map((b) => b.lines.map((l) => l.text).join('\n')).join('\n')
}

export function resultScore(raw: RawResult): number {
  return readableChars(resultText(raw))
}

function lineScore(line: RawLine): number {
  return readableChars(line.text)
}

function overlaps(a: RawLine, b: RawLine): boolean {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.w, b.x + b.w)
  const y2 = Math.min(a.y + a.h, b.y + b.h)
  if (x2 <= x1 || y2 <= y1) return false
  const inter = (x2 - x1) * (y2 - y1)
  const smaller = Math.min(a.w * a.h, b.w * b.h)
  return smaller > 0 && inter / smaller > 0.45
}

type Candidate = { line: RawLine; source: number; block: number; score: number }

export function mergeResults(results: RawResult[]): RawResult {
  const candidates: Candidate[] = []
  results.forEach((result, source) => {
    result.blocks.forEach((block, b) => {
      for (const line of block.lines) {
        if (line.text.trim().length === 0) continue
        candidates.push({ line, source, block: b, score: lineScore(line) })
      }
    })
  })
  candidates.sort((a, b) => b.score - a.score || a.source - b.source)
  const accepted: Candidate[] = []
  for (const c of candidates) {
    if (c.score <= 0 && accepted.length > 0) continue
    if (accepted.some((a) => overlaps(a.line, c.line))) continue
    accepted.push(c)
  }
  const grouped = new Map<string, RawLine[]>()
  for (const c of accepted) {
    const key = `${c.source}:${c.block}`
    const list = grouped.get(key)
    if (list) list.push(c.line)
    else grouped.set(key, [c.line])
  }
  const blocks: RawBlock[] = []
  for (const lines of grouped.values()) {
    lines.sort((a, b) => a.y - b.y || a.x - b.x)
    blocks.push({ lines })
  }
  blocks.sort((a, b) => a.lines[0].y - b.lines[0].y || a.lines[0].x - b.lines[0].x)
  return { blocks }
}

export function pickScript(latin: RawResult, deva: RawResult): RawResult {
  const latinScore = resultScore(latin)
  const devaScore = resultScore(deva)
  if (latinScore === 0 && devaScore === 0) return latin.blocks.length >= deva.blocks.length ? latin : deva
  if (devaScore === 0) return latin
  if (latinScore === 0) return deva
  return mergeResults([latin, deva])
}

export function needsTurnCheck(raw: RawResult): boolean {
  const text = resultText(raw)
  const tokens = text.split(/\s+/).filter((t) => t.length > 0)
  return tokens.length >= 3 && readableChars(text) < 60
}

export function betterTurn(current: number, candidate: number): boolean {
  return candidate >= Math.max(60, current * 2)
}

export function unturnRect(rect: { x: number; y: number; w: number; h: number }, turn: Turn, width: number, height: number): { x: number; y: number; w: number; h: number } {
  if (turn === 180) return { x: width - (rect.x + rect.w), y: height - (rect.y + rect.h), w: rect.w, h: rect.h }
  if (turn === 90) return { x: rect.y, y: height - (rect.x + rect.w), w: rect.h, h: rect.w }
  return { x: width - (rect.y + rect.h), y: rect.x, w: rect.h, h: rect.w }
}

export function unturnResult(raw: RawResult, turn: Turn, width: number, height: number): RawResult {
  return {
    blocks: raw.blocks.map((block) => ({
      lines: block.lines.map((line) => ({
        ...line,
        ...unturnRect(line, turn, width, height),
        elements: line.elements.map((e) => ({ ...e, ...unturnRect(e, turn, width, height) })),
      })),
    })),
  }
}
