import { loadScript } from '@/utils/loadScript'
import { devanagariRatio } from './structure'
import type { OcrLanguage, OcrPage, OcrWord } from './types'

const TESSERACT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
const MIN_WORD_CONFIDENCE = 30
const MIN_PARAGRAPH_CONFIDENCE = 40

type TessWord = { text: string; confidence?: number; bbox: { x0: number; y0: number; x1: number; y1: number } }
type TessParagraph = { text: string; confidence?: number }
type TessData = { text: string; words?: TessWord[]; paragraphs?: TessParagraph[] }
type TessWorker = {
  setParameters?: (params: Record<string, string>) => Promise<unknown>
  recognize: (image: string) => Promise<{ data: TessData }>
}
type TessGlobal = { createWorker: (langs: string) => Promise<TessWorker> }

const workers = new Map<string, Promise<TessWorker>>()

function languages(language: OcrLanguage): string {
  if (language === 'en') return 'eng'
  if (language === 'hi') return 'hin'
  return 'eng+hin'
}

function workerFor(langs: string): Promise<TessWorker> {
  const known = workers.get(langs)
  if (known) return known
  const created = (async () => {
    await loadScript(TESSERACT)
    const tesseract = (globalThis as unknown as { Tesseract?: TessGlobal }).Tesseract
    if (!tesseract) throw new Error('The text reader did not start.')
    const worker = await tesseract.createWorker(langs)
    try {
      await worker.setParameters?.({ preserve_interword_spaces: '1', user_defined_dpi: '300' })
    } catch {
      return worker
    }
    return worker
  })()
  workers.set(langs, created)
  created.catch(() => workers.delete(langs))
  return created
}

function cleanText(data: TessData): string {
  const paragraphs = (data.paragraphs ?? []).filter((p) => p.text.trim().length > 0)
  if (paragraphs.length === 0) return data.text.trim()
  const kept = paragraphs.filter((p) => p.confidence === undefined || p.confidence >= MIN_PARAGRAPH_CONFIDENCE)
  if (kept.length === 0) return data.text.trim()
  return kept.map((p) => p.text.trim()).join('\n\n')
}

export async function recognizeImage(uri: string, width: number, height: number, language: OcrLanguage): Promise<OcrPage> {
  const worker = await workerFor(languages(language))
  const { data } = await worker.recognize(uri)
  const words: OcrWord[] = []
  for (const w of data.words ?? []) {
    if (w.text.trim().length === 0) continue
    if (w.confidence !== undefined && w.confidence < MIN_WORD_CONFIDENCE) continue
    words.push({ t: w.text, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 })
  }
  return { width, height, words, text: cleanText(data) }
}

export function languageLabel(pages: OcrPage[], requested: OcrLanguage): string {
  if (requested !== 'auto') return requested
  const text = pages.map((p) => p.text).join(' ')
  return devanagariRatio(text) >= 0.08 ? 'hi' : 'en'
}
