import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { File } from 'expo-file-system'
import { downloadDocument } from '@/api/files'
import { useAllDocuments } from '@/api/queries'
import { markedPair } from '@/utils/docSearch'
import * as ImageManipulator from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'
import * as Print from 'expo-print'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, Image, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent, type ViewInstance, useWindowDimensions } from 'react-native'
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler'
import Reanimated, { type SharedValue, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated'
import PdfThumbnail, { PdfThumbnailErrorCodes } from 'react-native-pdf-thumbnail'
import { PressScale } from '@/components/PressScale'
import { WorkspaceDock } from '@/components/WorkspaceDock'
import { ActionSheet } from '@/components/Sheet'
import { type BoardHandle, WorkspaceBoard } from '@/components/WorkspaceBoard'
import { Canvas, LiveInk, LiveShapes, StrokeEl, liveStyle } from '@/components/StrokeEl'
import { EmptyState, Header, Screen } from '@/components/ui'
import { UndoRedo, usePen, type Pen } from '@/components/usePen'
import { clamp01, isDrawn, shapePaths, shortEdge, simplifyPoints, strokeNear, type Stroke } from '@/imaging/marks'
import type { Doc } from '@/api/types'
import type { EditPage } from '@/pipeline/types'
import { recognizeImage } from '@/ocr/recognize'
import { joinWords, nearestWord } from '@/ocr/select'
import { Circle, Path } from '@shopify/react-native-skia'
import { loadLines, saveLines } from '@/workspace/sourceLines'
import { loadWords, saveWords } from '@/workspace/wordCache'
import { type PageWords, areaRects, pointInRects, rectsBounds, selectionRects, selectionText, toPageWords, wordNear, wordsInRect } from '@/workspace/textSelect'
import { sharePdf } from '@/pdf/localPdf'
import { saveMarkedCopy } from '@/pdf/saveMarked'
import { useMarkup } from '@/store/markup'
import { useWorkspaces } from '@/store/workspace'
import { kvGet, kvSet } from '@/db'
import { allSourceMarks, cardHeightFor, cropBox, focusParam, focusView, isUsableRect, markAt, normRect, packView, parseFocus, parseSpot, textCardHeight, tidyExcerptText, unpackView, type SourceFocus, type ViewSpot } from '@/workspace/logic'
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
const PAGE_PX = 2400
const PAGE_MAX_HEIGHT = 3400
const ERASE_REACH = 14
const ERASE_MARK = 'rgba(255,59,48,0.55)'

type Ink = { erasing: number[]; touch: { x: number; y: number } | null }
const NO_INK: Ink = { erasing: [], touch: null }
// rects are the lines of text the pick covers; fallback is true while only the dragged box is known (a picture, or text not read yet).
type MarkView = { id: string; rect: Rect; rects: Rect[]; bar: Rect; fallback: boolean }
const NO_MARKS: MarkView[] = []
const NO_RECTS: Rect[] = []
type WordState = PageWords | 'reading' | 'failed' | undefined
type MarkInfo = { id: string; page: number; rect: Rect }
const LINK_BAR = '#14B8A6' // teal, so it is never confused with the blue connector line
const RAIL = 14 // width of the overview rail beside the pages
const TICKS = ['#FFC400', '#2F80ED', '#34C759', '#FF6B6B'] as const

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
  flashRects: Rect[]
  flashOpacity: SharedValue<number>
  marks: MarkView[]
  sel: Rect[]
  pen: Pen
  gutter: number
}

const ViewerPage = memo(function ViewerPage({ item, index, count, near, top, w, h, editPage, ink, liveInk, liveShape, livePage, liveRect, rectPage, flashRects, flashOpacity, marks, sel, pen, gutter }: PageProps) {
  const styles = useStyles(makeStyles)
  const cw = w
  const ch = h - 2
  const short = shortEdge(cw, ch)
  const toPx = (pts: number[]) => pts.map((v, j) => (j % 2 === 0 ? v * cw : v * ch))
  const strokes = editPage?.strokes
  const committed = useMemo(
    () => (strokes ? strokes.map((s, i) => <StrokeEl key={i} px={toPx(s.points)} size={Math.max(1, s.width * short)} {...liveStyle(s.kind, s.color)} />) : null),
    [strokes, cw, ch, short],
  )
  const ownInk = useDerivedValue(() => (livePage.get() === index ? liveInk.get() : []))
  const ownShape = useDerivedValue(() => (livePage.get() === index ? liveShape.get() : []))
  const rectStyle = useAnimatedStyle(() => {
    const r = liveRect.get()
    if (rectPage.get() !== index) return { opacity: 0 }
    return { opacity: 1, left: Math.min(r[0], r[2]) * cw, top: Math.min(r[1], r[3]) * ch, width: Math.abs(r[2] - r[0]) * cw, height: Math.abs(r[3] - r[1]) * ch }
  })
  const flashStyle = useAnimatedStyle(() => ({ opacity: flashOpacity.get() }))
  return (
    <View style={[styles.pageWrap, { left: gutter - 1, top, width: w + 2, height: h }]} accessibilityLabel={`Page ${index + 1} of ${count}`}>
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
      {near
        ? marks.flatMap((m) => [
            ...m.rects.map((r, k) => <View key={`${m.id}:${k}`} pointerEvents="none" style={[m.fallback ? styles.sourceBox : styles.sourceMark, { left: r.x * cw, top: r.y * ch, width: r.w * cw, height: r.h * ch }]} />),
            <View key={`${m.id}:bar`} pointerEvents="none" style={[styles.linkBar, { left: cw - 6, top: m.rects.length > 0 ? Math.min(...m.rects.map((r) => r.y)) * ch : m.rect.y * ch, height: Math.max(8, (m.rects.length > 0 ? Math.max(...m.rects.map((r) => r.y + r.h)) - Math.min(...m.rects.map((r) => r.y)) : m.rect.h) * ch) }]} />,
          ])
        : null}
      {near ? sel.map((r, k) => <View key={`s${k}`} pointerEvents="none" style={[styles.selMark, { left: r.x * cw, top: r.y * ch, width: r.w * cw, height: r.h * ch }]} />) : null}
      <Reanimated.View pointerEvents="none" style={[styles.selectRect, rectStyle]} />
      {flashRects.length > 0 ? (
        <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, flashStyle]}>
          {flashRects.map((r, k) => (
            <View key={k} style={[styles.flash, { left: r.x * cw - 3, top: r.y * ch - 2, width: r.w * cw + 6, height: r.h * ch + 4 }]} />
          ))}
        </Reanimated.View>
      ) : null}
    </View>
  )
})

function connectorPath(a: { x: number; y: number }, b: { x: number; y: number }) {
  const k = Math.max(40, Math.abs(a.x - b.x) * 0.45)
  const dir = a.x >= b.x ? 1 : -1
  return `M${a.x} ${a.y} C${a.x - dir * k} ${a.y} ${b.x + dir * k} ${b.y} ${b.x} ${b.y}`
}

export default function PdfViewer() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { uri, name, edit, docId, caseId, clientId, docType, focus: focusRaw, mark: markRaw } = useLocalSearchParams<{ uri: string; name?: string; edit?: string; docId?: string; caseId?: string; clientId?: string; docType?: string; focus?: string; mark?: string }>()
  const { width } = useWindowDimensions()
  const [pages, setPages] = useState<PageImage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [done, setDone] = useState(false)
  const cam = useRef({ x: 0, y: 0, s: 1 })
  const camX = useSharedValue(0)
  const camY = useSharedValue(0)
  const camS = useSharedValue(1)
  const camStyle = useAnimatedStyle(() => ({ transform: [{ translateX: camX.get() }, { translateY: camY.get() }, { scale: camS.get() }] }))
  const totalSV = useSharedValue(0)
  const viewHSV = useSharedValue(0)
  const thumbStyle = useAnimatedStyle(() => {
    const h = viewHSV.get()
    const tall = totalSV.get() * camS.get()
    if (h <= 0 || tall <= 0) return { opacity: 0, height: 0 }
    // Same scale as the ticks, so the pill always sits over the part of the rail you are looking at.
    const th = Math.min(h, Math.max(28, (h * h) / tall))
    const at = Math.min(h - th, Math.max(0, (-camY.get() / tall) * h))
    return { opacity: 1, height: th, transform: [{ translateY: at }] }
  })
  const box = useRef<ViewInstance>(null)
  const view = useRef({ left: 0, top: 0, w: 0, h: 0 })
  const tops = useRef<{ top: number; height: number }[]>([])
  const total = useRef(0)
  const frame = useRef(0)
  const [hud, setHud] = useState({ page: 0, percent: 100 })

  const [wsOn, setWsOn] = useState(edit === '1')
  const [tool, setTool] = useState<'none' | 'select' | 'pen'>('none')
  const [layout, setLayout] = useState<'split' | 'pdf' | 'board'>('split')
  const [stripOpen, setStripOpen] = useState(width >= 700)
  const [boardHist, setBoardHist] = useState({ canUndo: false, canRedo: false })
  const [photoMenu, setPhotoMenu] = useState(false)
  const [saving, setSaving] = useState(false)
  const { pen, tray } = usePen()
  const editing = wsOn && tool === 'pen'
  const selecting = wsOn && tool === 'select'
  const board = useRef<BoardHandle>(null)
  const wsLoaded = useWorkspaces((s) => s.loaded)
  const [wsId, setWsId] = useState<string | null>(null)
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
  const flashOpacity = useSharedValue(0)
  const [flash, setFlash] = useState<{ page: number; rects: Rect[] } | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [collecting, setCollecting] = useState(false)
  const [textSel, setTextSel] = useState<{ page: number; rects: Rect[] } | null>(null)
  const [wordsTick, setWordsTick] = useState(0)
  const wordsRef = useRef<Record<number, WordState>>({})
  const ocrChain = useRef<Promise<void>>(Promise.resolve())
  const lastSel = useRef({ page: -1, a: -1, b: -1 })
  // null means the lines were looked for and none were saved (older picks, or a picture).
  const [lineMap, setLineMap] = useState<Record<string, Rect[] | null>>({})
  const lineMapRef = useRef<Record<string, Rect[] | null>>({})
  lineMapRef.current = lineMap
  const backfilled = useRef(new Set<string>())
  const triedLines = useRef(new Set<string>())
  const [connector, setConnector] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null)
  const connectorOpacity = useSharedValue(0)
  const connectorStyle = useAnimatedStyle(() => ({ opacity: connectorOpacity.get() }))
  const rowRef = useRef<ViewInstance>(null)
  const [added, setAdded] = useState<string | null>(null)
  const env = useRef<{ editing: boolean; selecting: boolean; pen: Pen; pageWidth: number; gutter: number; uri: string; marks: Record<number, MarkView[]>; words: (page: number) => WordState; onSelect: (page: number, rect: Rect) => void; onMark: (id: string) => void; onTextSel: (page: number, a: number, b: number) => void; onTextDone: (page: number, a: number, b: number) => void; onTextClear: () => void }>({ editing, selecting, pen, pageWidth: 0, gutter: space.lg, uri, marks: {}, words: () => undefined, onSelect: () => undefined, onMark: () => undefined, onTextSel: () => undefined, onTextDone: () => undefined, onTextClear: () => undefined })

  useEffect(() => {
    let alive = true
    setPages(null)
    setFailed(false)
    setDone(false)
    jumped.current = false
    setSaved(null)
    setSavedReady(!docId)
    cam.current = { x: 0, y: 0, s: 1 }
    camX.set(0)
    camY.set(0)
    camS.set(1)
    flashOpacity.set(0)
    setFlash(null)
    backfilled.current = new Set()
    triedLines.current = new Set()
    setLineMap({})
    wordsRef.current = {}
    lastSel.current = { page: -1, a: -1, b: -1 }
    setTextSel(null)
    setWordsTick((n) => n + 1)
    const drawn: string[] = []
    const discard = (file: string) => {
      try {
        new File(file).delete()
      } catch {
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

  useEffect(() => {
    if (!editing || !uri || !pages || pages.length === 0) return
    useMarkup.getState().ensure(uri, name ?? 'Document', pages)
  }, [editing, uri, name, pages])
  useEffect(
    () => () => {
      if (useMarkup.getState().owner === env.current.uri) useMarkup.getState().reset()
    },
    [],
  )

  const rememberSpotRef = useRef<() => void>(() => undefined)
  const move = useCallback((x: number, y: number, s: number) => {
    const { w, h } = view.current
    const tall = total.current * s
    const next = {
      s,
      x: Math.min(0, Math.max(w - w * s, x)),
      y: tall <= h ? 0 : Math.min(0, Math.max(h - tall, y)),
    }
    cam.current = next
    totalSV.set(total.current)
    viewHSV.set(h)
    camX.set(next.x)
    camY.set(next.y)
    camS.set(next.s)
    const middle = (h / 2 - next.y) / s
    let page = tops.current.findIndex((t) => middle < t.top + t.height + space.md)
    if (page < 0) page = Math.max(0, tops.current.length - 1)
    const percent = Math.round(s * 100)
    setHud((cur) => (cur.page === page && cur.percent === percent ? cur : { page, percent }))
    rememberSpotRef.current()
  }, [camX, camY, camS, totalSV, viewHSV])

  const stop = useCallback(() => cancelAnimationFrame(frame.current), [])
  useEffect(() => stop, [stop])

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

  const zoomTo = (target: number) => {
    stop()
    const { x, y, s } = cam.current
    const next = clampZoom(target)
    const { w, h } = view.current
    move(w / 2 - ((w / 2 - x) / s) * next, h / 2 - ((h / 2 - y) / s) * next, next)
  }

  const gesture = useMemo(() => {
    let fingers = 0
    let start = { cx: 0, cy: 0, d: 1, x: 0, y: 0, s: 1 }
    type Draw = { page: number; action: 'free' | 'eraser' | 'shape' | 'select' | 'text'; points: number[]; start: { x: number; y: number }; last: { x: number; y: number }; erased: Set<number>; a: number; b: number }
    let draw: Draw | null = null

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
      if (d.action === 'text') {
        env.current.onTextDone(d.page, d.a, d.b)
        return
      }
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
        let textStart = -1
        if (env.current.selecting) {
          const tw = env.current.words(i)
          if (tw === undefined || tw === 'reading') return
          if (tw !== 'failed') textStart = wordNear(tw, p.x * tw.width, p.y * tw.height)
        }
        const d: Draw = { page: i, action: env.current.selecting ? (textStart >= 0 ? 'text' : 'select') : tool === 'eraser' ? 'eraser' : tool === 'shape' ? 'shape' : 'free', points: [p.x, p.y], start: p, last: p, erased: new Set(), a: textStart, b: textStart }
        draw = d
        const touch = { x: sx, y: sy }
        if (d.action === 'text') {
          env.current.onTextSel(i, d.a, d.b)
        } else if (d.action === 'select') {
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
            if (draw.action === 'text') env.current.onTextClear()
            clear()
            fingers = 0
          } else {
            const d = draw
            const sx = x - view.current.left
            const sy = y - view.current.top
            const p = pagePoint(d.page, sx, sy, false)
            if (!p) return
            const touch = { x: sx, y: sy }
            if (d.action === 'text') {
              const tw = env.current.words(d.page)
              if (tw && typeof tw === 'object') {
                const idx = nearestWord(tw.words, p.x * tw.width, p.y * tw.height)
                if (idx >= 0 && idx !== d.b) {
                  d.b = idx
                  env.current.onTextSel(d.page, d.a, d.b)
                }
              }
            } else if (d.action === 'select') {
              liveRect.set([d.start.x, d.start.y, p.x, p.y])
            } else if (d.action === 'free') {
              const z = size(d.page)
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
      cancel: () => {
        env.current.onTextClear()
        clear()
      },
      tap: (x: number, y: number) => {
        if (env.current.editing || env.current.selecting) return
        const sx = x - view.current.left
        const sy = y - view.current.top
        const i = pageAt(sy)
        if (i === null) return
        const p = pagePoint(i, sx, sy, true)
        const list = env.current.marks[i]
        if (!p || !list) return
        const id = markAt(list.filter((m) => pointInRects(m.rects, p.x, p.y) || pointInRects([m.bar], p.x, p.y)), p.x, p.y)
        if (id) env.current.onMark(id)
      },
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

  const tapPage = useTapGesture({
    runOnJS: true,
    maxDistance: 10,
    onActivate: (e) => gesture.tap(e.absoluteX, e.absoluteY),
  })

  const touchPage = useSimultaneousGestures(dragPage, pinchPage, tapPage)

  const onLayout = () => {
    box.current?.measureInWindow((left, top, w, h) => {
      view.current = { left, top, w, h }
      const { x, y, s } = cam.current
      move(x, y, s)
      jumpRef.current()
      pendingRef.current()
    })
  }

  const [paneW, setPaneW] = useState(0)
  const gutter = wsOn ? RAIL + space.xs : space.lg
  const pageWidth = Math.max(80, (wsOn && paneW > 0 ? paneW : width) - gutter * 2)
  const markList = useWorkspaces((st) => (wsOn && wsId ? JSON.stringify(allSourceMarks(st.entries, wsId, docId ?? null, name ?? null)) : ''))
  useEffect(() => {
    if (!markList) return
    const fresh = (JSON.parse(markList) as MarkInfo[]).map((m) => m.id).filter((id) => !triedLines.current.has(id))
    if (fresh.length === 0) return
    fresh.forEach((id) => triedLines.current.add(id))
    void Promise.all(fresh.map(async (id) => [id, await loadLines(id)] as const)).then((got) => {
      setLineMap((cur) => ({ ...cur, ...Object.fromEntries(got) }))
    })
  }, [markList])
  const markPages = useMemo(() => {
    const out: Record<number, MarkView[]> = {}
    if (!markList) return out
    for (const m of JSON.parse(markList) as MarkInfo[]) {
      const lines = lineMap[m.id]
      const rects = lines && lines.length > 0 ? lines : [m.rect]
      const b = rectsBounds(rects) ?? m.rect
      ;(out[m.page] ??= []).push({ id: m.id, rect: b, rects, bar: { x: 0.955, y: b.y, w: 0.045, h: b.h }, fallback: !(lines && lines.length > 0) })
    }
    return out
  }, [markList, lineMap])
  env.current = { editing, selecting, pen, pageWidth, gutter, uri, marks: markPages,
    words: (i) => wordsRef.current[i],
    onSelect: (i, r) => void collect(i, r),
    onMark: (id) => focusCard(id),
    onTextSel: (i, a, b) => showTextSel(i, a, b),
    onTextDone: (i, a, b) => finishText(i, a, b),
    onTextClear: () => clearTextSel(),
  }
  let end = space.sm
  tops.current = (pages ?? []).map((item) => {
    const height = (pageWidth * item.height) / item.width + 2
    const top = end
    end += height + space.md
    return { top, height }
  })
  total.current = (pages?.length ?? 0) > 0 ? end - space.md + space.sm : 0
  const count = `${pages?.length ?? 0}${done ? '' : '+'}`

  useEffect(() => {
    const { x, y, s } = cam.current
    move(x, y, s)
  }, [pages, move])

  const pickTool = (next: 'select') => {
    tap()
    setTool((cur) => (cur === next ? 'none' : next))
    if (layout === 'board') setLayout('split')
  }
  const pickPen = (id: 'pen' | 'highlight' | 'eraser') => {
    tap()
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
  useEffect(() => {
    if (!wsOn || !wsLoaded || wsId) return
    setWsId(useWorkspaces.getState().forDocument(name ?? 'Document', caseId ? Number(caseId) : null).id)
  }, [wsOn, wsLoaded, wsId, name, caseId])

  const collect = async (pageIndex: number, rect: Rect, known?: string, lines?: Rect[]) => {
    const shot = pages?.[pageIndex]
    const t = tops.current[pageIndex]
    if (!shot || !t || collecting || (known === undefined && !isUsableRect(rect, env.current.pageWidth, t.height - 2))) {
      setTextSel(null)
      return
    }
    setCollecting(true)
    try {
      // A dragged box over text takes its words from the page text already read: no waiting, and the highlight hugs the lines.
      let text = known
      let marks = lines
      if (text === undefined) {
        const tw = wordsRef.current[pageIndex]
        if (tw && typeof tw === 'object') {
          const inside = wordsInRect(tw, rect)
          if (inside.length > 0) {
            text = tidyExcerptText(joinWords(tw.words, inside))
            marks = areaRects(tw, rect)
          }
        }
      }
      const target = wsId ?? useWorkspaces.getState().forDocument(name ?? 'Document', caseId ? Number(caseId) : null).id
      const box = cropBox(rect, shot.width, shot.height)
      const source = { docId: docId ?? null, docName: name ?? 'Document', page: pageIndex + 1, rx: rect.x, ry: rect.y, rw: rect.w, rh: rect.h, w: CARD_WIDTH }
      const crop = async () => {
        const full = await ImageManipulator.manipulateAsync(toFileUri(shot.uri), [{ crop: box }], { compress: 0.9, format: ImageManipulator.SaveFormat.JPEG })
        const small = await ImageManipulator.manipulateAsync(full.uri, [{ resize: { width: Math.min(480, full.width) } }], { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG, base64: true })
        return { full, image: small.base64 && small.base64.length <= 390000 ? small.base64 : null }
      }
      if (text !== undefined && text.length > 0) {
        // Text: the card is on the board straight away; its picture is cut out afterwards.
        const made = useWorkspaces.getState().add(target, 'excerpt', { ...source, body: text, image: null, h: textCardHeight(text, 'excerpt', true) })
        if (marks && marks.length > 0) {
          setLineMap((cur) => ({ ...cur, [made.id]: marks }))
          void saveLines(made.id, marks)
        }
        tap()
        setAdded(target)
        setTextSel(null)
        setCollecting(false)
        void crop().then(({ image }) => (image ? useWorkspaces.getState().update(made.id, { image }) : undefined)).catch(() => undefined)
        return
      }
      // A picture: the cut-out is the card, so it has to exist first; any text in it is read afterwards.
      const { full, image } = await crop()
      const made = useWorkspaces.getState().add(target, 'excerpt', { ...source, body: '', image, h: cardHeightFor(full.width, full.height) + 28 })
      tap()
      setAdded(target)
      setTextSel(null)
      setCollecting(false)
      void recognizeImage(full.uri, full.width, full.height, 'auto')
        .then((r) => {
          const read = tidyExcerptText(r.text)
          if (read.length > 0) useWorkspaces.getState().update(made.id, { body: read, h: textCardHeight(read, 'excerpt', true) })
        })
        .catch(() => undefined)
    } catch (e) {
      Alert.alert('Could not collect that', userMessage(e, 'Please try again.'))
    } finally {
      setCollecting(false)
      setTextSel(null)
    }
  }

  const showTextSel = (page: number, a: number, b: number) => {
    const last = lastSel.current
    if (last.page === page && last.a === a && last.b === b) return
    lastSel.current = { page, a, b }
    const tw = wordsRef.current[page]
    if (!tw || typeof tw !== 'object') return
    setTextSel({ page, rects: selectionRects(tw, a, b) })
  }
  const clearTextSel = () => {
    lastSel.current = { page: -1, a: -1, b: -1 }
    setTextSel(null)
  }
  const finishText = (page: number, a: number, b: number) => {
    const tw = wordsRef.current[page]
    lastSel.current = { page: -1, a: -1, b: -1 }
    if (!tw || typeof tw !== 'object') return setTextSel(null)
    const rects = selectionRects(tw, a, b)
    const bounds = rectsBounds(rects)
    const text = tidyExcerptText(selectionText(tw, a, b))
    if (!bounds || text.length === 0) return setTextSel(null)
    void collect(page, bounds, text, rects)
  }

  const ensureWords = useCallback(
    (index: number) => {
      const shot = pages?.[index]
      if (!shot || wordsRef.current[index] !== undefined) return
      wordsRef.current[index] = 'reading'
      setWordsTick((n) => n + 1)
      const owner = uri
      const done = (state: WordState) => {
        if (env.current.uri !== owner) return
        wordsRef.current[index] = state
        setWordsTick((n) => n + 1)
      }
      const read = () => {
        ocrChain.current = ocrChain.current.then(async () => {
          if (env.current.uri !== owner) return
          try {
            const page = await recognizeImage(toFileUri(shot.uri), shot.width, shot.height, 'auto')
            done(toPageWords({ width: shot.width, height: shot.height, words: page.words }))
            if (docId) void saveWords(docId, index, shot.width, shot.height, page.words)
          } catch {
            done('failed')
          }
        })
      }
      // A page read before comes straight from the phone; only new pages wait in line for the reader.
      if (!docId) return read()
      void loadWords(docId, index, shot.width, shot.height).then((cached) => {
        if (cached) done(toPageWords({ width: shot.width, height: shot.height, words: cached }))
        else read()
      })
    },
    [pages, uri, docId],
  )
  // As soon as the workspace is open the pages around the one on screen are read, so picking text never waits.
  useEffect(() => {
    if (!wsOn || !pages) return
    for (const i of [hud.page, hud.page + 1, hud.page - 1, hud.page + 2]) if (i >= 0 && i < pages.length) ensureWords(i)
  }, [wsOn, pages, hud.page, ensureWords])
  const wordState = wordsTick >= 0 ? wordsRef.current[hud.page] : undefined
  const reading = selecting && (wordState === undefined || wordState === 'reading')

  // Picks made as a dragged box (or before tight highlights existed) get their lines of text from the page words once those are read.
  useEffect(() => {
    if (!markList || wordsTick < 0) return
    const found: Record<string, Rect[]> = {}
    for (const m of JSON.parse(markList) as MarkInfo[]) {
      if (lineMapRef.current[m.id] !== null || backfilled.current.has(m.id)) continue
      const tw = wordsRef.current[m.page]
      if (!tw || typeof tw !== 'object') continue
      backfilled.current.add(m.id)
      const lines = areaRects(tw, m.rect)
      if (lines.length > 0) found[m.id] = lines
    }
    const ids = Object.keys(found)
    if (ids.length === 0) return
    setLineMap((cur) => ({ ...cur, ...found }))
    ids.forEach((id) => void saveLines(id, found[id]))
  }, [markList, wordsTick, lineMap])

  useEffect(() => {
    if (!added) return
    const t = setTimeout(() => setAdded(null), 2500)
    return () => clearTimeout(t)
  }, [added])

  // Blinks the lines a card was taken from (just the lines, not the box around them).
  const flashSource = useCallback(
    (pageIndex: number, rect: Rect, markId?: string | null) => {
      const show = (rects: Rect[]) => {
        if (flashTimer.current) clearTimeout(flashTimer.current)
        setFlash({ page: pageIndex, rects })
        flashOpacity.set(withSequence(withTiming(1, { duration: 120 }), withTiming(0.3, { duration: 170 }), withTiming(1, { duration: 170 }), withDelay(900, withTiming(0, { duration: 420 }))))
        flashTimer.current = setTimeout(() => setFlash(null), 2000)
      }
      const known = markId ? lineMapRef.current[markId] : undefined
      if (known && known.length > 0) return show(known)
      if (!markId || known === null) return show([rect])
      void loadLines(markId).then((saved) => show(saved && saved.length > 0 ? saved : [rect]))
    },
    [flashOpacity],
  )
  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current)
    },
    [],
  )

  const startFocus = useMemo(() => parseFocus(focusRaw), [focusRaw])
  const jumped = useRef(false)
  const jump = useCallback(() => {
    if (jumped.current || !savedReady || !pages || pages.length === 0 || view.current.h === 0) return
    if (wsOn && paneW === 0) return
    let target: { x: number; y: number; s: number } | null = null
    if (startFocus) {
      if (pages.length <= startFocus.page || !tops.current[startFocus.page]) {
        if (done) jumped.current = true
        return
      }
      target = focusView(startFocus, tops.current, view.current, { pageWidth: env.current.pageWidth, gutter: env.current.gutter }, cam.current)
      if (target && startFocus.rect) {
        const rect = startFocus.rect
        const at = startFocus.page
        setTimeout(() => flashSource(at, rect, markRaw || null), 200)
      }
    } else if (saved) {
      if (pages.length <= saved.page && !done) return
      target = unpackView(saved, tops.current, view.current.w)
    }
    jumped.current = true
    if (target) move(target.x, target.y, target.s)
  }, [startFocus, markRaw, pages, move, savedReady, saved, wsOn, paneW, done, flashSource])
  const jumpRef = useRef(jump)
  jumpRef.current = jump
  useEffect(() => jump(), [jump])

  useEffect(() => {
    if (!spotKey) return
    let alive = true
    void kvGet(spotKey).then((raw) => {
      if (!alive) return
      const v = parseSpot(raw)
      if (v) {
        setSaved({ page: v.page, frac: v.frac, s: v.s, xr: v.xr })
        setLayout(v.layout)
        setStripOpen(v.strip)
      }
      setSavedReady(true)
    })
    return () => {
      alive = false
    }
  }, [spotKey])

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

  const allDocs = useAllDocuments()
  const [switching, setSwitching] = useState(false)
  const openDoc = async (target: { id: string; name: string; caseId?: number | null; clientId?: number | null; type?: string | null }, focusText?: string, markId?: string) => {
    if (switching) return
    setSwitching(true)
    try {
      const file = await downloadDocument(target as Parameters<typeof downloadDocument>[0])
      router.replace({
        pathname: '/pdf',
        params: { uri: file.uri, name: target.name, edit: wsOn ? '1' : '', docId: target.id, caseId: target.caseId != null ? String(target.caseId) : '', clientId: target.clientId != null ? String(target.clientId) : '', docType: target.type ?? '', focus: focusText ?? '', mark: markId ?? '' },
      })
    } catch (e) {
      Alert.alert('Could not open it', userMessage(e, 'Please try again.'))
    } finally {
      setSwitching(false)
    }
  }

  const glideCam = useCallback(
    (to: { x: number; y: number; s: number }) => {
      stop()
      const from = { ...cam.current }
      const began = Date.now()
      const step = () => {
        const t = Math.min(1, (Date.now() - began) / 240)
        const k = 1 - Math.pow(1 - t, 3)
        move(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k, from.s + (to.s - from.s) * k)
        if (t < 1) frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    },
    [move, stop],
  )

  const pendingFocus = useRef<{ focus: SourceFocus; markId: string | null } | null>(null)
  const applyFocus = useCallback(
    (focus: SourceFocus, markId?: string | null): boolean => {
      const target = focusView(focus, tops.current, view.current, { pageWidth: env.current.pageWidth, gutter: env.current.gutter }, cam.current)
      if (!target) return false
      glideCam(target)
      if (focus.rect) {
        const rect = focus.rect
        setTimeout(() => flashSource(focus.page, rect, markId), 90)
      }
      return true
    },
    [glideCam, flashSource],
  )
  const pendingRef = useRef<() => void>(() => undefined)
  pendingRef.current = () => {
    const pending = pendingFocus.current
    if (!pending || !jumped.current) return
    if (applyFocus(pending.focus, pending.markId)) pendingFocus.current = null
  }
  useEffect(() => {
    pendingRef.current()
  }, [layout, pages, paneW, wsOn])

  const goToFocus = useCallback(
    (focus: SourceFocus, markId: string | null) => {
      pendingFocus.current = { focus, markId }
      if (layout === 'board') {
        setLayout('split')
        return
      }
      pendingRef.current()
    },
    [layout],
  )

  const goToSource = (entry: Entry) => {
    const text = focusParam(entry)
    const focus = parseFocus(text)
    if (!focus) return
    const sameDoc = entry.docId ? entry.docId === docId : !entry.docName || entry.docName === name
    if (sameDoc) {
      goToFocus(focus, entry.id)
      showConnector(entry.id, 300)
      return
    }
    const doc = (allDocs.data ?? []).find((d) => d.id === entry.docId)
    if (!doc) return Alert.alert('Document not found', 'The document this was taken from is no longer in InterNyay.')
    if (marked > 0) {
      Alert.alert('Open another document?', 'The marks you added to this one will be lost unless you save a copy first.', [
        { text: 'Stay', style: 'cancel' },
        { text: 'Open', style: 'destructive', onPress: () => void openDoc(doc, text, entry.id) },
      ])
      return
    }
    void openDoc(doc, text, entry.id)
  }

  const showConnector = (entryId: string, delay = 320) => {
    setTimeout(() => {
      const e = useWorkspaces.getState().entries.find((x) => x.id === entryId && !x.deleted)
      if (!e || !e.page || e.rx == null || e.ry == null || e.rw == null || e.rh == null) return
      const a = board.current?.badgePoint(entryId)
      const slot = tops.current[e.page - 1]
      const v = view.current
      if (!a || !slot || v.w <= 0) return
      const c = cam.current
      const lx = env.current.gutter + (e.rx + e.rw) * env.current.pageWidth
      const ly = slot.top + 1 + (e.ry + e.rh / 2) * (slot.height - 2)
      const sx = Math.min(v.left + v.w - 6, Math.max(v.left + 6, v.left + c.x + c.s * lx))
      const sy = Math.min(v.top + v.h - 6, Math.max(v.top + 6, v.top + c.y + c.s * ly))
      rowRef.current?.measureInWindow((l, t) => {
        setConnector({ a: { x: a.x - l, y: a.y - t }, b: { x: sx - l, y: sy - t } })
        connectorOpacity.set(withSequence(withTiming(1, { duration: 160 }), withDelay(2200, withTiming(0, { duration: 500 }))))
        setTimeout(() => setConnector(null), 3000)
      })
    }, delay)
  }

  const focusCard = (id: string) => {
    tap()
    if (layout === 'pdf') {
      setLayout('split')
      setTimeout(() => board.current?.focus(id), 200)
      showConnector(id, 560)
      return
    }
    board.current?.focus(id)
    showConnector(id, 320)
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

  const pair = useMemo(() => {
    const current = docId ? (allDocs.data ?? []).find((d) => d.id === docId) : undefined
    return current ? markedPair(current, allDocs.data ?? []) : null
  }, [docId, allDocs.data])
  const showing: 'original' | 'marked' = pair && docId === pair.marked.id ? 'marked' : 'original'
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
                flashRects={flash && flash.page === index ? flash.rects : NO_RECTS}
                flashOpacity={flashOpacity}
                marks={markPages[index] ?? NO_MARKS}
                sel={textSel && textSel.page === index ? textSel.rects : NO_RECTS}
                pen={pen}
                gutter={gutter}
              />
            ))}
          </Reanimated.View>
          {wsOn ? <View pointerEvents="none" style={styles.rail} /> : null}
          {wsOn ? <Reanimated.View pointerEvents="none" style={[styles.thumb, thumbStyle]} /> : null}
          {wsOn && total.current > 0
            ? Object.entries(markPages).flatMap(([page, list]) =>
                list.map((m, k) => {
                  const slot = tops.current[Number(page)]
                  if (!slot) return null
                  const at = (slot.top + 1 + m.rect.y * (slot.height - 2)) / total.current
                  return <View key={m.id} pointerEvents="none" style={[styles.tick, { top: `${Math.min(99, at * 100)}%`, backgroundColor: TICKS[(Number(page) + k) % TICKS.length] }]} />
                }),
              )
            : null}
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

  const showPdf = layout !== 'board'
  const showBoard = layout !== 'pdf'
  const dockPen: 'pen' | 'highlight' | 'eraser' = tray.tool === 'highlight' || tray.tool === 'eraser' ? tray.tool : 'pen'
  const boardInkWidth = tray.tool === 'highlight' ? tray.width * 400 : tray.width * 750
  const withBoard = (run: () => void) => {
    if (layout === 'pdf') {
      setLayout('split')
      setTimeout(run, 280)
      return
    }
    run()
  }
  return (
    <Screen>
      <View ref={rowRef} style={styles.wsRow}>
        {stripOpen ? (
          <View style={styles.strip}>
            <PressScale onPress={() => setPhotoMenu(true)} style={styles.stripAdd} accessibilityRole="button" accessibilityLabel="Add a document to the workspace">
              {collecting ? <ActivityIndicator color={WS_BLUE} /> : <Feather name="plus" size={26} color={WS_BLUE} />}
            </PressScale>
            <Text style={styles.stripAddText}>Add Document</Text>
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

        <View style={[styles.pane, styles.paneWs, !showPdf && styles.hidden]} onLayout={onPaneLayout}>
          <View style={styles.titleBar}>
            <PressScale onPress={leave} style={styles.titleBtn} accessibilityRole="button" accessibilityLabel="Back">
              <Feather name="chevron-left" size={22} color="#FFFFFF" />
            </PressScale>
            <View style={styles.titleCenter}>
              <Feather name="chevron-down" size={13} color="#FFFFFF" />
              <Text style={styles.titleText} numberOfLines={1}>
                {name ?? 'Document'}
              </Text>
            </View>
            {editing ? <UndoRedo canUndo={canUndo} canRedo={canRedo} onUndo={() => useMarkup.getState().undo()} onRedo={() => useMarkup.getState().redo()} /> : <View style={styles.titleBtn} />}
          </View>
          {viewer}
        </View>

        <View style={[styles.boardPane, !showBoard && styles.hidden]}>
          {wsId ? (
            <WorkspaceBoard ref={board} workspaceId={wsId} inkTool={tool === 'pen' ? dockPen : null} inkColor={tray.color} inkWidth={boardInkWidth} initialScale={0.8} onSource={goToSource} onHistory={setBoardHist} />
          ) : (
            <View style={styles.center}>
              <ActivityIndicator color={WS_BLUE} />
            </View>
          )}
        </View>

        <PressScale onPress={cycleLayout} style={[styles.handle, { marginLeft: (stripOpen ? 33 : 0) - 16 }]} accessibilityRole="button" accessibilityLabel={layout === 'split' ? 'Show only the document' : layout === 'pdf' ? 'Show only the workspace' : 'Show both'}>
          <Feather name={layout === 'split' ? 'code' : layout === 'pdf' ? 'chevrons-right' : 'chevrons-left'} size={16} color="#FFFFFF" />
        </PressScale>
        {connector ? (
          <Reanimated.View style={[StyleSheet.absoluteFill, connectorStyle]} pointerEvents="none">
            <Canvas style={StyleSheet.absoluteFill}>
              <Path path={connectorPath(connector.a, connector.b)} color="#2F80ED" style="stroke" strokeWidth={5} strokeCap="round" opacity={0.18} />
              <Path path={connectorPath(connector.a, connector.b)} color="#2F80ED" style="stroke" strokeWidth={1.8} strokeCap="round" opacity={0.95} />
              <Circle cx={connector.a.x} cy={connector.a.y} r={8} color="#FFFFFF" />
              <Circle cx={connector.a.x} cy={connector.a.y} r={5.5} color="#2F80ED" />
              <Circle cx={connector.b.x} cy={connector.b.y} r={4.5} color="#FFFFFF" />
              <Circle cx={connector.b.x} cy={connector.b.y} r={3} color="#2F80ED" />
            </Canvas>
          </Reanimated.View>
        ) : null}
        {selecting || added ? (
          <View style={styles.banner} pointerEvents="none">
            <Text style={styles.bannerText}>{added ? 'Added to your workspace' : reading ? 'Reading the text on this page…' : 'Drag over text to collect it, or over a picture to cut it out'}</Text>
          </View>
        ) : null}
      </View>

      <WorkspaceDock
        stripOpen={stripOpen}
        onStrip={() => setStripOpen((v) => !v)}
        selecting={tool === 'select'}
        onSelect={() => pickTool('select')}
        pen={tool === 'pen' ? dockPen : null}
        onPen={pickPen}
        color={tray.color}
        onColor={tray.onColor}
        size={tray.width}
        sizeRange={tray.widthRange}
        onSize={tray.onWidth}
        onNote={() => withBoard(() => board.current?.addNote())}
        onHeading={() => withBoard(() => board.current?.addHeading())}
        canUndo={boardHist.canUndo}
        canRedo={boardHist.canRedo}
        onUndo={() => board.current?.undo()}
        onRedo={() => board.current?.redo()}
        onFit={() => withBoard(() => board.current?.fit())}
        onZoom={(f) => board.current?.zoom(f)}
      />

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
  pageWrap: { position: 'absolute', left: space.lg - 1, backgroundColor: '#FFFFFF', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(60,72,92,0.28)', borderRadius: 2, elevation: 3, shadowColor: '#1B2740', shadowOpacity: 0.18, shadowRadius: 5, shadowOffset: { width: 0, height: 2 } },
  ocr: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.ink },
  // A real highlighter: the colour is multiplied into the page, so the text underneath stays sharp and dark.
  sourceMark: { position: 'absolute', backgroundColor: 'rgba(255,221,45,0.62)', borderRadius: 2, mixBlendMode: 'multiply' },
  sourceBox: { position: 'absolute', borderWidth: 1.5, borderColor: 'rgba(240,180,0,0.85)', backgroundColor: 'rgba(255,221,45,0.10)', borderRadius: 3 },
  linkBar: { position: 'absolute', width: 2.5, borderRadius: 2, backgroundColor: LINK_BAR },
  selMark: { position: 'absolute', backgroundColor: 'rgba(120,128,142,0.5)', borderRadius: 2, mixBlendMode: 'multiply' },
  flash: { position: 'absolute', backgroundColor: 'rgba(255,150,20,0.5)', borderRadius: 4, shadowColor: '#FF9614', shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 }, elevation: 0 },
  rail: { position: 'absolute', left: 0, top: 0, bottom: 0, width: RAIL, backgroundColor: 'rgba(214,224,240,0.55)' },
  thumb: { position: 'absolute', left: 3, top: 0, width: 8, borderRadius: 4, backgroundColor: 'rgba(51,72,102,0.88)', opacity: 0 },
  tick: { position: 'absolute', left: 3, width: 8, height: 3, borderRadius: 2 },
  selectRect: { position: 'absolute', borderWidth: 2, borderColor: colors.bar, backgroundColor: 'rgba(22,56,111,0.18)', opacity: 0 },
  banner: { position: 'absolute', left: space.lg, right: space.lg, top: 46, minHeight: 40, borderRadius: 20, backgroundColor: colors.bar, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm },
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
  stripAddText: { fontFamily: fonts.sansMedium, fontSize: 9, color: '#3B4756', marginTop: 2, marginBottom: space.sm },
  stripList: { paddingBottom: space.md, gap: space.sm, alignItems: 'center' },
  stripItem: { width: 62, alignItems: 'center', gap: 2 },
  stripPage: { width: 44, height: 56, borderRadius: 4, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#C3D0E3', alignItems: 'center', justifyContent: 'center' },
  stripPageOn: { borderColor: WS_BLUE, borderWidth: 2, backgroundColor: '#E8F1FF' },
  stripName: { fontFamily: fonts.sans, fontSize: 9, lineHeight: 11, textAlign: 'center', color: '#3B4756' },
  stripNameOn: { color: WS_BLUE },
  pane: { flex: 1, backgroundColor: colors.surface },
  paneWs: { backgroundColor: '#E6EBF2' },
  boardPane: { flex: 1 },
  hidden: { display: 'none' },
  titleBar: { flexDirection: 'row', alignItems: 'center', height: 36, paddingRight: space.xs, backgroundColor: WS_BLUE },
  titleBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  titleCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  titleText: { flexShrink: 1, fontFamily: fonts.sansSemi, fontSize: 13, color: '#FFFFFF' },
  handle: { position: 'absolute', alignSelf: 'center', bottom: space.md, left: '50%', width: 32, height: 24, borderRadius: 12, backgroundColor: 'rgba(58,63,71,0.88)', alignItems: 'center', justifyContent: 'center' },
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
