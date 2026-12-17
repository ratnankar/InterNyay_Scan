// A LiquidText style workspace: a free canvas of excerpts cut out of documents, notes, headings and the links between them.

// ink is a freehand drawing made with FingerDraw: its points (relative to x, y) are in body as JSON
export type EntryKind = 'excerpt' | 'note' | 'heading' | 'link' | 'ink'

export type Workspace = {
  id: string
  name: string
  caseId: number | null
  caseTitle: string | null
  createdAt: number
  updatedAt: number
  deleted: boolean
}

// One thing on the canvas. Only the fields of its kind are used: an excerpt has a source, a link has two ends.
export type Entry = {
  id: string
  workspaceId: string
  kind: EntryKind
  body: string
  color: string | null
  x: number
  y: number
  w: number
  h: number
  z: number
  docId: string | null
  docName: string | null
  page: number | null
  rx: number | null
  ry: number | null
  rw: number | null
  rh: number | null
  image: string | null
  fromId: string | null
  toId: string | null
  createdAt: number
  updatedAt: number
  deleted: boolean
}

export type Rect = { x: number; y: number; w: number; h: number }

export const CARD_COLORS = ['#FFE27A', '#9ED8FF', '#B7F0B1', '#FFB4B4', '#D9C2FF', '#FFFFFF'] as const
// Heading boxes are coloured bars, as in LiquidText
export const HEADING_COLORS = ['#7FD6E6', '#FFD66B', '#FF9C8F', '#B7F0B1', '#D9C2FF'] as const
export const LINK_COLOR = '#E5484D'
// Narrow on purpose: a phone shows the workspace in half the screen
export const CARD_WIDTH = 180
