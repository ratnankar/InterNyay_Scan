import type { OcrPage } from './types'

export function scalePage(page: OcrPage, width: number, height: number): OcrPage {
  if (page.width === width && page.height === height) return page
  const sx = width / Math.max(1, page.width)
  const sy = height / Math.max(1, page.height)
  return {
    width,
    height,
    text: page.text,
    words: page.words.map((w) => ({ t: w.t, x: w.x * sx, y: w.y * sy, w: w.w * sx, h: w.h * sy })),
  }
}
