import { File } from 'expo-file-system'
import { create } from 'zustand'
import { forgetImage } from '@/imaging/render'
import type { EditPage } from '@/pipeline/types'
import type { Shot } from '@/ocr/fileSource'
import { newId } from '@/utils/format'

// Markup on a document that already exists (a saved InterNyay document, or a PDF or photo from the
// phone). It is kept apart from the scan being edited (`useDraft`), and it never leaves the phone:
// the original document is not changed and nothing is uploaded.
type Marks = Pick<EditPage, 'strokes' | 'texts'>
// One change to one page, so Undo and Redo can step through the changes made across the whole document.
type Entry = { id: string; before: Marks; after: Marks }

type MarkupState = {
  name: string
  // Who the pages belong to. The pictures of a PDF open in the viewer are the viewer's own, so they are not deleted here.
  owner: string | null
  pages: EditPage[]
  history: Entry[]
  future: Entry[]
  start: (name: string, shots: Shot[]) => void
  // The PDF viewer hands over the pages it has already drawn, so marking up needs no loading. Pages that arrive later are added.
  ensure: (owner: string, name: string, shots: Shot[]) => void
  updatePage: (id: string, patch: Partial<EditPage>) => void
  // A change drawn on a page: kept for Undo.
  commit: (id: string, next: Marks) => void
  // Marks set by the full-screen page editor. Its own Undo history ends there, so this page's steps are dropped.
  replaceMarks: (id: string, next: Marks) => void
  undo: () => void
  redo: () => void
  reset: () => void
}

const HISTORY_LIMIT = 100

function blank(s: Shot): EditPage {
  return {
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
  }
}

function drop(pages: EditPage[], owned: boolean) {
  if (!owned) return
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

function apply(pages: EditPage[], id: string, marks: Marks): EditPage[] {
  return pages.map((p) => (p.id === id ? { ...p, strokes: marks.strokes, texts: marks.texts, rev: p.rev + 1 } : p))
}

export const useMarkup = create<MarkupState>((set, get) => ({
  name: '',
  owner: null,
  pages: [],
  history: [],
  future: [],
  start: (name, shots) => {
    drop(get().pages, get().owner === null)
    set({ history: [], future: [], name, owner: null, pages: shots.map(blank) })
  },
  ensure: (owner, name, shots) => {
    const cur = get()
    if (cur.owner !== owner) {
      drop(cur.pages, cur.owner === null)
      set({ history: [], future: [], name, owner, pages: shots.map(blank) })
      return
    }
    if (shots.length > cur.pages.length) set({ pages: [...cur.pages, ...shots.slice(cur.pages.length).map(blank)] })
  },
  updatePage: (id, patch) => set((s) => ({ pages: s.pages.map((p) => (p.id === id ? { ...p, ...patch, rev: p.rev + 1 } : p)) })),
  commit: (id, next) =>
    set((s) => {
      const page = s.pages.find((p) => p.id === id)
      if (!page) return s
      const entry: Entry = { id, before: { strokes: page.strokes, texts: page.texts }, after: next }
      return { pages: apply(s.pages, id, next), history: [...s.history, entry].slice(-HISTORY_LIMIT), future: [] }
    }),
  replaceMarks: (id, next) =>
    set((s) => ({
      pages: apply(s.pages, id, next),
      history: s.history.filter((e) => e.id !== id),
      future: s.future.filter((e) => e.id !== id),
    })),
  undo: () =>
    set((s) => {
      const entry = s.history[s.history.length - 1]
      if (!entry) return s
      return { pages: apply(s.pages, entry.id, entry.before), history: s.history.slice(0, -1), future: [...s.future, entry] }
    }),
  redo: () =>
    set((s) => {
      const entry = s.future[s.future.length - 1]
      if (!entry) return s
      return { pages: apply(s.pages, entry.id, entry.after), history: [...s.history, entry], future: s.future.slice(0, -1) }
    }),
  reset: () => {
    drop(get().pages, get().owner === null)
    set({ name: '', owner: null, pages: [], history: [], future: [] })
  },
}))
