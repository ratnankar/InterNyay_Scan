import { getToken } from '@/auth/token'
import { safeFileName } from '@/utils/format'
import { buildUrl } from './http'

// Web only. Downloads a saved document with the person's sign-in and returns a link the browser can open.
// The downloaded bytes are kept for the session; every caller gets its own link, because links are revoked after use.
const blobs = new Map<string, Promise<Blob>>()

export async function documentBlobUrl(doc: { id: string }): Promise<string> {
  let job = blobs.get(doc.id)
  if (!job) {
    job = fetchBlob(doc)
    blobs.set(doc.id, job)
    job.catch(() => blobs.delete(doc.id))
  }
  return URL.createObjectURL(await job)
}

async function fetchBlob(doc: { id: string }): Promise<Blob> {
  const token = await getToken()
  let res: Response
  try {
    res = await fetch(buildUrl(`/documents/${doc.id}/download`), { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  } catch {
    throw new Error('The document could not be downloaded. Check your connection and the server address.')
  }
  if (res.status === 401) throw new Error('Your session has expired. Please sign in again.')
  if (!res.ok) throw new Error('The document could not be downloaded.')
  return new Blob([await res.arrayBuffer()], { type: 'application/pdf' })
}

export function pdfFileName(name: string): string {
  const base = safeFileName(name)
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`
}

// Saves a link to the computer's downloads folder.
export function saveBlobUrl(url: string, name: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = pdfFileName(name)
  document.body.appendChild(a)
  a.click()
  a.remove()
}
