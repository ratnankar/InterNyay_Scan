import { describe, expect, it } from 'vitest'
import { allSourceMarks, markAt, centerCamera, clampCardSize, contentBounds, fitCamera, focusParam, focusView, hexToHsv, hsvToHex, isHexColor, linkCurve, normalizeHex, parseFocus, readableOn, sourceMarks, hexToHsl, hslToHex, packView, parseSpot, unpackView, inkFields, inkNear, inkPoints, thinInk, anchor, cardHeightFor, cropBox, hasLink, isUsableRect, linkLine, mergeById, nextSlot, normRect, pickWorkspace, tidyExcerptText, topZ } from '../src/workspace/logic'
import type { Entry, Workspace } from '../src/workspace/types'
import { pointInRects, rectsBounds, selectionRects, selectionText, toPageWords, wordNear } from '../src/workspace/textSelect'

const entry = (o: Partial<Entry>): Entry => ({
  id: 'e', workspaceId: 'w', kind: 'excerpt', body: '', color: null, x: 0, y: 0, w: 100, h: 50, z: 0,
  docId: null, docName: null, page: null, rx: null, ry: null, rw: null, rh: null, image: null, fromId: null, toId: null,
  createdAt: 1, updatedAt: 1, deleted: false, ...o,
})
const ws = (o: Partial<Workspace>): Workspace => ({ id: 'w', name: '', caseId: null, caseTitle: null, createdAt: 1, updatedAt: 1, deleted: false, ...o })

describe('page rectangles', () => {
  it('orders the corners whichever way the finger moved', () => {
    expect(normRect({ x: 0.6, y: 0.5 }, { x: 0.2, y: 0.1 })).toEqual({ x: 0.2, y: 0.1, w: expect.closeTo(0.4), h: expect.closeTo(0.4) })
  })
  it('rejects a tap and accepts a real selection', () => {
    expect(isUsableRect({ x: 0, y: 0, w: 0.01, h: 0.2 }, 400, 600)).toBe(false)
    expect(isUsableRect({ x: 0, y: 0, w: 0.3, h: 0.05 }, 400, 600)).toBe(true)
  })
  it('crops inside the picture', () => {
    expect(cropBox({ x: 0.5, y: 0.5, w: 0.8, h: 0.8 }, 1000, 2000)).toEqual({ originX: 500, originY: 1000, width: 500, height: 1000 })
    const tiny = cropBox({ x: 1, y: 1, w: 0, h: 0 }, 100, 100)
    expect(tiny.width).toBeGreaterThanOrEqual(1)
    expect(tiny.originX + tiny.width).toBeLessThanOrEqual(100)
  })
  it('keeps the shape of a crop within limits', () => {
    expect(cardHeightFor(480, 120)).toBe(64)
    expect(cardHeightFor(180, 180)).toBe(180)
    expect(cardHeightFor(100, 1000)).toBe(360)
  })
})

describe('canvas layout', () => {
  it('puts the first card in the corner and the next one below the lowest', () => {
    expect(nextSlot([], 'w')).toEqual({ x: 24, y: 24 })
    const list = [entry({ id: 'a', y: 24, h: 100 }), entry({ id: 'b', y: 200, h: 60 }), entry({ id: 'c', workspaceId: 'other', y: 900 }), entry({ id: 'd', deleted: true, y: 5000 })]
    expect(nextSlot(list, 'w')).toEqual({ x: 24, y: 276 })
  })
  it('ignores links when placing cards', () => {
    expect(nextSlot([entry({ kind: 'link', y: 9000 })], 'w')).toEqual({ x: 24, y: 24 })
  })
  it('raises a card above the others', () => {
    expect(topZ([entry({ z: 3 }), entry({ id: 'x', z: 7 }), entry({ id: 'y', z: 9, deleted: true })], 'w')).toBe(8)
  })
})

describe('links', () => {
  it('meets the card edge towards the other card', () => {
    const a = anchor({ x: 0, y: 0, w: 100, h: 50 }, { x: 300, y: 25 })
    expect(a.x).toBeCloseTo(100)
    expect(a.y).toBeCloseTo(25)
    const b = anchor({ x: 0, y: 0, w: 100, h: 50 }, { x: 50, y: 300 })
    expect(b.y).toBeCloseTo(50)
    expect(b.x).toBeCloseTo(50)
  })
  it('does not fail when both centres are the same', () => {
    expect(anchor({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5 })
  })
  it('draws a link only while both ends exist', () => {
    const a = entry({ id: 'a', x: 0, y: 0 })
    const b = entry({ id: 'b', x: 300, y: 0 })
    const link = entry({ id: 'l', kind: 'link', fromId: 'a', toId: 'b' })
    expect(linkLine(link, new Map([['a', a], ['b', b]]))).not.toBeNull()
    expect(linkLine(link, new Map([['a', a]]))).toBeNull()
    expect(linkLine(link, new Map([['a', a], ['b', { ...b, deleted: true }]]))).toBeNull()
  })
  it('knows a link in either direction', () => {
    const l = entry({ id: 'l', kind: 'link', fromId: 'a', toId: 'b' })
    expect(hasLink([l], 'w', 'b', 'a')).toBe(true)
    expect(hasLink([l], 'w', 'a', 'c')).toBe(false)
    expect(hasLink([{ ...l, deleted: true }], 'w', 'a', 'b')).toBe(false)
  })
})

describe('sync merge', () => {
  it('takes the newer edit and reports what changed', () => {
    const local = [{ id: 'a', updatedAt: 5 }, { id: 'b', updatedAt: 9 }]
    const remote = [{ id: 'a', updatedAt: 7 }, { id: 'b', updatedAt: 3 }, { id: 'c', updatedAt: 1 }]
    const { merged, changed } = mergeById(local, remote)
    expect(merged.find((r) => r.id === 'a')?.updatedAt).toBe(7)
    expect(merged.find((r) => r.id === 'b')?.updatedAt).toBe(9)
    expect(changed.map((r) => r.id).sort()).toEqual(['a', 'c'])
  })
})

describe('choosing a workspace', () => {
  it('prefers the workspace of the same case', () => {
    const list = [ws({ id: '1', caseId: 5, updatedAt: 1 }), ws({ id: '2', caseId: 6, updatedAt: 9 })]
    expect(pickWorkspace(list, 5)?.id).toBe('1')
  })
  it('has no match for a case with no workspace yet, so a new one is made', () => {
    expect(pickWorkspace([ws({ id: '2', caseId: 6 })], 5)).toBeNull()
  })
  it('uses the newest live workspace for a document with no case', () => {
    const list = [ws({ id: '1', updatedAt: 3 }), ws({ id: '2', updatedAt: 8, deleted: true }), ws({ id: '3', updatedAt: 5 })]
    expect(pickWorkspace(list, null)?.id).toBe('3')
  })
})

describe('excerpt text', () => {
  it('joins lines and repairs hyphenated words', () => {
    expect(tidyExcerptText('The accused was\narrested at the sta-\ntion on  Monday.\n')).toBe('The accused was arrested at the station on Monday.')
  })
})

describe('text card height', () => {
  it('grows with the text and stays within limits', async () => {
    const { textCardHeight } = await import('../src/workspace/logic')
    expect(textCardHeight('', 'note', false)).toBe(72)
    expect(textCardHeight('x'.repeat(280), 'note', false)).toBeGreaterThan(textCardHeight('x'.repeat(28), 'note', false))
    expect(textCardHeight('x'.repeat(100000), 'note', true)).toBe(480)
    expect(textCardHeight('Title', 'heading', false)).toBe(50)
  })
})

describe('FingerDraw', () => {
  it('stores a stroke as a box and points relative to its corner, and gives them back', () => {
    const f = inkFields([100, 200, 150, 260, 120, 300])
    expect(f).toMatchObject({ x: 100, y: 200, w: 50, h: 100 })
    const back = inkPoints({ x: f.x, y: f.y, body: f.body })
    expect(back).toEqual([100, 200, 150, 260, 120, 300])
  })
  it('keeps a long stroke within the point limit and keeps both ends', () => {
    const pts: number[] = []
    for (let i = 0; i < 2000; i++) pts.push(i * 3, Math.sin(i / 7) * 40)
    const thin = thinInk(pts)
    expect(thin.length / 2).toBeLessThanOrEqual(300)
    expect(thin.slice(0, 2)).toEqual([0, 0])
    expect(thin[thin.length - 2]).toBe(1999 * 3)
  })
  it('does not fail on a single touch or damaged text', () => {
    expect(inkFields([5, 5]).w).toBe(1)
    expect(inkPoints({ x: 0, y: 0, body: 'nonsense' })).toEqual([])
    expect(inkPoints({ x: 0, y: 0, body: '[1]' })).toEqual([])
  })
  it('finds a drawing near a touch', () => {
    expect(inkNear([0, 0, 100, 0], 50, 8, 10)).toBe(true)
    expect(inkNear([0, 0, 100, 0], 50, 30, 10)).toBe(false)
    expect(inkNear([10, 10], 12, 12, 5)).toBe(true)
  })
})

describe('colours', () => {
  it('converts between HSL and hex', () => {
    expect(hslToHex(0, 100, 50)).toBe('#FF0000')
    expect(hslToHex(120, 100, 25)).toBe('#008000')
    expect(hslToHex(0, 0, 100)).toBe('#FFFFFF')
    expect(hexToHsl('#0000FF')).toEqual({ h: 240, s: 100, l: 50 })
    expect(hexToHsl('#808080')).toMatchObject({ s: 0, l: 50 })
    expect(hexToHsl('nonsense')).toEqual({ h: 0, s: 0, l: 0 })
  })
  it('gives back the colour it was made from, within rounding', () => {
    const back = hslToHex(...(Object.values(hexToHsl('#3A8FD6')) as [number, number, number]))
    const d = (a: string, b: string) => Math.abs(parseInt(a, 16) - parseInt(b, 16))
    expect(d(back.slice(1, 3), '3A')).toBeLessThanOrEqual(3)
    expect(d(back.slice(3, 5), '8F')).toBeLessThanOrEqual(3)
    expect(d(back.slice(5, 7), 'D6')).toBeLessThanOrEqual(3)
  })
})

describe('remembering the place in a document', () => {
  const tops = [{ top: 8, height: 400 }, { top: 420, height: 400 }, { top: 832, height: 400 }]
  it('returns to the same spot even when the pane is narrower', () => {
    const cam = { x: -30, y: -(500 * 1.5), s: 1.5 }
    const spot = packView(cam, tops, 300)!
    expect(spot.page).toBe(1)
    expect(spot.frac).toBeCloseTo(0.2)
    const narrower = tops.map((t) => ({ top: t.top / 2, height: t.height / 2 }))
    const back = unpackView(spot, narrower, 150)!
    expect(back.s).toBe(1.5)
    expect(back.x).toBeCloseTo(-15)
    expect(-back.y / back.s).toBeCloseTo(210 + 0.2 * 200)
  })
  it('has no spot for an empty document or an unknown page', () => {
    expect(packView({ x: 0, y: 0, s: 1 }, [], 300)).toBeNull()
    expect(unpackView({ page: 9, frac: 0, s: 1, xr: 0 }, tops, 300)).toBeNull()
  })
  it('reads saved text safely', () => {
    expect(parseSpot(null)).toBeNull()
    expect(parseSpot('{oops')).toBeNull()
    expect(parseSpot('{"page":1,"frac":0.5,"s":2,"xr":-0.1}')).toEqual({ page: 1, frac: 0.5, s: 2, xr: -0.1, layout: 'split', strip: false, ws: false })
    expect(parseSpot('{"page":-1,"frac":0.5,"s":2,"xr":0}')).toBeNull()
    expect(parseSpot('{"page":0,"frac":0,"s":1,"xr":0,"layout":"board","strip":true,"ws":true}')).toMatchObject({ layout: 'board', strip: true, ws: true })
  })
})

describe('colour wheel maths', () => {
  it('round trips through HSV', () => {
    for (const hex of ['#FF3B30', '#16386F', '#34C759', '#FFFFFF', '#000000', '#7A3E00']) {
      const { h, s, v } = hexToHsv(hex)
      const back = hexToHsv(hsvToHex(h, s, v))
      expect(Math.abs(back.v - v)).toBeLessThanOrEqual(1)
      expect(Math.abs(back.s - s)).toBeLessThanOrEqual(2)
    }
  })
  it('gives pure primaries', () => {
    expect(hsvToHex(0, 100, 100)).toBe('#FF0000')
    expect(hsvToHex(120, 100, 100)).toBe('#00FF00')
    expect(hsvToHex(240, 100, 100)).toBe('#0000FF')
    expect(hsvToHex(0, 0, 100)).toBe('#FFFFFF')
    expect(hsvToHex(200, 50, 0)).toBe('#000000')
  })
  it('normalises typed hex values', () => {
    expect(normalizeHex('f80')).toBe('#FF8800')
    expect(normalizeHex(' #1a2b3c ')).toBe('#1A2B3C')
    expect(normalizeHex('12345')).toBeNull()
    expect(isHexColor('#12ABef')).toBe(true)
    expect(isHexColor('red')).toBe(false)
  })
  it('picks a readable text colour', () => {
    expect(readableOn('#FFE27A')).toBe('#0A1628')
    expect(readableOn('#16386F')).toBe('#FFFFFF')
  })
})

describe('source focus', () => {
  const e = { page: 3, rx: 0.1, ry: 0.25, rw: 0.5, rh: 0.125 }
  it('round trips a source position', () => {
    const f = parseFocus(focusParam(e))
    expect(f?.page).toBe(2)
    expect(f?.rect?.x).toBeCloseTo(0.1)
    expect(f?.rect?.h).toBeCloseTo(0.125)
  })
  it('accepts a bare page and rejects rubbish', () => {
    expect(parseFocus('1')).toEqual({ page: 0, rect: null })
    expect(parseFocus('x')).toBeNull()
    expect(parseFocus('0')).toBeNull()
    expect(parseFocus('')).toBeNull()
  })
  it('keeps the rectangle on the page', () => {
    expect(parseFocus('2:0.8:0.9:0.5:0.5')?.rect).toEqual({ x: 0.8, y: 0.9, w: expect.closeTo(0.2), h: expect.closeTo(0.1) })
  })
  it('centres the source rectangle on screen', () => {
    const tops = [{ top: 8, height: 502 }, { top: 522, height: 502 }]
    const v = focusView({ page: 1, rect: { x: 0.25, y: 0.5, w: 0.5, h: 0.1 } }, tops, { w: 400, h: 600 }, { pageWidth: 384, gutter: 8 }, { x: 0, y: 0, s: 1 })
    expect(v).not.toBeNull()
    const cx = 8 + 0.5 * 384
    const cy = 522 + 1 + 0.55 * 500
    expect((v?.x ?? 0) + cx * (v?.s ?? 1)).toBeCloseTo(200)
    expect((v?.y ?? 0) + cy * (v?.s ?? 1)).toBeCloseTo(252)
  })
  it('goes to the top of the page when there is no rectangle', () => {
    const v = focusView({ page: 1, rect: null }, [{ top: 8, height: 100 }, { top: 120, height: 100 }], { w: 400, h: 600 }, { pageWidth: 384, gutter: 8 }, { x: 0, y: 0, s: 2 })
    expect(v?.y).toBe(-120 * 2 + 16)
  })
  it('returns nothing for a page that is not there', () => {
    expect(focusView({ page: 5, rect: null }, [], { w: 400, h: 600 }, { pageWidth: 384, gutter: 8 }, { x: 0, y: 0, s: 1 })).toBeNull()
  })
  it('lists the sources on a page of one document', () => {
    const list = [
      entry({ id: 'a', docId: 'd1', page: 2, rx: 0.1, ry: 0.1, rw: 0.3, rh: 0.1 }),
      entry({ id: 'b', docId: 'd2', page: 2, rx: 0.1, ry: 0.1, rw: 0.3, rh: 0.1 }),
      entry({ id: 'c', docId: null, docName: 'Local', page: 2, rx: 0.2, ry: 0.2, rw: 0.3, rh: 0.1 }),
      entry({ id: 'd', docId: 'd1', page: 3, rx: 0.1, ry: 0.1, rw: 0.3, rh: 0.1 }),
      entry({ id: 'e', docId: 'd1', page: 2, rx: 0.1, ry: 0.1, rw: 0.3, rh: 0.1, deleted: true }),
    ]
    expect(sourceMarks(list, 'w', 'd1', 'Doc', 1).map((m) => m.id)).toEqual(['a'])
    expect(sourceMarks(list, 'w', null, 'Local', 1).map((m) => m.id)).toEqual(['c'])
  })
})

describe('canvas camera', () => {
  it('measures what is on the canvas', () => {
    const list = [entry({ id: 'a', x: 10, y: 20, w: 100, h: 50 }), entry({ id: 'b', x: 300, y: 200, w: 100, h: 80 }), entry({ id: 'l', kind: 'link' }), entry({ id: 'z', x: 9999, deleted: true })]
    expect(contentBounds(list, 'w')).toEqual({ x: 10, y: 20, w: 390, h: 260 })
    expect(contentBounds([], 'w')).toBeNull()
  })
  it('fits and centres a rectangle', () => {
    const c = fitCamera({ x: 0, y: 0, w: 400, h: 200 }, { w: 400, h: 300 }, 0.3, 2.5)
    expect(c.s).toBeCloseTo(352 / 400)
    expect(c.x + 200 * c.s).toBeCloseTo(200)
    expect(c.y + 100 * c.s).toBeCloseTo(150)
    expect(fitCamera({ x: 0, y: 0, w: 10, h: 10 }, { w: 400, h: 300 }, 0.3, 2.5).s).toBe(2.5)
  })
  it('centres a card without changing zoom', () => {
    const c = centerCamera({ x: 100, y: 100, w: 100, h: 60 }, { w: 300, h: 400 }, 1)
    expect(c).toEqual({ s: 1, x: 0, y: 70 })
  })
  it('keeps resized cards within limits', () => {
    expect(clampCardSize(20, 20, 'note')).toEqual({ w: 110, h: 56 })
    expect(clampCardSize(9000, 9000, 'excerpt')).toEqual({ w: 520, h: 720 })
    expect(clampCardSize(200, 10, 'heading').h).toBe(36)
  })
  it('bends a link towards its ends', () => {
    const c = linkCurve({ x: 0, y: 0 }, { x: 200, y: 0 })
    expect(c.mid.x).toBeCloseTo(100)
    expect(c.mid.y).toBeCloseTo(0)
    expect(c.c1.y).toBe(0)
  })
})

describe('source marks on the document', () => {
  const list = [
    entry({ id: 'a', docId: 'd1', page: 1, rx: 0.1, ry: 0.1, rw: 0.5, rh: 0.5 }),
    entry({ id: 'b', docId: 'd1', page: 1, rx: 0.2, ry: 0.2, rw: 0.1, rh: 0.1 }),
    entry({ id: 'c', docId: 'd1', page: 4, rx: 0.2, ry: 0.2, rw: 0.1, rh: 0.1 }),
    entry({ id: 'n', kind: 'note', docId: 'd1', page: 1, rx: 0.2, ry: 0.2, rw: 0.1, rh: 0.1 }),
    entry({ id: 'x', docId: 'd2', page: 1, rx: 0.2, ry: 0.2, rw: 0.1, rh: 0.1 }),
  ]
  it('lists every excerpt of the open document with its page', () => {
    expect(allSourceMarks(list, 'w', 'd1', 'Doc').map((m) => [m.id, m.page])).toEqual([['a', 0], ['b', 0], ['c', 3]])
  })
  it('finds the smallest mark under a touch', () => {
    const marks = allSourceMarks(list, 'w', 'd1', 'Doc').filter((m) => m.page === 0)
    expect(markAt(marks, 0.25, 0.25)).toBe('b')
    expect(markAt(marks, 0.5, 0.5)).toBe('a')
    expect(markAt(marks, 0.9, 0.9)).toBeNull()
  })
})

describe('ink that lives on a card', () => {
  it('does not stretch the canvas bounds', () => {
    const list = [
      entry({ id: 'a', x: 100, y: 100, w: 100, h: 50 }),
      entry({ id: 'i', kind: 'ink', fromId: 'a', x: 2, y: 3, w: 10, h: 10, body: JSON.stringify([0, 0, 5, 5]) }),
    ]
    expect(contentBounds(list, 'w')).toEqual({ x: 100, y: 100, w: 100, h: 50 })
  })
})

describe('text selection', () => {
  const word = (t: string, x: number, y: number, w = 40, h = 20) => ({ t, x, y, w, h })
  const page = toPageWords({
    width: 400,
    height: 400,
    words: [word('The', 20, 20), word('quick', 70, 20), word('brown', 120, 20), word('fox', 20, 60), word('jumps', 70, 60), word('over', 120, 60), word('dogs', 20, 100)],
  })
  it('orders words by line', () => {
    expect(page.words.map((w) => w.t).join(' ')).toBe('The quick brown fox jumps over dogs')
  })
  it('highlights only the words, line by line', () => {
    const rects = selectionRects(page, 1, 4)
    expect(rects).toHaveLength(2)
    expect(rects[0].x).toBeLessThan(0.2)
    expect(rects[0].x).toBeGreaterThan(0.15)
    expect(rects[0].x + rects[0].w).toBeGreaterThan(0.39)
    expect(rects[1].x + rects[1].w).toBeLessThan(0.29)
  })
  it('does not highlight blank space between lines', () => {
    const rects = selectionRects(page, 0, 6)
    expect(rects).toHaveLength(3)
    expect(pointInRects(rects, 0.2, 0.125)).toBe(false)
    expect(pointInRects(rects, 0.1, 0.07)).toBe(true)
  })
  it('works whichever way the finger moved', () => {
    expect(selectionRects(page, 4, 1)).toEqual(selectionRects(page, 1, 4))
    expect(selectionText(page, 4, 1)).toBe('quick brown\nfox jumps')
  })
  it('snaps to the nearest word only when it is close', () => {
    expect(wordNear(page, 25, 30)).toBe(0)
    expect(wordNear(page, 60, 200)).toBe(-1)
  })
  it('bounds the lines for the card', () => {
    const b = rectsBounds(selectionRects(page, 1, 4))
    expect(b?.y).toBeLessThan(0.06)
    expect(rectsBounds([])).toBeNull()
  })
})
