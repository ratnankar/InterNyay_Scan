import { kvGet, kvSet } from '@/db'
import type { OcrWord } from '@/ocr/types'
import { packWords, unpackWords } from './wordPack'

// The words found on a page are kept on the phone, so reopening a document lets you select text at once
// instead of waiting for the page to be read again.

const key = (docId: string, index: number) => `ws_words_${docId}_${index}`

export async function loadWords(docId: string, index: number, width: number, height: number): Promise<OcrWord[] | null> {
  try {
    return unpackWords(await kvGet(key(docId, index)), width, height)
  } catch {
    return null
  }
}

export async function saveWords(docId: string, index: number, width: number, height: number, words: OcrWord[]): Promise<void> {
  try {
    await kvSet(key(docId, index), packWords(width, height, words))
  } catch {
    // A cache that cannot be written only means the page is read again next time.
  }
}
