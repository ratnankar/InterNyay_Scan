import { Directory, File, Paths } from 'expo-file-system'
import { router } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { Platform } from 'react-native'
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

// The InterNyay document the file belongs to, so marking up in the viewer can file the copy beside it.
export type DocOrigin = { id: string; name: string; caseId?: number | null; clientId?: number | null; type?: string | null }

export async function previewPdf(file: File, doc?: DocOrigin): Promise<void> {
  if (Platform.OS === 'android') {
    router.push({
      pathname: '/pdf',
      params: doc
        ? { uri: file.uri, name: doc.name, docId: doc.id, caseId: doc.caseId != null ? String(doc.caseId) : '', clientId: doc.clientId != null ? String(doc.clientId) : '', docType: doc.type ?? '' }
        : { uri: file.uri, name: file.name },
    })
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
