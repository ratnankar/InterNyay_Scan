// Layout of the page that carries an ID card: a portrait sheet with two slots, the front in the upper one and the
// back in the lower one. One shot fills only the upper slot; the second shot fills the other. Pure arithmetic, so
// it can be tested without drawing anything (the drawing is in pipeline/idSheet.ts).

export const SHEET_RATIO = 210 / 297 // width / height, A4 portrait
export const SHEET_SIDES = 0.08 // white margin on the left and on the right, as a share of the sheet's width
const EDGE = 0.05 // white margin above the upper slot and below the lower one, as a share of the sheet's height
const GAP = 0.04 // white space between the two slots, as a share of the sheet's height
const SLOT = (1 - 2 * EDGE - GAP) / 2 // height of one slot, as a share of the sheet's height

export const CARDS_PER_SHEET = 2

export type Size = { width: number; height: number }
export type Box = { x: number; y: number; w: number; h: number }
export type SheetLayout = { width: number; height: number; boxes: Box[] }

// `cards` are the cut-out shots in the order they were taken (front first). The sheet is made just big enough for
// no card to be shrunk, and no bigger than `maxEdge` on its long side.
export function sheetLayout(cards: Size[], maxEdge: number): SheetLayout {
  if (cards.length === 0 || cards.length > CARDS_PER_SHEET) throw new Error('A sheet holds one or two cards.')

  // How large each card shows, per pixel of sheet width, when it is made as large as its slot allows.
  const perWidth = cards.map((c) => Math.min((1 - 2 * SHEET_SIDES) / c.width, SLOT / SHEET_RATIO / c.height))
  let width = Math.max(...perWidth.map((k) => 1 / k))
  // Rounded down at the cap so that rounding cannot push the long side past it.
  width = width / SHEET_RATIO > maxEdge ? Math.floor(maxEdge * SHEET_RATIO) : Math.round(width)
  width = Math.max(1, width)
  const height = Math.max(1, Math.round(width / SHEET_RATIO))

  const boxes = cards.map((c, i) => {
    const w = c.width * width * perWidth[i]
    const h = c.height * width * perWidth[i]
    const slotTop = (EDGE + i * (SLOT + GAP)) * height
    return { x: (width - w) / 2, y: slotTop + (SLOT * height - h) / 2, w, h }
  })
  return { width, height, boxes }
}
