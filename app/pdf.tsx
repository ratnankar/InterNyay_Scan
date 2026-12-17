import { userMessage } from '@/utils/errors'
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { File } from 'expo-file-system'
import { downloadDocument } from '@/api/files'
import { useAllDocuments } from '@/api/queries'
import { markedPair } from '@/utils/docSearch'
import * as ImageManipulator from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import * as Print from 'expo-print'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type ViewInstance, useWindowDimensions } from 'react-native'
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler'
import Reanimated, { type SharedValue, useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated'
import PdfThumbnail, { PdfThumbnailErrorCodes } from 'react-native-pdf-thumbnail'
import { PressScale } from '@/components/PressScale'
import { ColorPopup } from '@/components/ColorPopup'
import { ActionSheet } from '@/components/Sheet'
import { type BoardHandle, WorkspaceBoard } from '@/components/WorkspaceBoard'
import { Canvas, LiveInk, LiveShapes, StrokeEl, liveStyle } from '@/components/StrokeEl'
import { EmptyState, Header, Screen } from '@/components/ui'
import { UndoRedo, usePen, type Pen } from '@/components/usePen'
import { clamp01, isDrawn, shapePaths, shortEdge, simplifyPoints, strokeNear, type Stroke } from '@/imaging/marks'
import type { Doc } from '@/api/types'
import type { EditPage } from '@/pipeline/types'
import { recognizeImage } from '@/ocr/recognize'
import { sharePdf } from '@/pdf/localPdf'
import { saveMarkedCopy } from '@/pdf/saveMarked'
import { useMarkup } from '@/store/markup'
import { useWorkspaces } from '@/store/workspace'
import { kvGet, kvSet } from '@/db'
import { cardHeightFor, cropBox, isUsableRect, normRect, packView, parseSpot, textCardHeight, tidyExcerptText, unpackView, type ViewSpot } from '@/workspace/logic'
import { CARD_WIDTH, type Entry, type Rect } from '@/workspace/types'
import { toFileUri } from '@/utils/format'
import { tap } from '@/utils/haptics'
import { type Theme, fonts, hit, space, useStyles, useTheme } from '@/theme'

type PageImage = { uri: string; width: number; height: number }

const MIN_ZOOM = 1
const MAX_ZOOM = 5
const STEP = 1.5
const WS_BLUE = '#2F80ED'
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
// Pixel limits for a drawn page: sharp when zoomed in, without using too much memory.
const PAGE_PX = 2400
const PAGE_MAX_HEIGHT = 3400
// How close the eraser has to be to a stroke, in screen points.
const ERASE_REACH = 14
const ERASE_MARK = 'rgba(255,59,48,0.55)'

// What is being drawn on one page right now, in that page's own points.
type Ink = { erasing: number[]; touch: { x: number; y: number } | null }
const NO_INK: Ink = { erasing: [], touch: null }

type PageProps = {
  item: PageImage
  index: number
  count: number
  near: boolean
  top: number
  w: number
  h: number
  editPage: EditPage | undefined
  ink: Ink
  liveInk: SharedValue<number[]>
  liveShape: SharedValue<number[][]>
  livePage: SharedValue<number>
  liveRect: SharedValue<number[]>
  rectPage: SharedValue<number>
  pen: Pen
  gutter: number
}

// One page of the document: its picture, the marks drawn on it, and what is being drawn right now on top.
// Strokes are drawn straight onto the page, so they appear at once and stay sharp at any zoom.
const ViewerPage = memo(function ViewerPage({ item, index, count, near, top, w, h, editPage, ink, liveInk, liveShape, livePage, liveRect, rectPage, pen, gutter }: PageProps) {
  const styles = useStyles(makeStyles)
  const cw = w
  const ch = h - 2
  const short = shortEdge(cw, ch)
  const toPx = (pts: number[]) => pts.map((v, j) => (j % 2 === 0 ? v * cw : v * ch))
  const strokes = editPage?.strokes
  const committed = useMemo(
    () => (strokes ? strokes.map((s, i) => <StrokeEl key={i} px={toPx(s.points)} size={Math.max(1, s.width * short)} {...liveStyle(s.kind, s.color)} />) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [strokes, cw, ch, short],
  )
  const ownInk = useDerivedValue(() => (livePage.get() === index ? liveInk.get() : []))
  const ownShape = useDerivedValue(() => (livePage.get() === index ? liveShape.get() : []))
  // The rectangle being dragged with the Select tool, in this page's own points
  const rectStyle = useAnimatedStyle(() => {
    const r = liveRect.get()
    if (rectPage.get() !== index) return { opacity: 0 }
    return { opacity: 1, left: Math.min(r[0], r[2]) * cw, top: Math.min(r[1], r[3]) * ch, width: Math.abs(r[2] - r[0]) * cw, height: Math.abs(r[3] - r[1]) * ch }
  })
  return (
    <View style={[styles.pageWrap, { left: gutter - 1, top, width: w + 2, height: h }]} accessibilityLabel={`Page ${index + 1} of ${count}`}>
      {/* Only the pages near the one on screen hold their picture, to save memory. */}
      {near ? <Image source={{ uri: item.uri }} style={styles.flex} resizeMode="contain" resizeMethod="scale" fadeDuration={0} /> : null}
      {near ? (
        <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
          {committed}
          <LiveInk points={ownInk} size={Math.max(1, pen.brush.width * short)} {...liveStyle(pen.brush.kind, pen.brush.color)} />
          <LiveShapes shapes={ownShape} size={Math.max(1, pen.brush.width * short)} {...liveStyle(pen.brush.kind, pen.brush.color)} />
          {editPage
            ? ink.erasing.map((i) =>
                editPage.strokes[i] ? <StrokeEl key={`e${i}`} px={toPx(editPage.strokes[i].points)} size={Math.max(1, editPage.strokes[i].width * short) + 6} color={ERASE_MARK} opacity={1} /> : null,
              )
            : null}
        </Canvas>
      ) : null}
      <Reanimated.View pointerEvents="none" style={[styles.selectRect, rectStyle]} />
    </View>
  )
})

export default function PdfViewer() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { uri, name, edit, docId, caseId, clientId, docType, page } = useLocalSearchParams<{ uri: string; name?: string; edit?: string; docId?: string; caseId?: string; clientId?: string; docType?: string; page?: string }>()
  const { width } = useWindowDimensions()
  const [pages, setPages] = useState<PageImage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [done, setDone] = useState(false)
  // Where the document sits: screen = (x, y) + scale * layout. Moving it never re-lays out the pages.
  const cam = useRef({ x: 0, y: 0, s: 1 })
  const camX = useSharedValue(0)
  const camY = useSharedValue(0)
  const camS = useSharedValue(1)
  const camStyle = useAnimatedStyle(() => ({ transform: [{ translateX: camX.get() }, { translateY: camY.get() }, { scale: camS.get() }] }))
  const box = useRef<ViewInstance>(null)
  const view = useRef({ left: 0, top: 0, w: 0, h: 0 })
  const tops = useRef<{ top: number; height: number }[]>([])
  const total = useRef(0)
  const frame = useRef(0)
  const [hud, setHud] = useState({ page: 0, percent: 100 })

  // The Workspace: the document, a strip of the case's documents and the workspace canvas side by side, with the
  // tool bar underneath. The pencil on a document opens it. Which tool is in hand decides what a finger does on the PDF.
  const [wsOn, setWsOn] = useState(edit === '1')
  const [tool, setTool] = useState<'none' | 'select' | 'pen'>('none')
  const [layout, setLayout] = useState<'split' | 'pdf' | 'board'>('split')
  // The strip of documents starts closed on a phone: the PDF and the workspace need the room
  const [stripOpen, setStripOpen] = useState(width >= 700)
  const [barOpen, setBarOpen] = useState(true)
  const [colorOpen, setColorOpen] = useState(false)
  const [photoMenu, setPhotoMenu] = useState(false)
  const [saving, setSaving] = useState(false)
  const { pen, tray } = usePen()
  const editing = wsOn && tool === 'pen'
  const selecting = wsOn && tool === 'select'
  const board = useRef<BoardHandle>(null)
  const wsLoaded = useWorkspaces((s) => s.loaded)
  const [wsId, setWsId] = useState<string | null>(null)
  // Where this document was left last time (kept per document on the phone)
  const spotKey = docId ? `pdf_spot_${docId}` : null
  const [saved, setSaved] = useState<ViewSpot | null>(null)
  const [savedReady, setSavedReady] = useState(!docId)
  const marks = useMarkup((s) => s.pages)
  const owner = useMarkup((s) => s.owner)
  const canUndo = useMarkup((s) => s.history.length > 0)
  const canRedo = useMarkup((s) => s.future.length > 0)
  const mine = owner === uri
  const editPages = mine ? marks : []
  const marked = editPages.filter((p) => p.strokes.length > 0 || p.texts.length > 0).length
  const [ink, setInk] = useState<{ page: number; ink: Ink }>({ page: -1, ink: NO_INK })
  const liveInk = useSharedValue<number[]>([])
  const liveShape = useSharedValue<number[][]>([])
  const livePage = useSharedValue(-1)
  const liveRect = useSharedValue<number[]>([0, 0, 0, 0])
  const rectPage = useSharedValue(-1)
  const [collecting, setCollecting] = useState(false)
  const [added, setAdded] = useState<string | null>(null)
  const env = useRef<{ editing: boolean; selecting: boolean; pen: Pen; pageWidth: number; gutter: number; uri: string; onSelect: (page: number, rect: Rect) => void }>({ editing, selecting, pen, pageWidth: 0, gutter: space.lg, uri, onSelect: () => undefined })

  // Page 1 appears as soon as it is drawn; the rest follow one by one while the person is already reading.
  useEffect(() => {
    let alive = true
    // A different file (Original <-> Marked) starts again from page 1.
    setPages(null)
    setFailed(false)
    setDone(false)
    // Drawn pages are copies of a private document, so they are deleted when the viewer closes.
    const drawn: string[] = []
    const discard = (file: string) => {
      try {
        new File(file).delete()
      } catch {
        // Already gone.
      }
    }
    void (async () => {
      try {
        if (!uri) throw new Error('missing file')
        for (let index = 0; alive; index++) {
          let page: PageImage
          try {
            page = await PdfThumbnail.generate(uri, index, { quality: 92, maxWidth: PAGE_PX, maxHeight: PAGE_MAX_HEIGHT })
          } catch (e) {
            const code = (e as { code?: string } | null)?.code
            if (index > 0 && code === PdfThumbnailErrorCodes.INVALID_PAGE) break
            throw e
          }
          if (!alive) return discard(page.uri)
          drawn.push(page.uri)
          setPages((cur) => [...(cur ?? []), page])
        }
      } catch {
        if (alive) setFailed(true)
      } finally {
        if (alive) setDone(true)
      }
    })()
    return () => {
      alive = false
      drawn.forEach(discard)
    }
  }, [uri])

  const share = async () => {
    try {
      if (uri) await sharePdf(new File(uri), name ?? 'Document')
    } catch (e) {
      Alert.alert('Could not share', userMessage(e, 'Please try again.'))
    }
  }

  const print = async () => {
    try {
      if (uri) await Print.printAsync({ uri })
    } catch (e) {
      Alert.alert('Could not print', userMessage(e, 'Please try again.'))
    }
  }

  // The pages already drawn are what gets marked up, so there is nothing to wait for. Pages that arrive later join them.
  useEffect(() => {
    if (!editing || !uri || !pages || pages.length === 0) return
    useMarkup.getState().ensure(uri, name ?? 'Document', pages)
  }, [editing, uri, name, pages])
  // The marked pages are only a working copy; they go when the viewer closes.
  useEffect(
    () => () => {
      if (useMarkup.getState().owner === env.current.uri) useMarkup.getState().reset()
    },
    [],
  )

  // Moves the document, keeping it inside the screen. The labels re-render only when their value changes.
  const rememberSpotRef = useRef<() => void>(() => undefined)
  const move = useCallback((x: number, y: number, s: number) => {
    const { w, h } = view.current
    const tall = total.current * s
    const next = {
      s,
      x: Math.min(0, Math.max(w - w * s, x)),
      y: tall <= h ? (h - tall) / 2 : Math.min(0, Math.max(h - tall, y)),
    }
    cam.current = next
    camX.set(next.x)
    camY.set(next.y)
    camS.set(next.s)
    const middle = (h / 2 - next.y) / s
    let page = tops.current.findIndex((t) => middle < t.top + t.height + space.md)
    if (page < 0) page = Math.max(0, tops.current.length - 1)
    const percent = Math.round(s * 100)
    setHud((cur) => (cur.page === page && cur.percent === percent ? cur : { page, percent }))
    rememberSpotRef.current()
  }, [camX, camY, camS])

  const stop = useCallback(() => cancelAnimationFrame(frame.current), [])
  useEffect(() => stop, [stop])

  // Keeps the document gliding after a quick swipe. Speeds are in points per millisecond.
  const fling = useCallback((vx: number, vy: number) => {
    let last = Date.now()
    const step = () => {
      const now = Date.now()
      const dt = Math.min(32, now - last)
      last = now
      const { x, y, s } = cam.current
      move(x + vx * dt, y + vy * dt, s)
      const slow = Math.pow(0.996, dt)
      vx *= slow
      vy *= slow
      if (Math.hypot(vx, vy) > 0.03) frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }, [move])

  // The zoom buttons keep the middle of the screen where it is.
  const zoomTo = (target: number) => {
    stop()
    const { x, y, s } = cam.current
    const next = clampZoom(target)
    const { w, h } = view.current
    move(w / 2 - ((w / 2 - x) / s) * next, h / 2 - ((h / 2 - y) / s) * next, next)
  }

  // One finger scrolls, two fingers zoom around the point between them. While marking up, one finger on a page
  // draws instead, and a second finger lays the pen down again and takes over the zoom and move.
  const gesture = useMemo(() => {
    let fingers = 0
    let start = { cx: 0, cy: 0, d: 1, x: 0, y: 0, s: 1 }
    type Draw = { page: number; action: 'free' | 'eraser' | 'shape' | 'select'; points: number[]; start: { x: number; y: number }; last: { x: number; y: number }; erased: Set<number> }
    let draw: Draw | null = null

    // ---- where a touch lands on the pages ----
    const pagePoint = (i: number, sx: number, sy: number, inside: boolean) => {
      const c = cam.current
      const t = tops.current[i]
      if (!t) return null
      const dx = (sx - c.x) / c.s
      const dy = (sy - c.y) / c.s
      const w = env.current.pageWidth
      const nx = (dx - env.current.gutter) / w
      const ny = (dy - t.top - 1) / (t.height - 2)
      if (inside && (nx < -0.02 || nx > 1.02 || ny < 0 || ny > 1)) return null
      return { x: clamp01(nx), y: clamp01(ny) }
    }
    const pageAt = (sy: number) => {
      const dy = (sy - cam.current.y) / cam.current.s
      const i = tops.current.findIndex((t) => dy >= t.top && dy <= t.top + t.height)
      return i < 0 ? null : i
    }
    const size = (i: number) => {
      const t = tops.current[i]
      return { w: env.current.pageWidth, h: t.height - 2 }
    }
    const model = (i: number) => useMarkup.getState().pages[i]
    const px = (i: number, p: { x: number; y: number }) => {
      const z = size(i)
      return [p.x * z.w, p.y * z.h]
    }
    const stagePath = (i: number, path: number[]) => {
      const z = size(i)
      return path.map((v, j) => (j % 2 === 0 ? v * z.w : v * z.h))
    }
    const shapeAt = (d: Draw, b: { x: number; y: number }) => {
      const pg = model(d.page)
      return shapePaths(env.current.pen.shape, d.start, b, pg.width, pg.height)
    }
    const eraseTo = (d: Draw, a: { x: number; y: number }, b: { x: number; y: number }) => {
      const pg = model(d.page)
      const z = size(d.page)
      const reach = ERASE_REACH / ((z.w / pg.width) * cam.current.s)
      const steps = Math.max(1, Math.ceil((Math.hypot((b.x - a.x) * z.w, (b.y - a.y) * z.h) * cam.current.s) / 6))
      const before = d.erased.size
      for (let k = 0; k <= steps; k++) {
        const x = a.x + ((b.x - a.x) * k) / steps
        const y = a.y + ((b.y - a.y) * k) / steps
        pg.strokes.forEach((st, i) => {
          if (!d.erased.has(i) && isDrawn(st) && strokeNear(st, x, y, reach, pg.width, pg.height)) d.erased.add(i)
        })
      }
      if (d.erased.size !== before) setInk((cur) => ({ page: d.page, ink: { ...cur.ink, erasing: [...d.erased] } }))
    }
    const show = (d: Draw, touch: { x: number; y: number } | null, patch: Partial<Ink>) => setInk({ page: d.page, ink: { ...NO_INK, touch, ...patch } })
    // After a stroke is lifted, the live ink stays up for one more frame so the committed stroke is already
    // drawn when it goes (no blink). A new touch in that frame keeps its own ink.
    let stamp = 0
    const clear = (later = false) => {
      draw = null
      const reset = () => {
        liveInk.set([])
        liveShape.set([])
        livePage.set(-1)
        rectPage.set(-1)
      }
      const mine = ++stamp
      if (later) requestAnimationFrame(() => (stamp === mine ? reset() : undefined))
      else reset()
      setInk((cur) => (cur.page === -1 ? cur : { page: -1, ink: NO_INK }))
    }

    const commitDraw = (d: Draw) => {
      if (d.action === 'select') {
        env.current.onSelect(d.page, normRect(d.start, d.last))
        return
      }
      const pg = model(d.page)
      if (!pg) return
      const brush = env.current.pen.brush
      if (d.action === 'free') {
        if (d.points.length < 4) return
        const stroke: Stroke = { kind: brush.kind, color: brush.color, width: brush.width, points: simplifyPoints(d.points, 0.0015) }
        useMarkup.getState().commit(pg.id, { strokes: [...pg.strokes, stroke], texts: pg.texts })
      } else if (d.action === 'eraser') {
        if (d.erased.size === 0) return
        useMarkup.getState().commit(pg.id, { strokes: pg.strokes.filter((_, i) => !d.erased.has(i)), texts: pg.texts })
      } else {
        const z = size(d.page)
        if (Math.hypot((d.last.x - d.start.x) * z.w, (d.last.y - d.start.y) * z.h) * cam.current.s < 8) return
        const added: Stroke[] = shapePaths(env.current.pen.shape, d.start, d.last, pg.width, pg.height).map((points) => ({ kind: brush.kind, color: brush.color, width: brush.width, points }))
        useMarkup.getState().commit(pg.id, { strokes: [...pg.strokes, ...added], texts: pg.texts })
      }
    }

    return {
      begin: (x: number, y: number, pointers: number) => {
        stop()
        fingers = 0
        draw = null
        stamp++
        if (!(env.current.editing || env.current.selecting) || pointers !== 1) return
        const sx = x - view.current.left
        const sy = y - view.current.top
        const i = pageAt(sy)
        const p = i === null ? null : pagePoint(i, sx, sy, true)
        if (i === null || !p || (!model(i) && !env.current.selecting)) return
        const tool = env.current.pen.tool
        const d: Draw = { page: i, action: env.current.selecting ? 'select' : tool === 'eraser' ? 'eraser' : tool === 'shape' ? 'shape' : 'free', points: [p.x, p.y], start: p, last: p, erased: new Set() }
        draw = d
        const touch = { x: sx, y: sy }
        if (d.action === 'select') {
          liveRect.set([p.x, p.y, p.x, p.y])
          rectPage.set(i)
        } else if (d.action === 'free') {
          liveInk.set(px(i, p))
          livePage.set(i)
        } else if (d.action === 'eraser') {
          show(d, touch, {})
          eraseTo(d, p, p)
        } else {
          show(d, touch, {})
          liveShape.set(shapeAt(d, p).map((path) => stagePath(i, path)))
          livePage.set(i)
        }
      },
      update: (x: number, y: number, pointers: number, zoom: number) => {
        if (pointers === 0) return
        if (draw) {
          if (pointers >= 2) {
            clear()
            fingers = 0
          } else {
            const d = draw
            const sx = x - view.current.left
            const sy = y - view.current.top
            const p = pagePoint(d.page, sx, sy, false)
            if (!p) return
            const touch = { x: sx, y: sy }
            if (d.action === 'select') {
              liveRect.set([d.start.x, d.start.y, p.x, p.y])
            } else if (d.action === 'free') {
              const z = size(d.page)
              // A touch that has barely moved adds nothing but weight to the stroke.
              if (Math.hypot((p.x - d.last.x) * z.w, (p.y - d.last.y) * z.h) < 0.75) return
              d.points.push(p.x, p.y)
              const q = px(d.page, p)
              liveInk.set([...liveInk.get(), q[0], q[1]])
            } else if (d.action === 'eraser') {
              eraseTo(d, d.last, p)
              setInk((cur) => ({ page: d.page, ink: { ...cur.ink, touch } }))
            } else liveShape.set(shapeAt(d, p).map((path) => stagePath(d.page, path)))
            d.last = p
            return
          }
        }
        const now = { cx: x - view.current.left, cy: y - view.current.top, d: zoom }
        const count = Math.min(2, pointers)
        if (count !== fingers) {
          fingers = count
          start = { ...now, ...cam.current }
          return
        }
        const s = count === 2 ? clampZoom(start.s * (now.d / start.d)) : start.s
        move(now.cx - ((start.cx - start.x) / start.s) * s, now.cy - ((start.cy - start.y) / start.s) * s, s)
      },
      end: (vx: number, vy: number) => {
        const d = draw
        if (d) {
          try {
            commitDraw(d)
          } finally {
            clear(true)
          }
          return
        }
        if (fingers === 1) fling(vx, vy)
      },
      cancel: () => clear(),
    }
  }, [move, stop, fling])

  const zoomNow = useRef(1)
  const lastSpeed = useRef({ x: 0, y: 0 })

  const dragPage = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    averageTouches: true,
    onBegin: (e) => gesture.begin(e.absoluteX, e.absoluteY, e.numberOfPointers),
    onUpdate: (e) => gesture.update(e.absoluteX, e.absoluteY, e.numberOfPointers, zoomNow.current),
    onDeactivate: (e) => {
      lastSpeed.current = { x: e.velocityX / 1000, y: e.velocityY / 1000 }
    },
    onFinalize: (e) => {
      const v = e.canceled ? { x: 0, y: 0 } : lastSpeed.current
      lastSpeed.current = { x: 0, y: 0 }
      gesture.end(v.x, v.y)
    },
  })

  const pinchPage = usePinchGesture({
    runOnJS: true,
    onActivate: () => {
      zoomNow.current = 1
    },
    onUpdate: (e) => {
      zoomNow.current = e.scale
    },
    onFinalize: () => {
      zoomNow.current = 1
    },
  })

  const touchPage = useSimultaneousGestures(dragPage, pinchPage)

  const onLayout = () => {
    box.current?.measureInWindow((left, top, w, h) => {
      view.current = { left, top, w, h }
      const { x, y, s } = cam.current
      move(x, y, s)
      jumpRef.current()
    })
  }

  // The PDF's own width: the whole screen, or just its pane next to the workspace
  const [paneW, setPaneW] = useState(0)
  const gutter = wsOn ? space.sm : space.lg
  const pageWidth = Math.max(80, (wsOn && paneW > 0 ? paneW : width) - gutter * 2)
  env.current = { editing, selecting, pen, pageWidth, gutter, uri, onSelect: (i, r) => void collect(i, r) }
  let end = space.sm
  tops.current = (pages ?? []).map((item) => {
    const height = (pageWidth * item.height) / item.width + 2
    const top = end
    end += height + space.md
    return { top, height }
  })
  total.current = (pages?.length ?? 0) > 0 ? end - space.md + space.sm : 0
  const count = `${pages?.length ?? 0}${done ? '' : '+'}`

  // Pages that finish drawing later make the document longer, so its position is checked again.
  useEffect(() => {
    const { x, y, s } = cam.current
    move(x, y, s)
  }, [pages, move])

  const pickTool = (next: 'select') => {
    tap()
    setColorOpen(false)
    setTool((cur) => (cur === next ? 'none' : next))
    // Selecting works on the document, so the document must be on screen
    if (layout === 'board') setLayout('split')
  }
  // A pen marks the PDF where the finger is on the PDF and draws on the workspace where the finger is on the workspace.
  // Tapping the pen that is in hand puts it down, so the pages and cards can be moved again.
  const pickPen = (id: 'pen' | 'highlight' | 'eraser') => {
    tap()
    setColorOpen(false)
    if (tool === 'pen' && tray.tool === id) {
      setTool('none')
      return
    }
    tray.onTool(id)
    setTool('pen')
  }
  const cycleLayout = () => {
    tap()
    setLayout((l) => (l === 'split' ? 'pdf' : l === 'pdf' ? 'board' : 'split'))
  }
  const openWorkspace = () => {
    tap()
    setWsOn(true)
  }
  // The workspace this document's excerpts go into (made on first use, after the saved ones are loaded)
  useEffect(() => {
    if (!wsOn || !wsLoaded || wsId) return
    setWsId(useWorkspaces.getState().forDocument(name ?? 'Document', caseId ? Number(caseId) : null).id)
  }, [wsOn, wsLoaded, wsId, name, caseId])

  // Cuts the dragged rectangle out of the page: its picture, and the text read from it, become a card in the workspace.
  const collect = async (pageIndex: number, rect: Rect) => {
    const shot = pages?.[pageIndex]
    const t = tops.current[pageIndex]
    if (!shot || !t || collecting || !isUsableRect(rect, env.current.pageWidth, t.height - 2)) return
    setCollecting(true)
    try {
      const box = cropBox(rect, shot.width, shot.height)
      const crop = await ImageManipulator.manipulateAsync(toFileUri(shot.uri), [{ crop: box }], { compress: 0.9, format: ImageManipulator.SaveFormat.JPEG })
      let text = ''
      try {
        text = tidyExcerptText((await recognizeImage(crop.uri, crop.width, crop.height, 'auto')).text)
      } catch {
        // A picture with no readable text still makes a good excerpt.
      }
      const small = await ImageManipulator.manipulateAsync(crop.uri, [{ resize: { width: Math.min(480, crop.width) } }], { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG, base64: true })
      const image = small.base64 && small.base64.length <= 390000 ? small.base64 : null
      const target = wsId ?? useWorkspaces.getState().forDocument(name ?? 'Document', caseId ? Number(caseId) : null).id
      useWorkspaces.getState().add(target, 'excerpt', {
        body: text,
        image,
        docId: docId ?? null,
        docName: name ?? 'Document',
        page: pageIndex + 1,
        rx: rect.x, ry: rect.y, rw: rect.w, rh: rect.h,
        w: CARD_WIDTH,
        h: text.length > 0 ? textCardHeight(text, 'excerpt', true) : cardHeightFor(crop.width, crop.height) + 28,
      })
      tap()
      setAdded(target)
    } catch (e) {
      Alert.alert('Could not collect that', userMessage(e, 'Please try again.'))
    } finally {
      setCollecting(false)
    }
  }
  useEffect(() => {
    if (!added) return
    const t = setTimeout(() => setAdded(null), 2500)
    return () => clearTimeout(t)
  }, [added])

  // Opening: go to the page an excerpt came from, else back to where the document was left last time
  const startPage = Number(page)
  const jumped = useRef(false)
  const jump = useCallback(() => {
    if (jumped.current || !savedReady || !pages || pages.length === 0 || view.current.h === 0) return
    if (wsOn && paneW === 0) return
    let target: { x: number; y: number; s: number } | null = null
    if (startPage > 0) {
      if (pages.length <= startPage || !tops.current[startPage]) return
      target = { x: cam.current.x, y: -tops.current[startPage].top * cam.current.s, s: cam.current.s }
    } else if (saved) {
      if (pages.length <= saved.page && !done) return
      target = unpackView(saved, tops.current, view.current.w)
    }
    jumped.current = true
    if (target) move(target.x, target.y, target.s)
  }, [startPage, pages, move, savedReady, saved, wsOn, paneW, done])
  const jumpRef = useRef(jump)
  jumpRef.current = jump
  useEffect(() => jump(), [jump])

  // Load the remembered place and the layout it was left in
  useEffect(() => {
    if (!spotKey) return
    let alive = true
    void kvGet(spotKey).then((raw) => {
      if (!alive) return
      const v = parseSpot(raw)
      if (v) {
        setSaved({ page: v.page, frac: v.frac, s: v.s, xr: v.xr })
        // Left in the Workspace: it opens in the Workspace again, laid out the same way
        if (v.ws) {
          setWsOn(true)
          setLayout(v.layout)
          setStripOpen(v.strip)
        }
      }
      setSavedReady(true)
    })
    return () => {
      alive = false
    }
  }, [spotKey])

  // Save the place a moment after it stops changing, and the layout whenever it changes
  const spotTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const spotNow = useRef({ wsOn, layout, stripOpen })
  spotNow.current = { wsOn, layout, stripOpen }
  const writeSpot = useCallback(() => {
    if (!spotKey || !jumped.current) return
    const spot = packView(cam.current, tops.current, view.current.w)
    if (spot) void kvSet(spotKey, JSON.stringify({ ...spot, layout: spotNow.current.layout, strip: spotNow.current.stripOpen, ws: spotNow.current.wsOn }))
  }, [spotKey])
  rememberSpotRef.current = () => {
    if (spotTimer.current) clearTimeout(spotTimer.current)
    spotTimer.current = setTimeout(writeSpot, 600)
  }
  useEffect(() => {
    rememberSpotRef.current()
  }, [wsOn, layout, stripOpen])
  useEffect(
    () => () => {
      if (spotTimer.current) clearTimeout(spotTimer.current)
      writeSpot()
    },
    [writeSpot],
  )

  // A photo taken (or chosen) here becomes a picture card in the workspace
  const addPhoto = async (fromCamera: boolean) => {
    setPhotoMenu(false)
    try {
      const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!perm.granted) {
        Alert.alert(fromCamera ? 'Camera is off' : 'Photos are off', 'Allow access in your phone settings to add a picture.')
        return
      }
      const shot = fromCamera ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.85 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85 })
      if (shot.canceled || shot.assets.length === 0) return
      setCollecting(true)
      const asset = shot.assets[0]
      let small = await ImageManipulator.manipulateAsync(asset.uri, [{ resize: { width: Math.min(640, asset.width) } }], { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG, base64: true })
      if ((small.base64?.length ?? 0) > 390000) small = await ImageManipulator.manipulateAsync(asset.uri, [{ resize: { width: Math.min(420, asset.width) } }], { compress: 0.5, format: ImageManipulator.SaveFormat.JPEG, base64: true })
      if (!small.base64 || small.base64.length > 390000) throw new Error('That picture is too large to add.')
      const target = wsId ?? useWorkspaces.getState().forDocument(name ?? 'Document', caseId ? Number(caseId) : null).id
      useWorkspaces.getState().add(target, 'excerpt', { body: '', image: small.base64, docName: 'Photo', w: CARD_WIDTH, h: cardHeightFor(small.width, small.height) + 28 })
      tap()
      setAdded(target)
    } catch (e) {
      Alert.alert('Could not add the picture', userMessage(e, 'Please try again.'))
    } finally {
      setCollecting(false)
    }
  }

  // Excerpt's source button: scroll the PDF to its page, or open the other document it came from
  const allDocs = useAllDocuments()
  const [switching, setSwitching] = useState(false)
  const openDoc = async (target: { id: string; name: string; caseId?: number | null; clientId?: number | null; type?: string | null }, pageIndex?: number) => {
    if (switching) return
    setSwitching(true)
    try {
      const file = await downloadDocument(target as Parameters<typeof downloadDocument>[0])
      router.replace({
        pathname: '/pdf',
        params: { uri: file.uri, name: target.name, edit: wsOn ? '1' : '', docId: target.id, caseId: target.caseId != null ? String(target.caseId) : '', clientId: target.clientId != null ? String(target.clientId) : '', docType: target.type ?? '', page: pageIndex != null ? String(pageIndex) : '' },
      })
    } catch (e) {
      Alert.alert('Could not open it', userMessage(e, 'Please try again.'))
    } finally {
      setSwitching(false)
    }
  }
  const goToSource = (entry: Entry) => {
    const index = Math.max(0, (entry.page ?? 1) - 1)
    if (entry.docId && entry.docId !== docId) {
      const doc = (allDocs.data ?? []).find((d) => d.id === entry.docId)
      if (!doc) return Alert.alert('Document not found', 'The document this was taken from is no longer in InterNyay.')
      return void openDoc(doc, index)
    }
    if (layout === 'board') setLayout('split')
    const t = tops.current[index]
    if (t) move(cam.current.x, -t.top * cam.current.s, cam.current.s)
  }
  const askOpenDoc = (target: Doc) => {
    if (target.id === docId) return
    if (marked > 0) {
      Alert.alert('Open another document?', 'The marks you added to this one will be lost unless you save a copy first.', [
        { text: 'Stay', style: 'cancel' },
        { text: 'Open', style: 'destructive', onPress: () => void openDoc(target) },
      ])
      return
    }
    void openDoc(target)
  }
  // The documents of the same case, shown down the left like LiquidText's document strip
  const strip = useMemo(() => {
    const here = (allDocs.data ?? []).filter((d) => (caseId ? String(d.caseId ?? '') === caseId : d.id === docId))
    return here.slice(0, 40)
  }, [allDocs.data, caseId, docId])

  const leave = () => {
    if (marked === 0) {
      router.back()
      return
    }
    Alert.alert('Leave without saving?', 'The marks you added will be lost. The original document is not changed either way.', [
      { text: 'Keep marking up', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => router.back() },
    ])
  }
  const leaveRef = useRef(leave)
  leaveRef.current = leave
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      leaveRef.current()
      return true
    })
    return () => sub.remove()
  }, [])

  // Saves a copy with the marks drawn in, on the phone and (for an InterNyay document) as a new document next to the original. The original is not changed.
  const saveCopy = async () => {
    setSaving(true)
    try {
      await saveMarkedCopy(
        useMarkup.getState().pages,
        name ?? 'Document',
        docId ? { docId, caseId: caseId ? Number(caseId) : null, clientId: clientId ? Number(clientId) : null, type: docType || null } : undefined,
      )
    } catch (e) {
      Alert.alert('Could not save a copy', userMessage(e, 'Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  // Original / Marked: shown when the document has a marked copy (or is one).
  const pair = useMemo(() => {
    const current = docId ? (allDocs.data ?? []).find((d) => d.id === docId) : undefined
    return current ? markedPair(current, allDocs.data ?? []) : null
  }, [docId, allDocs.data])
  const showing: 'original' | 'marked' = pair && docId === pair.marked.id ? 'marked' : 'original'
  // The row keeps its place while marking up (so the page never jumps), but cannot be used then.
  const locked = wsOn || marked > 0
  const switchTo = async (which: 'original' | 'marked') => {
    if (!pair || which === showing || switching || locked) return
    tap()
    const target = which === 'marked' ? pair.marked : pair.original
    setSwitching(true)
    try {
      const file = await downloadDocument(target)
      router.replace({
        pathname: '/pdf',
        params: { uri: file.uri, name: target.name, docId: target.id, caseId: target.caseId != null ? String(target.caseId) : '', clientId: target.clientId != null ? String(target.clientId) : '', docType: target.type ?? '' },
      })
    } catch (e) {
      Alert.alert('Could not open it', userMessage(e, 'Please try again.'))
    } finally {
      setSwitching(false)
    }
  }

  const readText = () => router.push({ pathname: '/ocr', params: { uri, name: name ?? 'Document', page: String(hud.page) } })

  const onPaneLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width
    if (w > 0) setPaneW(w)
  }

  // The document itself: its pages, or why they are not there
  const viewer =
    failed && (pages?.length ?? 0) === 0 ? (
      <EmptyState icon="file-text" title="This PDF could not be shown" message="You can still share or save it using the button at the top." />
    ) : pages === null || pages.length === 0 ? (
      <View style={styles.center}>
        <ActivityIndicator color={colors.bar} size="large" />
        <Text style={[type.small, styles.loading]}>Opening document…</Text>
      </View>
    ) : (
      <GestureDetector gesture={touchPage}>
        <View ref={box} style={styles.viewport} onLayout={onLayout}>
          <Reanimated.View style={[styles.sheet, { width: wsOn && paneW > 0 ? paneW : width, height: total.current }, camStyle]}>
            {pages.map((item, index) => (
              <ViewerPage
                key={`${index}-${item.uri}`}
                item={item}
                index={index}
                count={pages.length}
                near={Math.abs(index - hud.page) <= 2}
                top={tops.current[index].top}
                w={pageWidth}
                h={tops.current[index].height}
                editPage={editPages[index]}
                ink={ink.page === index ? ink.ink : NO_INK}
                liveInk={liveInk}
                liveShape={liveShape}
                livePage={livePage}
                liveRect={liveRect}
                rectPage={rectPage}
                pen={pen}
                gutter={gutter}
              />
            ))}
          </Reanimated.View>
        </View>
      </GestureDetector>
    )

  const originalMarked = pair ? (
    <View style={styles.switchRow} accessibilityRole="tablist">
      {(['original', 'marked'] as const).map((which) => (
        <PressScale
          key={which}
          onPress={() => void switchTo(which)}
          disabled={switching || locked}
          style={[styles.seg, showing === which && styles.segOn, locked && styles.off]}
          accessibilityRole="tab"
          accessibilityState={{ selected: showing === which }}
          accessibilityLabel={which === 'original' ? 'Show the original' : 'Show the marked copy'}
        >
          {switching && showing !== which ? <ActivityIndicator size="small" color={colors.ink} /> : <Text style={[styles.segText, showing === which && styles.segTextOn]}>{which === 'original' ? 'Original' : 'Marked'}</Text>}
        </PressScale>
      ))}
    </View>
  ) : null

  // ---- plain viewer ----
  if (!wsOn) {
    return (
      <Screen>
        <Header
          title={name ?? 'Document'}
          leftTitle
          onBack={leave}
          right={
            <View style={styles.actions}>
              <PressScale onPress={readText} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Read text (OCR)">
                <Text style={styles.ocr}>OCR</Text>
              </PressScale>
              {marked > 0 ? (
                <PressScale onPress={() => void saveCopy()} disabled={saving} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Save a copy with your marks">
                  {saving ? <ActivityIndicator color={colors.ink} /> : <Feather name="download" size={22} color={colors.ink} />}
                </PressScale>
              ) : null}
              <PressScale onPress={openWorkspace} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Open the workspace for this document">
                <Feather name="edit-3" size={22} color={colors.ink} />
              </PressScale>
              <PressScale onPress={() => void print()} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Print">
                <Feather name="printer" size={22} color={colors.ink} />
              </PressScale>
              <PressScale onPress={() => void share()} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Share or save PDF">
                <Feather name="share-2" size={22} color={colors.ink} />
              </PressScale>
            </View>
          }
        />
        {originalMarked}
        {viewer}
        {pages !== null && pages.length > 0 ? (
          <View style={styles.zoomBar}>
            <PressScale onPress={() => zoomTo(cam.current.s / STEP)} disabled={hud.percent <= MIN_ZOOM * 100} style={[styles.zoomBtn, hud.percent <= MIN_ZOOM * 100 && styles.off]} accessibilityRole="button" accessibilityLabel="Zoom out">
              <Feather name="zoom-out" size={22} color={colors.ink} />
            </PressScale>
            <Text style={styles.zoomText}>{`Page ${hud.page + 1} of ${count}  ·  ${hud.percent}%`}</Text>
            <PressScale onPress={() => zoomTo(cam.current.s * STEP)} disabled={hud.percent >= MAX_ZOOM * 100} style={[styles.zoomBtn, hud.percent >= MAX_ZOOM * 100 && styles.off]} accessibilityRole="button" accessibilityLabel="Zoom in">
              <Feather name="zoom-in" size={22} color={colors.ink} />
            </PressScale>
          </View>
        ) : null}
      </Screen>
    )
  }

  // ---- Workspace: document strip | PDF | workspace, tool bar underneath ----
  const showPdf = layout !== 'board'
  const showBoard = layout !== 'pdf'
  const tools: { id: 'pen' | 'highlight' | 'eraser'; icon: 'pen' | 'marker' | 'eraser'; label: string }[] = [
    { id: 'pen', icon: 'pen', label: 'Pen' },
    { id: 'highlight', icon: 'marker', label: 'Highlighter' },
    { id: 'eraser', icon: 'eraser', label: 'Eraser' },
  ]
  const penActive = (id: string) => tool === 'pen' && tray.tool === id
  return (
    <Screen>
      <View style={styles.wsRow}>
        {stripOpen ? (
          <View style={styles.strip}>
            <PressScale onPress={() => setPhotoMenu(true)} style={styles.stripAdd} accessibilityRole="button" accessibilityLabel="Add a photo to the workspace">
              {collecting ? <ActivityIndicator color={WS_BLUE} /> : <Feather name="plus" size={26} color={WS_BLUE} />}
            </PressScale>
            <Text style={styles.stripAddText}>Add Photo</Text>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.stripList}>
              {strip.map((d) => (
                <PressScale key={d.id} onPress={() => askOpenDoc(d)} style={styles.stripItem} accessibilityRole="button" accessibilityLabel={`Open ${d.name}`} accessibilityState={{ selected: d.id === docId }}>
                  <View style={[styles.stripPage, d.id === docId && styles.stripPageOn]}>
                    <Feather name="file-text" size={20} color={d.id === docId ? WS_BLUE : '#7A8798'} />
                  </View>
                  <Text style={[styles.stripName, d.id === docId && styles.stripNameOn]} numberOfLines={3}>
                    {d.name}
                  </Text>
                </PressScale>
              ))}
            </ScrollView>
          </View>
        ) : null}

        <View style={[styles.pane, !showPdf && styles.hidden]} onLayout={onPaneLayout}>
          <View style={styles.titleBar}>
            <PressScale onPress={leave} style={styles.titleBtn} accessibilityRole="button" accessibilityLabel="Back">
              <Feather name="chevron-left" size={22} color="#FFFFFF" />
            </PressScale>
            <Text style={styles.titleText} numberOfLines={1}>
              {name ?? 'Document'}
            </Text>
            {editing ? <UndoRedo canUndo={canUndo} canRedo={canRedo} onUndo={() => useMarkup.getState().undo()} onRedo={() => useMarkup.getState().redo()} /> : null}
            {marked > 0 ? (
              <PressScale onPress={() => void saveCopy()} disabled={saving} style={styles.titleBtn} accessibilityRole="button" accessibilityLabel="Save a copy with your marks">
                {saving ? <ActivityIndicator color="#FFFFFF" /> : <Feather name="download" size={20} color="#FFFFFF" />}
              </PressScale>
            ) : null}
          </View>
          {viewer}
        </View>

        <View style={[styles.boardPane, !showBoard && styles.hidden]}>
          {wsId ? (
            <WorkspaceBoard ref={board} workspaceId={wsId} inkTool={tool === 'pen' ? (tray.tool === 'highlight' || tray.tool === 'eraser' ? tray.tool : 'pen') : null} inkColor={tray.color} initialScale={0.8} onSource={goToSource} />
          ) : (
            <View style={styles.center}>
              <ActivityIndicator color={WS_BLUE} />
            </View>
          )}
        </View>

        <PressScale onPress={cycleLayout} style={[styles.handle, { marginLeft: (stripOpen ? 33 : 0) - 16 }]} accessibilityRole="button" accessibilityLabel={layout === 'split' ? 'Show only the document' : layout === 'pdf' ? 'Show only the workspace' : 'Show both'}>
          <Feather name={layout === 'split' ? 'code' : layout === 'pdf' ? 'chevrons-right' : 'chevrons-left'} size={16} color="#FFFFFF" />
        </PressScale>
        {selecting || added ? (
          <View style={styles.banner} pointerEvents="none">
            <Text style={styles.bannerText}>{added ? 'Added to your workspace' : 'Drag over text or a picture in the document'}</Text>
          </View>
        ) : null}
      </View>

      {colorOpen && barOpen ? (
        <>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setColorOpen(false)} accessibilityLabel="Close the colours" />
          <View style={styles.colorPop} pointerEvents="box-none">
            <ColorPopup value={tray.color} onPick={(c) => tray.onColor(c)} />
          </View>
        </>
      ) : null}

      {barOpen ? (
        <View style={styles.wsBar}>
          <PressScale onPress={() => { tap(); setStripOpen((v) => !v) }} style={styles.wsTool} accessibilityRole="button" accessibilityLabel={stripOpen ? 'Hide the document strip' : 'Show the document strip'} accessibilityState={{ selected: stripOpen }}>
            <Feather name="sidebar" size={20} color={stripOpen ? '#7FB4FF' : '#FFFFFF'} />
          </PressScale>
          <View style={styles.wsSep} />
          <PressScale onPress={() => pickTool('select')} style={[styles.wsTool, tool === 'select' && styles.wsToolOn]} accessibilityRole="button" accessibilityState={{ selected: tool === 'select' }} accessibilityLabel="Text Select">
            <MaterialCommunityIcons name="cursor-text" size={22} color={tool === 'select' ? '#16386F' : '#FFFFFF'} />
          </PressScale>
          <PressScale onPress={() => { tap(); if (layout === 'pdf') setLayout('split'); board.current?.addNote() }} onLongPress={() => { tap(); if (layout === 'pdf') setLayout('split'); board.current?.addHeading() }} style={styles.wsTool} accessibilityRole="button" accessibilityLabel="New InkBox" accessibilityHint="Press and hold for a heading">
            <MaterialCommunityIcons name="note-plus-outline" size={22} color="#FFFFFF" />
          </PressScale>
          <View style={styles.wsSep} />
          {tools.map((t) => (
            <PressScale key={t.id} onPress={() => pickPen(t.id)} style={[styles.wsTool, penActive(t.id) && styles.wsToolOn]} accessibilityRole="button" accessibilityState={{ selected: penActive(t.id) }} accessibilityLabel={t.label}>
              <MaterialCommunityIcons name={t.icon} size={22} color={penActive(t.id) ? '#16386F' : '#FFFFFF'} />
            </PressScale>
          ))}
          <PressScale onPress={() => { tap(); setColorOpen((v) => !v) }} style={styles.wsTool} accessibilityRole="button" accessibilityLabel="Colours" accessibilityState={{ expanded: colorOpen }}>
            <View style={[styles.wsColor, { backgroundColor: tray.color }]} />
          </PressScale>
          <View style={styles.wsSep} />
          <PressScale onPress={() => { tap(); setColorOpen(false); setBarOpen(false) }} style={styles.wsTool} accessibilityRole="button" accessibilityLabel="Hide the tool bar">
            <Feather name="chevron-down" size={22} color="#FFFFFF" />
          </PressScale>
        </View>
      ) : (
        <PressScale onPress={() => { tap(); setBarOpen(true) }} style={styles.wsFab} accessibilityRole="button" accessibilityLabel="Show the tool bar">
          <Feather name="edit-3" size={20} color="#FFFFFF" />
        </PressScale>
      )}

      <ActionSheet
        visible={photoMenu}
        title="Add a picture"
        actions={[
          { id: 'camera', label: 'Take a photo', icon: 'camera' },
          { id: 'library', label: 'Choose from gallery', icon: 'image' },
        ]}
        onSelect={(id) => void addPhoto(id === 'camera')}
        onClose={() => setPhotoMenu(false)}
      />
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  loading: { color: colors.inkSoft },
  actions: { flexDirection: 'row' },
  iconBtn: { width: hit, height: hit, alignItems: 'center', justifyContent: 'center' },
  viewport: { flex: 1, overflow: 'hidden' },
  sheet: { position: 'absolute', left: 0, top: 0, transformOrigin: 'top left' },
  pageWrap: { position: 'absolute', left: space.lg - 1, backgroundColor: colors.surface, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
  ocr: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.ink },
  selectRect: { position: 'absolute', borderWidth: 2, borderColor: colors.bar, backgroundColor: 'rgba(22,56,111,0.18)', opacity: 0 },
  banner: { position: 'absolute', left: space.lg, right: space.lg, bottom: space.xl + 24, minHeight: 40, borderRadius: 20, backgroundColor: colors.bar, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm },
  bannerText: { fontFamily: fonts.sansSemi, fontSize: 14, color: colors.white, textAlign: 'center' },
  zoomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.surface,
  },
  zoomBtn: { width: hit, height: hit, alignItems: 'center', justifyContent: 'center' },
  zoomText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  off: { opacity: 0.35 },
  wsRow: { flex: 1, flexDirection: 'row', backgroundColor: '#DCE7F6' },
  strip: { width: 62, alignItems: 'center', paddingTop: space.sm, backgroundColor: '#F2F5FA', borderRightWidth: 1, borderRightColor: colors.line },
  stripAdd: { width: 40, height: 40, borderRadius: 8, borderWidth: 1.5, borderColor: WS_BLUE, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  stripAddText: { fontFamily: fonts.sansMedium, fontSize: 10, color: '#3B4756', marginTop: 2, marginBottom: space.sm },
  stripList: { paddingBottom: space.md, gap: space.sm, alignItems: 'center' },
  stripItem: { width: 62, alignItems: 'center', gap: 2 },
  stripPage: { width: 44, height: 56, borderRadius: 4, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#C3D0E3', alignItems: 'center', justifyContent: 'center' },
  stripPageOn: { borderColor: WS_BLUE, borderWidth: 2, backgroundColor: '#E8F1FF' },
  stripName: { fontFamily: fonts.sans, fontSize: 9, lineHeight: 11, textAlign: 'center', color: '#3B4756' },
  stripNameOn: { color: WS_BLUE },
  pane: { flex: 1, backgroundColor: colors.surface },
  boardPane: { flex: 1 },
  hidden: { display: 'none' },
  titleBar: { flexDirection: 'row', alignItems: 'center', height: 36, paddingRight: space.xs, backgroundColor: WS_BLUE },
  titleBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  titleText: { flex: 1, fontFamily: fonts.sansSemi, fontSize: 13, color: '#FFFFFF' },
  handle: { position: 'absolute', alignSelf: 'center', bottom: space.md, left: '50%', width: 32, height: 24, borderRadius: 12, backgroundColor: 'rgba(58,63,71,0.88)', alignItems: 'center', justifyContent: 'center' },
  wsBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', alignSelf: 'center', margin: space.xs, paddingHorizontal: 6, height: 46, borderRadius: 23, backgroundColor: '#3A3F47' },
  wsTool: { width: 38, height: 38, marginHorizontal: 1, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  wsToolOn: { backgroundColor: '#FFFFFF' },
  wsSep: { width: 1, height: 22, marginHorizontal: 4, backgroundColor: 'rgba(255,255,255,0.25)' },
  wsColor: { width: 24, height: 24, borderRadius: 12, borderWidth: 2.5, borderColor: '#FFFFFF' },
  wsFab: { position: 'absolute', right: space.md, bottom: space.md, width: 44, height: 44, borderRadius: 22, backgroundColor: '#3A3F47', alignItems: 'center', justifyContent: 'center', elevation: 6 },
  colorPop: { position: 'absolute', left: 0, right: 0, bottom: 56, alignItems: 'center' },
  switchRow: {
    flexDirection: 'row',
    alignSelf: 'center',
    marginVertical: space.sm,
    padding: 3,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  seg: { minWidth: 104, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: colors.bar },
  segText: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.inkSoft },
  segTextOn: { color: colors.white },
})
