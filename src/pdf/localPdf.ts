import { Directory, File, Paths } from 'expo-file-system'
import { router } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { Platform } from 'react-native'
import { kvGet, kvSet } from '@/db'
import { safeFileName } from '@/utils/format'
import { buildJpegPdf, type JpegPage } from './pdfWriter'

type PageFile = { uri: string; width: number; height: number }

// The page pictures go into the PDF exactly as they were rendered (see pdfWriter), so the PDF is as
// sharp as the picture and never goes through a print engine that could shrink or re-compress it.
export async function buildLocalPdf(pages: PageFile[], name: string): Promise<File> {
  if (pages.length === 0) throw new Error('There are no pages to export.')
  const jpegs: JpegPage[] = []
  for (const page of pages) {
    jpegs.push({ bytes: await new File(page.uri).bytes(), width: page.width, height: page.height })
  }
  const pdf = buildJpegPdf(jpegs)

  const dir = new Directory(Paths.cache, 'exports')
  if (!dir.exists) dir.create({ intermediates: true })
  const base = safeFileName(name)
  const target = new File(dir, base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`)
  if (target.exists) target.delete()
  target.create()
  target.write(pdf)
  return target
}

export async function sharePdf(file: File, title: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.')
  await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title })
}

export async function previewPdf(file: File): Promise<void> {
  if (Platform.OS === 'android') {
    router.push({ pathname: '/pdf', params: { uri: file.uri, name: file.name } })
    return
  }
  if (await File.canPreview(file)) {
    await file.preview()
    return
  }
  await sharePdf(file, file.name)
}

export function clearExports() {
  const dir = new Directory(Paths.cache, 'exports')
  if (dir.exists) dir.delete()
}

// ---- saving ----

const SAVE_DIR_KEY = 'saveDir'

export type Saved = { how: 'folder'; where: string; name: string } | { how: 'shared' } | { how: 'cancelled' }

async function savedFolder(): Promise<Directory | null> {
  try {
    const uri = await kvGet(SAVE_DIR_KEY)
    if (!uri) return null
    const dir = new Directory(uri)
    return dir.exists ? dir : null
  } catch {
    return null
  }
}

async function chooseFolder(): Promise<Directory | null> {
  try {
    const dir = await Directory.pickDirectoryAsync()
    void kvSet(SAVE_DIR_KEY, dir.uri)
    return dir
  } catch {
    return null
  }
}

// Writes the PDF into a folder on the phone and says where it went. Android asks for the folder once and
// remembers it ("Change folder" in the confirmation asks again); there is no permission to grant, the person
// picks the folder. iPhone has no such folder, so its share sheet ("Save to Files") is used.
export async function savePdfToPhone(file: File, forgetFolder = false): Promise<Saved> {
  if (Platform.OS !== 'android') {
    await sharePdf(file, file.name)
    return { how: 'shared' }
  }
  if (forgetFolder) void kvSet(SAVE_DIR_KEY, '')
  let dir = forgetFolder ? null : await savedFolder()
  if (!dir) dir = await chooseFolder()
  if (!dir) return { how: 'cancelled' }
  const bytes = await file.bytes()
  const write = (target: Directory) => {
    const stem = file.name.replace(/\.pdf$/i, '')
    // A name that is already taken gets a number, so an earlier copy is never overwritten.
    const taken = new Set(target.list().map((entry) => entry.name.toLowerCase()))
    let name = `${stem}.pdf`
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n}).pdf`
    const out = target.createFile(name, 'application/pdf')
    out.write(bytes)
    return { how: 'folder' as const, where: target.name, name }
  }
  try {
    return write(dir)
  } catch {
    // The folder may have been removed or its access taken back: choose again once.
    const again = await chooseFolder()
    if (!again) return { how: 'cancelled' }
    return write(again)
  }
}
