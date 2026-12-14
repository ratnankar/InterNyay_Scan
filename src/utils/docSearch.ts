import type { Doc } from '@/api/types'

export type SearchIn = { client: boolean; case: boolean }

type Names = { clientNames: Map<number, string>; caseTitles: Map<number, string> }

export function searchPlaceholder(m: SearchIn): string {
  if (m.client && m.case) return 'Type a client name or case title'
  if (m.client) return 'Type a client name'
  if (m.case) return 'Type a case title or number'
  return 'Search by document, client or case'
}

// No chip on: match document name, type, client and case. Client and/or Case chip on: match only those fields.
export function matchesDoc(d: Doc, rawNeedle: string, mode: SearchIn, names: Names): boolean {
  const needle = rawNeedle.trim().toLowerCase()
  if (!needle) return true
  const client = (d.clientId != null ? names.clientNames.get(d.clientId) : '')?.toLowerCase() ?? ''
  const caseTitle = (d.caseId != null ? names.caseTitles.get(d.caseId) : '')?.toLowerCase() ?? ''
  if (mode.client || mode.case) {
    return (mode.client && client.includes(needle)) || (mode.case && caseTitle.includes(needle))
  }
  return d.name.toLowerCase().includes(needle) || (d.type ?? '').toLowerCase().includes(needle) || client.includes(needle) || caseTitle.includes(needle)
}

// Newest upload first. Falls back to the document date when there is no upload time.
export function byNewest(a: Doc, b: Doc): number {
  return (b.uploadedAt ?? b.date ?? '').localeCompare(a.uploadedAt ?? a.date ?? '')
}

const MARKED = /\s*\(marked(?:\s+\d+)?\)\s*$/i
const stemOf = (name: string) => name.trim().replace(/\.pdf$/i, '').trim().toLowerCase()

// A marked copy is named "<original> (marked)". It is listed straight above its original (newest copy
// nearest the original) instead of wherever its upload time puts it. A copy whose original is not in
// the list (filtered out, or in another case or client) stays where it was.
export function marksBesideOriginals(docs: Doc[]): Doc[] {
  const key = (d: Doc, stem: string) => `${d.caseId ?? ''}|${d.clientId ?? ''}|${stem}`
  const isMarked = (d: Doc) => MARKED.test(d.name.trim().replace(/\.pdf$/i, ''))
  const originals = new Set<string>()
  for (const d of docs) if (!isMarked(d)) originals.add(key(d, stemOf(d.name)))
  const copies = new Map<string, Doc[]>()
  const rest: Doc[] = []
  for (const d of docs) {
    if (isMarked(d)) {
      const k = key(d, stemOf(d.name.trim().replace(/\.pdf$/i, '').replace(MARKED, '')))
      if (originals.has(k)) {
        copies.set(k, [...(copies.get(k) ?? []), d])
        continue
      }
    }
    rest.push(d)
  }
  if (copies.size === 0) return docs
  const out: Doc[] = []
  const placed = new Set<string>()
  for (const d of rest) {
    const k = key(d, stemOf(d.name))
    if (!isMarked(d) && !placed.has(k) && copies.has(k)) {
      placed.add(k)
      out.push(...(copies.get(k) as Doc[]))
    }
    out.push(d)
  }
  return out
}

const bare = (name: string) => name.trim().replace(/\.pdf$/i, '')
const sameFolder = (a: Doc, b: Doc) => (a.caseId ?? null) === (b.caseId ?? null) && (a.clientId ?? null) === (b.clientId ?? null)

// The original and its newest marked copy, whichever of the two is given. Null when there is no pair.
export function markedPair(doc: Doc, docs: Doc[]): { original: Doc; marked: Doc } | null {
  if (MARKED.test(bare(doc.name))) {
    const stem = stemOf(bare(doc.name).replace(MARKED, ''))
    const original = docs.find((d) => !MARKED.test(bare(d.name)) && sameFolder(d, doc) && stemOf(d.name) === stem)
    return original ? { original, marked: doc } : null
  }
  const stem = stemOf(doc.name)
  const copies = docs
    .filter((d) => MARKED.test(bare(d.name)) && sameFolder(d, doc) && stemOf(bare(d.name).replace(MARKED, '')) === stem)
    .sort(byNewest)
  return copies[0] ? { original: doc, marked: copies[0] } : null
}
