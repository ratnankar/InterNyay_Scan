import { Directory, File, Paths } from 'expo-file-system'
import { Alert } from 'react-native'
import { renderToFile } from '@/imaging/render'
import type { EditPage } from '@/pipeline/types'
import { success } from '@/utils/haptics'
import { buildLocalPdf, previewPdf, sharePdf } from './localPdf'

export async function saveMarkedCopy(pages: EditPage[], name: string): Promise<void> {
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
    pdf = await buildLocalPdf(files, `${name || 'Document'} (marked)`)
  } finally {
    if (work.exists) work.delete()
  }
  const saved = await keepCopy(pdf)
  success()
  Alert.alert('Saved', saved.name, [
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
