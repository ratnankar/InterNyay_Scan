import * as DocumentPicker from 'expo-document-picker'
import { documentBlobUrl } from '@/api/webDownload'
import { loadScript } from '@/utils/loadScript'

export type Shot = { uri: string; width: number; height: number }
export type ShotLoader = { ratio: number | null; load: () => Promise<Shot> }
export type PickedFile = { uri: string; name: string; pdf: boolean }

// PDF pages are drawn with pdf.js, loaded from a CDN the first time a PDF is opened.
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'
const MIN_EDGE = 2200
const MAX_EDGE = 3200

type PdfPage = {
  getViewport: (o: { scale: number }) => { width: number; height: number }
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }) => { promise: Promise<void> }
}
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage> }
type PdfJs = { GlobalWorkerOptions: { workerSrc: string }; getDocument: (o: { data: ArrayBuffer }) => { promise: Promise<PdfDoc> } }

async function pdfjs(): Promise<PdfJs> {
  await loadScript(PDFJS)
  const lib = (globalThis as unknown as { pdfjsLib?: PdfJs }).pdfjsLib
  if (!lib) throw new Error('The PDF reader did not start.')
  lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER
  return lib
}

function toBlobUrl(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(URL.createObjectURL(blob)) : reject(new Error('The page could not be drawn.'))),
      'image/jpeg',
      0.92,
    )
  })
}

function edgeFor(longest: number): number {
  return Math.min(MAX_EDGE, Math.max(MIN_EDGE, longest))
}

async function pdfPage(doc: PdfDoc, number: number): Promise<Shot> {
  const page = await doc.getPage(number)
  const base = page.getViewport({ scale: 1 })
  const scale = MIN_EDGE / Math.max(base.width, base.height)
  const viewport = page.getViewport({ scale: Math.min(4, Math.max(1, scale)) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('The page could not be drawn.')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport }).promise
  return { uri: await toBlobUrl(canvas), width: canvas.width, height: canvas.height }
}

async function imageShot(uri: string): Promise<Shot> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('The image could not be opened.'))
    el.src = uri
  })
  const longest = Math.max(img.naturalWidth, img.naturalHeight)
  const ratio = edgeFor(longest) / longest
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.naturalWidth * ratio)
  canvas.height = Math.round(img.naturalHeight * ratio)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('The image could not be drawn.')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return { uri: await toBlobUrl(canvas), width: canvas.width, height: canvas.height }
}

// Lets the person choose a PDF or a photo from their computer. Returns null when they back out.
export async function pickOcrFile(): Promise<PickedFile | null> {
  const picked = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false })
  if (picked.canceled || picked.assets.length === 0) return null
  const asset = picked.assets[0]
  const pdf = asset.mimeType === 'application/pdf' || asset.name.toLowerCase().endsWith('.pdf')
  return { uri: asset.uri, name: asset.name, pdf }
}

// Downloads a saved document with the person's sign-in and returns a link the browser can read.
export async function openDocument(doc: { id: string; name: string }): Promise<string> {
  return documentBlobUrl(doc)
}

// One loader per page. Pages are drawn only when they are opened.
export async function fileShots(uri: string, pdf: boolean): Promise<ShotLoader[]> {
  if (!pdf) return [{ ratio: null, load: () => imageShot(uri) }]
  const lib = await pdfjs()
  const data = await (await fetch(uri)).arrayBuffer()
  const doc = await lib.getDocument({ data }).promise
  return Array.from({ length: doc.numPages }, (_, i) => ({ ratio: null, load: () => pdfPage(doc, i + 1) }))
}
