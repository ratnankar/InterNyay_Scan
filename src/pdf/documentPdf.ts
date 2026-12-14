import { downloadDocument } from '@/api/files'
import type { Doc } from '@/api/types'
import { previewPdf, sharePdf } from './localPdf'

type DocRef = Pick<Doc, 'id' | 'name'> & Partial<Pick<Doc, 'caseId' | 'clientId' | 'type'>> & { sizeBytes?: number | null }

// Phone: the PDF is downloaded to the cache, then shown in the in-app viewer or the share sheet.
export async function previewDocument(doc: DocRef): Promise<void> {
  await previewPdf(await downloadDocument(doc), doc)
}

export async function shareDocument(doc: DocRef): Promise<void> {
  await sharePdf(await downloadDocument(doc), doc.name)
}
