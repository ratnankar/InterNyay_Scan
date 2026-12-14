import { Directory, File, Paths } from 'expo-file-system'
import { Alert } from 'react-native'
import { userMessage } from '@/utils/errors'
import { renderToFile } from '@/imaging/render'
import type { EditPage } from '@/pipeline/types'
import { success } from '@/utils/haptics'
import { queryClient } from '@/api/queryClient'
import type { Doc } from '@/api/types'
import { runUpload } from '@/upload/run'
import { enqueue } from '@/upload/pending'
import { newId } from '@/utils/format'
import { buildLocalPdf, previewPdf, sharePdf } from './localPdf'

// The InterNyay document a marked copy comes from. The copy is filed with the same case, client and type.
export type MarkOrigin = { docId?: string | null; caseId?: number | null; clientId?: number | null; type?: string | null }

function resolveOrigin(origin?: MarkOrigin): Pick<Doc, 'caseId' | 'clientId' | 'type'> | null {
  if (!origin) return null
  if (origin.docId && origin.caseId === undefined && origin.clientId === undefined) {
    const cached = queryClient.getQueryData<Doc[]>(['documents', 'all'])?.find((d) => d.id === origin.docId)
    if (cached) return cached
  }
  if (!origin.docId) return null
  return { caseId: origin.caseId ?? null, clientId: origin.clientId ?? null, type: origin.type ?? null }
}

export async function saveMarkedCopy(pages: EditPage[], name: string, origin?: MarkOrigin): Promise<void> {
  const target = resolveOrigin(origin)
  const copyName = `${(name || 'Document').replace(/\.pdf$/i, '').trim()} (marked)`
  let uploadId: string | null = null
  const work = new Directory(Paths.cache, 'markup-export')
  if (work.exists) work.delete()
  work.create({ intermediates: true })
  let pdf: File
  try {
    const files: { uri: string; width: number; height: number }[] = []
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i]
      files.push(await renderToFile(p, Math.max(p.width, p.height), 90, new File(work, `page-${i + 1}.jpg`)))
    }
    pdf = await buildLocalPdf(files, copyName)
    // A copy of an InterNyay document is also filed in InterNyay, so it is listed with the original.
    if (target) {
      uploadId = newId()
      await enqueue({
        id: uploadId,
        name: copyName,
        category: target.type ?? 'Other',
        clientId: target.clientId ?? null,
        clientName: null,
        caseId: target.caseId ?? null,
        caseTitle: null,
        pageUris: files.map((f) => f.uri),
        ocr: null,
        ocrStatus: 'NONE',
      })
    }
  } finally {
    if (work.exists) work.delete()
  }
  const saved = await keepCopy(pdf)
  let filed = false
  let uploadError: string | null = null
  if (uploadId) {
    try {
      await runUpload(uploadId)
      filed = true
    } catch (e) {
      uploadError = userMessage(e, 'The upload failed.')
    }
  }
  success()
  const note = filed
    ? 'Also added to InterNyay, just above the original.'
    : uploadError
      ? `Saved on this phone. It could not be added to InterNyay (${uploadError}). Retry from My Scans.`
      : ''
  Alert.alert('Saved', note ? `${saved.name}\n\n${note}` : saved.name, [
    { text: 'Open', onPress: () => void previewPdf(saved) },
    { text: 'Share', onPress: () => void sharePdf(saved, saved.name) },
    { text: 'OK', style: 'cancel' },
  ])
}

async function keepCopy(pdf: File): Promise<File> {
  const dir = new Directory(Paths.document, 'Marked')
  if (!dir.exists) dir.create({ intermediates: true })
  const stem = pdf.name.replace(/\.pdf$/i, '')
  const taken = new Set(dir.list().map((entry) => entry.name.toLowerCase()))
  let name = `${stem}.pdf`
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n}).pdf`
  const out = new File(dir, name)
  out.create()
  out.write(await pdf.bytes())
  return out
}
