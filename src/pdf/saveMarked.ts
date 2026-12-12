import { Directory, File, Paths } from 'expo-file-system'
import { Alert } from 'react-native'
import { renderToFile } from '@/imaging/render'
import type { EditPage } from '@/pipeline/types'
import { success } from '@/utils/haptics'
import { buildLocalPdf, savePdfToPhone, sharePdf } from './localPdf'

// Draws every page with its marks into a new PDF and saves it on the phone. The original document is never
// written to. Afterwards the person is told where the copy is, and can share it or choose another folder.
export async function saveMarkedCopy(pages: EditPage[], name: string): Promise<void> {
  const dir = new Directory(Paths.cache, 'markup-export')
  if (dir.exists) dir.delete()
  dir.create({ intermediates: true })
  let pdf: File
  try {
    const files: { uri: string; width: number; height: number }[] = []
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i]
      files.push(await renderToFile(p, Math.max(p.width, p.height), 90, new File(dir, `page-${i + 1}.jpg`)))
    }
    pdf = await buildLocalPdf(files, `${name || 'Document'} (marked)`)
  } finally {
    if (dir.exists) dir.delete()
  }
  await finish(pdf, false)
}

async function finish(pdf: File, changeFolder: boolean): Promise<void> {
  const saved = await savePdfToPhone(pdf, changeFolder)
  if (saved.how !== 'folder') return
  success()
  Alert.alert('Saved to your phone', `${saved.name}\n\nFolder: ${saved.where}`, [
    { text: 'Share', onPress: () => void sharePdf(pdf, saved.name) },
    { text: 'Change folder', onPress: () => void finish(pdf, true) },
    { text: 'OK', style: 'cancel' },
  ])
}
