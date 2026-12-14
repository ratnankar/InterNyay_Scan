import { describe, expect, it } from 'vitest'
import type { Doc } from '@/api/types'
import { byNewest, markedPair, marksBesideOriginals } from '@/utils/docSearch'

const doc = (id: string, name: string, uploadedAt: string, caseId: number | null = 1): Doc => ({ id, name, uploadedAt, caseId, size: '1 MB', sizeBytes: 1 })
const ids = (docs: Doc[]) => docs.map((d) => d.id)

describe('marked copies sit above their original', () => {
  it('moves a newer marked copy down to just above the original', () => {
    const list = [doc('m', 'Bail Reply (marked)', '2026-12-14'), doc('x', 'Other', '2026-12-13'), doc('o', 'Bail Reply', '2026-12-01')].sort(byNewest)
    expect(ids(marksBesideOriginals(list))).toEqual(['x', 'm', 'o'])
  })
  it('keeps several copies together, newest nearest the original', () => {
    const list = [doc('m2', 'A (marked)', '2026-12-14'), doc('m1', 'A (marked)', '2026-12-10'), doc('o', 'A.pdf', '2026-12-01')].sort(byNewest)
    expect(ids(marksBesideOriginals(list))).toEqual(['m2', 'm1', 'o'])
  })
  it('leaves a copy alone when its original is not listed or belongs to another case', () => {
    const list = [doc('m', 'A (marked)', '2026-12-14', 2), doc('o', 'A', '2026-12-01', 1)]
    expect(ids(marksBesideOriginals(list))).toEqual(['m', 'o'])
    expect(ids(marksBesideOriginals([list[0]]))).toEqual(['m'])
  })
})

describe('markedPair', () => {
  const orig = doc('o', 'Bail Reply', '2026-12-01')
  const old = doc('m1', 'Bail Reply (marked)', '2026-12-10')
  const fresh = doc('m2', 'Bail Reply (marked)', '2026-12-14')
  const all = [orig, old, fresh, doc('z', 'Other', '2026-12-02')]
  it('finds the newest marked copy from the original', () => {
    expect(markedPair(orig, all)?.marked.id).toBe('m2')
  })
  it('finds the original from a marked copy', () => {
    expect(markedPair(old, all)?.original.id).toBe('o')
  })
  it('is null for a document with no pair', () => {
    expect(markedPair(all[3], all)).toBeNull()
  })
})
