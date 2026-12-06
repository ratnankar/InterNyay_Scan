import { router } from 'expo-router'
import { documentBlobUrl, saveBlobUrl } from '@/api/webDownload'

type DocRef = { id: string; name: string }

// Web: the PDF is fetched with the sign-in token and opened in the browser's own PDF viewer.
export async function previewDocument(doc: DocRef): Promise<void> {
  const uri = await documentBlobUrl(doc)
  router.push({ pathname: '/pdf', params: { uri, name: doc.name } })
}

// "Share or save" on the web saves the PDF to the computer.
export async function shareDocument(doc: DocRef): Promise<void> {
  const uri = await documentBlobUrl(doc)
  saveBlobUrl(uri, doc.name)
  setTimeout(() => URL.revokeObjectURL(uri), 10_000)
}
