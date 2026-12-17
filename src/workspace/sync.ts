import { workspaceApi } from '@/api/endpoints'
import { dirtyRows, lastSync, markClean, onWorkspaceChange, saveFromServer, setLastSync, useWorkspaces } from '@/store/workspace'
import { mergeById } from './logic'
import type { Entry, Workspace } from './types'

// Keeps the phone's workspaces and InterNyay's the same. Offline-first: changes are kept on the phone and sent when
// the network allows. The newest edit wins, the same rule the server applies. Failures are quiet and retried later.

let running: Promise<void> | null = null
let again = false
let timer: ReturnType<typeof setTimeout> | null = null

const DELAY_MS = 1500

async function pull() {
  const since = await lastSync()
  // The time is taken before asking, so nothing changed on the server while asking is missed
  const asked = Date.now()
  const remote = await workspaceApi.changes(Math.max(0, since - 1000))
  const state = useWorkspaces.getState()
  const w = mergeById<Workspace>(state.workspaces, remote.workspaces)
  const e = mergeById<Entry>(state.entries, remote.entries)
  if (w.changed.length > 0 || e.changed.length > 0) {
    useWorkspaces.getState().apply(w.changed, e.changed)
    await saveFromServer(w.changed, e.changed)
  }
  setLastSync(asked)
}

async function push() {
  const rows = await dirtyRows()
  for (const w of rows.workspaces) {
    const stored = w.deleted ? await workspaceApi.deleteWorkspace(w.id, w.updatedAt) : await workspaceApi.saveWorkspace(w)
    await markClean('ws_workspaces', w.id, w.updatedAt)
    // The server had a newer copy: take it
    if (stored.updatedAt > w.updatedAt) {
      useWorkspaces.getState().apply([stored], [])
      await saveFromServer([stored], [])
    }
  }
  // Workspaces go first so entries always have their workspace on the server
  for (const e of rows.entries) {
    const stored = e.deleted ? await workspaceApi.deleteEntry(e.id, e.workspaceId, e.updatedAt) : await workspaceApi.saveEntry(e)
    await markClean('ws_entries', e.id, e.updatedAt)
    if (stored.updatedAt > e.updatedAt) {
      useWorkspaces.getState().apply([], [stored])
      await saveFromServer([], [stored])
    }
  }
}

async function once() {
  try {
    await push()
    await pull()
  } catch {
    // Offline or signed out: tried again at the next change or when the app opens.
  }
}

export function syncWorkspaces(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        await once()
      } while (again)
    } finally {
      running = null
    }
  })()
  return running
}

// Sync soon after changes stop, so a burst of dragging is one upload.
export function startWorkspaceSync(): () => void {
  onWorkspaceChange(() => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void syncWorkspaces(), DELAY_MS)
  })
  void useWorkspaces.getState().load().then(() => syncWorkspaces())
  return () => {
    onWorkspaceChange(null)
    if (timer) clearTimeout(timer)
    timer = null
  }
}
