import { Directory, File, Paths } from 'expo-file-system'
import { buildUrl, handleSession, messageFrom, ApiError } from './http'
import { sameSize } from './sameSize'
import { getToken } from '@/auth/token'
import { safeFileName } from '@/utils/format'
import type { Doc } from './types'

// sizeBytes is optional: when the caller knows it, a half-finished or outdated copy is never reused.
type DocRef = Pick<Doc, 'id' | 'name'> & { sizeBytes?: number | null }

function downloadsDir(): Directory {
  const dir = new Directory(Paths.cache, 'downloads')
  if (!dir.exists) dir.create({ intermediates: true })
  return dir
}

// One folder per document so a rename or a re-upload can never leave two copies around.
function folderFor(id: string): Directory {
  return new Directory(downloadsDir(), safeFileName(id).replace(/\s+/g, '_'))
}

function fileNameFor(name: string): string {
  const base = safeFileName(name)
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`
}

// A finished download from earlier, if there is one.
function cachedCopy(doc: DocRef): File | null {
  try {
    const dir = folderFor(doc.id)
    if (!dir.exists) return null
    const name = fileNameFor(doc.name)
    for (const entry of dir.list()) {
      if (entry instanceof File && entry.name === name && sameSize(entry.size, doc.sizeBytes)) return entry
    }
  } catch {
    // An unreadable cache is the same as an empty one.
  }
  return null
}

const inflight = new Map<string, Promise<File>>()

async function fetchDocument(doc: DocRef): Promise<File> {
  const token = await getToken()
  const url = buildUrl(`/documents/${doc.id}/download`)
  const dir = folderFor(doc.id)
  if (dir.exists) dir.delete()
  dir.create({ intermediates: true })
  const target = new File(dir, fileNameFor(doc.name))
  try {
    return await File.downloadFileAsync(url, target, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      idempotent: true,
    })
  } catch (e) {
    try {
      if (dir.exists) dir.delete()
    } catch {
      // Nothing more to clean up.
    }
    const message = e instanceof Error ? e.message : ''
    if (/401/.test(message)) {
      await handleSession(401, !!token, '/documents')
      throw new ApiError(401, 'Your session has expired. Please sign in again.')
    }
    throw new ApiError(0, message.length > 0 ? 'The document could not be downloaded.' : 'Download failed.')
  }
}

// Documents never change once saved, so a finished copy is reused. Opening, sharing and reading the
// same document at the same time share one download.
export function downloadDocument(doc: DocRef): Promise<File> {
  const cached = cachedCopy(doc)
  if (cached) return Promise.resolve(cached)
  const running = inflight.get(doc.id)
  if (running) return running
  const job = fetchDocument(doc).finally(() => inflight.delete(doc.id))
  inflight.set(doc.id, job)
  return job
}

// Call after a rename or delete so the next open fetches a fresh copy under the right name.
export function forgetDocument(id: string) {
  try {
    const dir = folderFor(id)
    if (dir.exists) dir.delete()
  } catch {
    // Nothing cached.
  }
}

export function clearDownloads() {
  try {
    const dir = new Directory(Paths.cache, 'downloads')
    if (dir.exists) dir.delete()
  } catch {
    // The web build has no download folder to clear.
  }
}

export { messageFrom }
