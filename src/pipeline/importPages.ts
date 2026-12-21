import { Directory, File, Paths } from 'expo-file-system'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import { ImageManipulator, SaveFormat, type ImageResult } from 'expo-image-manipulator'
import PdfThumbnail from 'react-native-pdf-thumbnail'
import { WORKING_EDGE } from '@/constants'
import { shareToRect, type CropShare, type Quad } from '@/imaging/geometry'
import { reconcileQuad } from '@/imaging/live'
import { detectQuad, forgetImage, rememberQuad } from '@/imaging/render'
import { newId, toFileUri } from '@/utils/format'
import type { EditPage } from './types'

export function draftsRoot(): Directory {
  const dir = new Directory(Paths.cache, 'drafts')
  if (!dir.exists) dir.create({ intermediates: true })
  return dir
}

export function draftDir(sessionId: string): Directory {
  const dir = new Directory(draftsRoot(), sessionId)
  if (!dir.exists) dir.create({ intermediates: true })
  return dir
}

// Decodes the photo already shrunk to the working size, so the full picture is never held in memory or written
// out again, with its EXIF rotation applied, cuts out the crop box if one is given (still in memory) and saves
// the result as a JPEG. A photo that is smaller than the working size keeps its size and is saved at full quality.
async function workingCopy(uri: string, crop: CropShare | null): Promise<ImageResult> {
  const context = ImageManipulator.manipulate(toFileUri(uri), { maxWidth: WORKING_EDGE, maxHeight: WORKING_EDGE })
  const owned: { release(): void }[] = [context]
  try {
    const whole = await context.renderAsync()
    owned.push(whole)
    const shrunk = Math.max(whole.width, whole.height) >= WORKING_EDGE
    let result = whole
    if (crop) {
      const cutter = ImageManipulator.manipulate(whole)
      owned.push(cutter)
      cutter.crop(shareToRect(crop, whole.width, whole.height))
      result = await cutter.renderAsync()
      owned.push(result)
    }
    return await result.saveAsync({ compress: shrunk ? 0.92 : 1, format: SaveFormat.JPEG })
  } finally {
    for (const item of owned) item.release()
  }
}

async function normalize(uri: string, sessionId: string, autoCrop: boolean, crop: CropShare | null = null, hint: Quad | null = null): Promise<EditPage> {
  const work = await workingCopy(uri, crop)

  // The page edges are looked for on the working copy while it is copied into the draft.
  const detecting: Promise<Quad | null> = autoCrop
    ? detectQuad(work.uri, { width: work.width, height: work.height }).catch(() => null)
    : Promise.resolve(null)

  const id = newId()
  const target = new File(draftDir(sessionId), `src-${id}.jpg`)
  let quad: Quad | null = null
  try {
    await new File(work.uri).copy(target)
    quad = await detecting
    if (autoCrop) quad = reconcileQuad(quad, hint, work.width, work.height)
  } finally {
    removeTempFile(work.uri)
  }

  if (autoCrop) {
    forgetImage(target.uri)
    rememberQuad(target.uri, quad)
  }

  return {
    id,
    sourceUri: target.uri,
    width: work.width,
    height: work.height,
    quad,
    rotation: 0,
    filter: 'auto',
    brightness: 0,
    contrast: 0,
    pageSize: 'auto',
    strokes: [],
    texts: [],
    rev: 0,
  }
}

function removeTempFile(uri: string) {
  try {
    const f = new File(toFileUri(uri))
    if (f.exists) f.delete()
  } catch {
    return
  }
}

// `seen` is the page outline the live camera showed (0..1 of the photo), used when the photo's own search finds
// nothing or something quite different.
export async function pageFromPhoto(uri: string, sessionId: string, crop: CropShare | null, detect = true, seen: Quad | null = null): Promise<EditPage> {
  // A cropped shot (ID card) has its box fixed, so no page is looked for.
  const page = await normalize(uri, sessionId, detect && !crop, crop, seen)
  removeTempFile(uri)
  return page
}

export async function importFromGallery(sessionId: string, max: number): Promise<EditPage[]> {
  if (max <= 0) return []
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: max,
    quality: 1,
    exif: false,
  })
  if (result.canceled) return []
  const pages: EditPage[] = new Array(result.assets.length)
  let next = 0
  const worker = async () => {
    while (next < result.assets.length) {
      const at = next++
      pages[at] = await normalize(result.assets[at].uri, sessionId, true)
    }
  }
  await Promise.all([worker(), worker()])
  return pages
}

// Pages from the phone's own scanner arrive cropped and straightened, so they are kept whole with no page search.
export async function importFromScanner(uris: string[], sessionId: string): Promise<EditPage[]> {
  const pages: EditPage[] = []
  try {
    for (const uri of uris) pages.push(await normalize(uri, sessionId, false))
  } finally {
    uris.forEach(removeTempFile)
  }
  return pages
}

export async function importFromPdf(sessionId: string, max: number): Promise<EditPage[]> {
  if (max <= 0) return []
  const picked = await DocumentPicker.getDocumentAsync({
    type: 'application/pdf',
    copyToCacheDirectory: true,
    multiple: false,
  })
  if (picked.canceled || picked.assets.length === 0) return []
  const asset = picked.assets[0]
  const thumbs = await PdfThumbnail.generateAllPages(asset.uri, { quality: 95, maxWidth: WORKING_EDGE, maxHeight: WORKING_EDGE })
  const pages: EditPage[] = []
  for (const thumb of thumbs.slice(0, max)) {
    pages.push(await normalize(thumb.uri, sessionId, false))
  }
  // Pages past the limit were drawn too, so every drawn page is removed.
  thumbs.forEach((thumb) => removeTempFile(thumb.uri))
  removeTempFile(asset.uri)
  return pages
}

export function deleteDraftDir(sessionId: string) {
  const dir = new Directory(draftsRoot(), sessionId)
  if (dir.exists) dir.delete()
}

export function clearAllDrafts() {
  const dir = new Directory(Paths.cache, 'drafts')
  if (dir.exists) dir.delete()
}
