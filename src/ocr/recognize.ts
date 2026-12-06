import TextRecognition, { TextRecognitionScript, type TextRecognitionResult } from '@react-native-ml-kit/text-recognition'
import { File } from 'expo-file-system'
import * as ImageManipulator from 'expo-image-manipulator'
import { toFileUri } from '@/utils/format'
import { betterTurn, needsTurnCheck, pickScript, resultScore, unturnResult, type RawBlock, type RawLine, type RawResult, type Turn } from './merge'
import { blocksToText, devanagariRatio } from './structure'
import type { OcrLanguage, OcrPage, OcrWord } from './types'

const TURNS: Turn[] = [90, 270, 180]

function toRaw(result: TextRecognitionResult): RawResult {
  const blocks: RawBlock[] = []
  for (const block of result.blocks) {
    const lines: RawLine[] = []
    for (const line of block.lines) {
      const elements: OcrWord[] = []
      for (const element of line.elements) {
        const f = element.frame
        if (!f || element.text.trim().length === 0) continue
        elements.push({ t: element.text, x: f.left, y: f.top, w: f.width, h: f.height })
      }
      let frame = line.frame ? { x: line.frame.left, y: line.frame.top, w: line.frame.width, h: line.frame.height } : null
      if (!frame && elements.length > 0) {
        const x1 = Math.min(...elements.map((e) => e.x))
        const y1 = Math.min(...elements.map((e) => e.y))
        const x2 = Math.max(...elements.map((e) => e.x + e.w))
        const y2 = Math.max(...elements.map((e) => e.y + e.h))
        frame = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
      }
      if (!frame) continue
      lines.push({ text: line.text, ...frame, elements })
    }
    if (lines.length > 0) blocks.push({ lines })
  }
  return { blocks }
}

function toPage(raw: RawResult, width: number, height: number): OcrPage {
  const words = raw.blocks.flatMap((b) => b.lines.flatMap((l) => l.elements))
  const text = blocksToText(raw.blocks.map((b) => ({ lines: b.lines.map((l) => ({ text: l.text, width: l.w })) })))
  return { width, height, words, text }
}

async function read(uri: string, script: TextRecognitionScript): Promise<RawResult> {
  return toRaw(await TextRecognition.recognize(uri, script))
}

async function readLanguage(uri: string, language: OcrLanguage): Promise<RawResult> {
  if (language === 'en') return read(uri, TextRecognitionScript.LATIN)
  if (language === 'hi') return read(uri, TextRecognitionScript.DEVANAGARI)
  const latin = await read(uri, TextRecognitionScript.LATIN)
  const deva = await read(uri, TextRecognitionScript.DEVANAGARI)
  return pickScript(latin, deva)
}

function dropTemp(uri: string) {
  try {
    const f = new File(uri)
    if (f.exists) f.delete()
  } catch {
    return
  }
}

async function readTurned(uri: string, language: OcrLanguage, first: RawResult): Promise<RawResult> {
  let best = first
  let bestScore = resultScore(first)
  for (const turn of TURNS) {
    const copy = await ImageManipulator.manipulateAsync(toFileUri(uri), [{ rotate: turn }], { compress: 0.95, format: ImageManipulator.SaveFormat.JPEG })
    try {
      const attempt = await readLanguage(copy.uri, language)
      const score = resultScore(attempt)
      if (!betterTurn(bestScore, score)) continue
      const originalWidth = turn === 180 ? copy.width : copy.height
      const originalHeight = turn === 180 ? copy.height : copy.width
      best = unturnResult(attempt, turn, originalWidth, originalHeight)
      bestScore = score
      break
    } finally {
      dropTemp(copy.uri)
    }
  }
  return best
}

export async function recognizeImage(uri: string, width: number, height: number, language: OcrLanguage): Promise<OcrPage> {
  let raw = await readLanguage(uri, language)
  if (needsTurnCheck(raw)) {
    try {
      raw = await readTurned(uri, language, raw)
    } catch {
      return toPage(raw, width, height)
    }
  }
  return toPage(raw, width, height)
}

export function languageLabel(pages: OcrPage[], requested: OcrLanguage): string {
  if (requested !== 'auto') return requested
  const text = pages.map((p) => p.text).join(' ')
  return devanagariRatio(text) >= 0.08 ? 'hi' : 'en'
}
