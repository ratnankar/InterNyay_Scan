import { File } from 'expo-file-system'
import { create } from 'zustand'
import { forgetImage } from '@/imaging/render'
import type { EditPage } from '@/pipeline/types'
import type { Shot } from '@/ocr/fileSource'
import { newId } from '@/utils/format'

// Markup on a document that already exists (a saved InterNyay document, or a PDF or photo from the
// phone). It is kept apart from the scan being edited (`useDraft`), and it never leaves the phone:
// the original document is not changed and nothing is uploaded.
type MarkupState = {
  name: string
  pages: EditPage[]
  start: (name: string, shots: Shot[]) => void
  updatePage: (id: string, patch: Partial<EditPage>) => void
  reset: () => void
}

function drop(pages: EditPage[]) {
  for (const p of pages) {
    forgetImage(p.sourceUri)
    try {
      const f = new File(p.sourceUri)
      if (f.exists) f.delete()
    } catch {
      // Already gone.
    }
  }
}

export const useMarkup = create<MarkupState>((set, get) => ({
  name: '',
  pages: [],
  start: (name, shots) => {
    drop(get().pages)
    set({
      name,
      pages: shots.map((s) => ({
        id: newId(),
        sourceUri: s.uri,
        width: s.width,
        height: s.height,
        quad: null,
        rotation: 0,
        filter: 'original',
        brightness: 0,
        contrast: 0,
        pageSize: 'auto',
        strokes: [],
        texts: [],
        rev: 0,
      })),
    })
  },
  updatePage: (id, patch) => set((s) => ({ pages: s.pages.map((p) => (p.id === id ? { ...p, ...patch, rev: p.rev + 1 } : p)) })),
  reset: () => {
    drop(get().pages)
    set({ name: '', pages: [] })
  },
}))
