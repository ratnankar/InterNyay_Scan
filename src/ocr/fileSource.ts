import * as DocumentPicker from 'expo-document-picker'
import * as ImageManipulator from 'expo-image-manipulator'
import PdfThumbnail from 'react-native-pdf-thumbnail'
import { downloadDocument } from '@/api/files'
import { WORKING_EDGE } from '@/constants'
import { toFileUri } from '@/utils/format'

export type Shot = { uri: string; width: number; height: number }
type PickedFile = { uri: string; name: string; pdf: boolean }

// Text is easier to read when letters are not tiny, and very large images use too much memory.
const MIN_EDGE = 2200

async function enlarge(uri: string): Promise<Shot> {
  const first = await ImageManipulator.manipulateAsync(toFileUri(uri), [], { compress: 1, format: ImageManipulator.SaveFormat.JPEG })
  const longest = Math.max(first.width, first.height)
  if (longest >= MIN_EDGE && longest <= WORKING_EDGE) return { uri: first.uri, width: first.width, height: first.height }
  const edge = longest < MIN_EDGE ? MIN_EDGE : WORKING_EDGE
  const resize = first.width >= first.height ? { width: edge } : { height: edge }
  const out = await ImageManipulator.manipulateAsync(first.uri, [{ resize }], { compress: 0.92, format: ImageManipulator.SaveFormat.JPEG })
  return { uri: out.uri, width: out.width, height: out.height }
}

// Lets the person choose a PDF or a photo from the phone. Returns null when they back out.
export async function pickOcrFile(): Promise<PickedFile | null> {
  const picked = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false })
  if (picked.canceled || picked.assets.length === 0) return null
  const asset = picked.assets[0]
  const pdf = asset.mimeType === 'application/pdf' || asset.name.toLowerCase().endsWith('.pdf')
  return { uri: asset.uri, name: asset.name, pdf }
}

// Downloads a saved document to the phone and returns where it is stored.
export async function openDocument(doc: { id: string; name: string }): Promise<string> {
  return (await downloadDocument(doc)).uri
}

// One loader per page. Pages are turned into images only when they are opened.
export async function fileShots(uri: string, pdf: boolean): Promise<(() => Promise<Shot>)[]> {
  if (!pdf) return [() => enlarge(uri)]
  const thumbs = await PdfThumbnail.generateAllPages(toFileUri(uri), { quality: 95, maxWidth: WORKING_EDGE, maxHeight: WORKING_EDGE })
  return thumbs.map((t) => () => enlarge(t.uri))
}
