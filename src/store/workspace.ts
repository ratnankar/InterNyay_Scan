import { create } from 'zustand'
import { getDb, kvGet, kvSet } from '@/db'
import { hasLink, nextSlot, pickWorkspace, topZ } from '@/workspace/logic'
import { CARD_WIDTH, type Entry, type EntryKind, type Workspace } from '@/workspace/types'
import { newId } from '@/utils/format'

type EntryInput = Partial<Omit<Entry, 'id' | 'workspaceId' | 'kind' | 'createdAt' | 'updatedAt' | 'deleted'>>

type WorkspaceState = {
  loaded: boolean
  workspaces: Workspace[]
  entries: Entry[]
  load: () => Promise<void>
  apply: (workspaces: Workspace[], entries: Entry[]) => void
  create: (name: string, caseId?: number | null, caseTitle?: string | null) => Workspace
  forDocument: (docName: string, caseId: number | null) => Workspace
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  add: (workspaceId: string, kind: Exclude<EntryKind, 'link'>, input: EntryInput) => Entry
  drag: (id: string, x: number, y: number) => void
  reshape: (id: string, w: number, h: number) => void
  persist: (id: string) => void
  restore: (snapshot: Entry) => void
  duplicate: (id: string) => Entry | null
  update: (id: string, patch: EntryInput) => void
  bringToFront: (id: string) => void
  link: (workspaceId: string, from: string, to: string, color?: string | null) => Entry | null
  removeEntry: (id: string) => void
}

const DEFAULT_SIZE: Record<Exclude<EntryKind, 'link'>, { w: number; h: number }> = {
  excerpt: { w: CARD_WIDTH, h: 120 },
  note: { w: CARD_WIDTH, h: 72 },
  heading: { w: CARD_WIDTH, h: 44 },
  ink: { w: 1, h: 1 },
}

function blankEntry(workspaceId: string, kind: EntryKind, now: number): Entry {
  return {
    id: newId(), workspaceId, kind, body: '', color: null, x: 0, y: 0, w: 0, h: 0, z: 0,
    docId: null, docName: null, page: null, rx: null, ry: null, rw: null, rh: null, image: null,
    fromId: null, toId: null, createdAt: now, updatedAt: now, deleted: false,
  }
}

let lastStamp = 0
function stamp(): number {
  lastStamp = Math.max(Date.now(), lastStamp + 1)
  return lastStamp
}

async function saveWorkspace(w: Workspace, dirty = 1) {
  try {
    const db = await getDb()
    await db.runAsync(
      'INSERT INTO ws_workspaces (id, json, updated_at, dirty) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, dirty = excluded.dirty',
      w.id, JSON.stringify(w), w.updatedAt, dirty,
    )
  } catch {
  }
}

async function saveEntry(e: Entry, dirty = 1) {
  try {
    const db = await getDb()
    await db.runAsync(
      'INSERT INTO ws_entries (id, workspace_id, json, updated_at, dirty) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, dirty = excluded.dirty',
      e.id, e.workspaceId, JSON.stringify(e), e.updatedAt, dirty,
    )
  } catch {
  }
}

export async function dirtyRows(): Promise<{ workspaces: Workspace[]; entries: Entry[] }> {
  try {
    const db = await getDb()
    const w = await db.getAllAsync<{ json: string }>('SELECT json FROM ws_workspaces WHERE dirty = 1 ORDER BY updated_at')
    const e = await db.getAllAsync<{ json: string }>('SELECT json FROM ws_entries WHERE dirty = 1 ORDER BY updated_at')
    return { workspaces: w.map((r) => JSON.parse(r.json) as Workspace), entries: e.map((r) => JSON.parse(r.json) as Entry) }
  } catch {
    return { workspaces: [], entries: [] }
  }
}

export async function markClean(table: 'ws_workspaces' | 'ws_entries', id: string, updatedAt: number) {
  try {
    const db = await getDb()
    await db.runAsync(`UPDATE ${table} SET dirty = 0 WHERE id = ? AND updated_at = ?`, id, updatedAt)
  } catch {
  }
}

export async function saveFromServer(workspaces: Workspace[], entries: Entry[]) {
  for (const w of workspaces) await saveWorkspace(w, 0)
  for (const e of entries) await saveEntry(e, 0)
}

const LAST_SYNC_KEY = 'ws_last_sync'
export async function lastSync(): Promise<number> {
  const v = Number(await kvGet(LAST_SYNC_KEY))
  return Number.isFinite(v) ? v : 0
}
export function setLastSync(t: number) {
  void kvSet(LAST_SYNC_KEY, String(t))
}

let onChange: (() => void) | null = null
export function onWorkspaceChange(fn: (() => void) | null) {
  onChange = fn
}
const changed = () => onChange?.()

export const useWorkspaces = create<WorkspaceState>((set, get) => {
  const putEntry = (next: Entry) => {
    set((s) => ({ entries: s.entries.map((e) => (e.id === next.id ? next : e)) }))
    void saveEntry(next)
    changed()
  }
  const touchWorkspace = (id: string) => {
    const w = get().workspaces.find((x) => x.id === id)
    if (!w || w.deleted) return
    const next = { ...w, updatedAt: stamp() }
    set((s) => ({ workspaces: s.workspaces.map((x) => (x.id === id ? next : x)) }))
    void saveWorkspace(next)
  }

  return {
    loaded: false,
    workspaces: [],
    entries: [],

    load: async () => {
      try {
        const db = await getDb()
        const w = await db.getAllAsync<{ json: string }>('SELECT json FROM ws_workspaces')
        const e = await db.getAllAsync<{ json: string }>('SELECT json FROM ws_entries')
        set({ loaded: true, workspaces: w.map((r) => JSON.parse(r.json) as Workspace), entries: e.map((r) => JSON.parse(r.json) as Entry) })
      } catch {
        set({ loaded: true })
      }
    },

    apply: (workspaces, entries) =>
      set((s) => {
        const w = new Map(s.workspaces.map((x) => [x.id, x]))
        const e = new Map(s.entries.map((x) => [x.id, x]))
        workspaces.forEach((x) => w.set(x.id, x))
        entries.forEach((x) => e.set(x.id, x))
        return { workspaces: [...w.values()], entries: [...e.values()] }
      }),

    create: (name, caseId = null, caseTitle = null) => {
      const now = stamp()
      const w: Workspace = { id: newId(), name, caseId, caseTitle, createdAt: now, updatedAt: now, deleted: false }
      set((s) => ({ workspaces: [...s.workspaces, w] }))
      void saveWorkspace(w)
      changed()
      return w
    },

    forDocument: (docName, caseId) => {
      const found = pickWorkspace(get().workspaces, caseId)
      if (found) return found
      return get().create(caseId != null ? `Case ${caseId} workspace` : `Workspace · ${docName}`.slice(0, 120), caseId)
    },

    rename: (id, name) => {
      const w = get().workspaces.find((x) => x.id === id)
      if (!w) return
      const next = { ...w, name: name.trim().slice(0, 120), updatedAt: stamp() }
      set((s) => ({ workspaces: s.workspaces.map((x) => (x.id === id ? next : x)) }))
      void saveWorkspace(next)
      changed()
    },

    remove: (id) => {
      const w = get().workspaces.find((x) => x.id === id)
      if (!w) return
      const at = stamp()
      const gone = { ...w, name: '', deleted: true, updatedAt: at }
      const cleared = get().entries.filter((e) => e.workspaceId === id && !e.deleted).map((e) => ({ ...e, body: '', image: null, deleted: true, updatedAt: at }))
      set((s) => ({
        workspaces: s.workspaces.map((x) => (x.id === id ? gone : x)),
        entries: s.entries.map((e) => cleared.find((c) => c.id === e.id) ?? e),
      }))
      void saveWorkspace(gone)
      cleared.forEach((e) => void saveEntry(e))
      changed()
    },

    add: (workspaceId, kind, input) => {
      const now = stamp()
      const slot = nextSlot(get().entries, workspaceId)
      const size = DEFAULT_SIZE[kind]
      const e: Entry = { ...blankEntry(workspaceId, kind, now), x: slot.x, y: slot.y, w: size.w, h: size.h, z: topZ(get().entries, workspaceId), ...input }
      set((s) => ({ entries: [...s.entries, e] }))
      void saveEntry(e)
      touchWorkspace(workspaceId)
      changed()
      return e
    },

    drag: (id, x, y) => set((s) => ({ entries: s.entries.map((e) => (e.id === id ? { ...e, x, y } : e)) })),

    reshape: (id, w, h) => set((s) => ({ entries: s.entries.map((e) => (e.id === id ? { ...e, w, h } : e)) })),

    restore: (snapshot) => {
      const known = get().entries.some((e) => e.id === snapshot.id)
      const next = { ...snapshot, deleted: false, updatedAt: stamp() }
      if (known) putEntry(next)
      else {
        set((s) => ({ entries: [...s.entries, next] }))
        void saveEntry(next)
        changed()
      }
      touchWorkspace(snapshot.workspaceId)
    },

    duplicate: (id) => {
      const e = get().entries.find((x) => x.id === id)
      if (!e || e.deleted || e.kind === 'link' || e.kind === 'ink') return null
      const now = stamp()
      const copy: Entry = { ...e, id: newId(), x: e.x + 24, y: e.y + 24, z: topZ(get().entries, e.workspaceId), createdAt: now, updatedAt: now }
      const inks = get()
        .entries.filter((x) => !x.deleted && x.kind === 'ink' && x.fromId === id)
        .map((x) => ({ ...x, id: newId(), fromId: copy.id, createdAt: now, updatedAt: now }))
      set((s) => ({ entries: [...s.entries, copy, ...inks] }))
      void saveEntry(copy)
      inks.forEach((x) => void saveEntry(x))
      touchWorkspace(e.workspaceId)
      changed()
      return copy
    },

    persist: (id) => {
      const e = get().entries.find((x) => x.id === id)
      if (!e) return
      putEntry({ ...e, updatedAt: stamp() })
    },

    update: (id, patch) => {
      const e = get().entries.find((x) => x.id === id)
      if (!e || e.deleted) return
      putEntry({ ...e, ...patch, updatedAt: stamp() })
    },

    bringToFront: (id) => {
      const e = get().entries.find((x) => x.id === id)
      if (!e) return
      const z = topZ(get().entries, e.workspaceId)
      if (e.z === z - 1 && z > 1) return
      putEntry({ ...e, z, updatedAt: stamp() })
    },

    link: (workspaceId, from, to, color = null) => {
      if (from === to || hasLink(get().entries, workspaceId, from, to)) return null
      const now = stamp()
      const e: Entry = { ...blankEntry(workspaceId, 'link', now), fromId: from, toId: to, color }
      set((s) => ({ entries: [...s.entries, e] }))
      void saveEntry(e)
      changed()
      return e
    },

    removeEntry: (id) => {
      const target = get().entries.find((x) => x.id === id)
      if (!target || target.deleted) return
      const at = stamp()
      const hit = get().entries.filter((e) => !e.deleted && (e.id === id || ((e.kind === 'link' || e.kind === 'ink') && (e.fromId === id || e.toId === id))))
      const gone = hit.map((e) => ({ ...e, body: '', image: null, deleted: true, updatedAt: at }))
      set((s) => ({ entries: s.entries.map((e) => gone.find((g) => g.id === e.id) ?? e) }))
      gone.forEach((e) => void saveEntry(e))
      touchWorkspace(target.workspaceId)
      changed()
    },
  }
})
