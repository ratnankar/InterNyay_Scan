import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { File } from 'expo-file-system'
import { downloadDocument } from '@/api/files'
import { useAllDocuments } from '@/api/queries'
import { markedPair } from '@/utils/docSearch'
import * as Print from 'expo-print'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, Image, StyleSheet, Text, View, type ViewInstance, useWindowDimensions } from 'react-native'
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler'
import Reanimated, { Easing, type SharedValue, useAnimatedStyle, useDerivedValue, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import PdfThumbnail, { PdfThumbnailErrorCodes } from 'react-native-pdf-thumbnail'
import { PressScale } from '@/components/PressScale'
import { MarkupTray } from '@/components/MarkupTray'
import { Canvas, LiveInk, LiveShapes, StrokeEl, liveStyle } from '@/components/StrokeEl'
import { EmptyState, Header, Screen } from '@/components/ui'
import { UndoRedo, usePen, type Pen } from '@/components/usePen'
import { clamp01, isDrawn, shapePaths, shortEdge, simplifyPoints, strokeNear, type Stroke } from '@/imaging/marks'
import type { EditPage } from '@/pipeline/types'
import { sharePdf } from '@/pdf/localPdf'
import { saveMarkedCopy } from '@/pdf/saveMarked'
import { useMarkup } from '@/store/markup'
import { tap } from '@/utils/haptics'
import { type Theme, fonts, hit, space, useStyles, useTheme } from '@/theme'

type PageImage = { uri: string; width: number; height: number }

const MIN_ZOOM = 1
const MAX_ZOOM = 5
const STEP = 1.5
const TRAY_EASE = Easing.bezier(0.23, 1, 0.32, 1)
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
  pen: Pen
}

// One page of the document: its picture, the marks drawn on it, and what is being drawn right now on top.
// Strokes are drawn straight onto the page, so they appear at once and stay sharp at any zoom.
const ViewerPage = memo(function ViewerPage({ item, index, count, near, top, w, h, editPage, ink, liveInk, liveShape, livePage, pen }: PageProps) {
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
  return (
    <View style={[styles.pageWrap, { top, width: w + 2, height: h }]} accessibilityLabel={`Page ${index + 1} of ${count}`}>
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
    </View>
  )
})

export default function PdfViewer() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { uri, name, edit, docId, caseId, clientId, docType } = useLocalSearchParams<{ uri: string; name?: string; edit?: string; docId?: string; caseId?: string; clientId?: string; docType?: string }>()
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

  // Marking up happens right here on the open PDF. The tools slide up from the bottom; nothing is loaded again.
  const [editing, setEditing] = useState(edit === '1')
  const [trayOn, setTrayOn] = useState(edit === '1')
  const [saving, setSaving] = useState(false)
  const reduced = useReducedMotion()
  const slide = useSharedValue(edit === '1' ? 1 : 0)
  const trayStyle = useAnimatedStyle(() => (reduced ? { opacity: slide.get() } : { transform: [{ translateY: `${(1 - slide.get()) * 100}%` as const }] }))
  const { pen, tray, closeOptions } = usePen()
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
  const env = useRef({ editing, pen, pageWidth: 0, uri })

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
  useEffect(() => {
    if (editing) {
      setTrayOn(true)
      slide.set(withTiming(1, { duration: 220, easing: TRAY_EASE }))
    } else {
      closeOptions()
      slide.set(
        withTiming(0, { duration: 180, easing: TRAY_EASE }, (finished) => {
          if (finished) scheduleOnRN(setTrayOn, false)
        }),
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, slide])
  // The marked pages are only a working copy; they go when the viewer closes.
  useEffect(
    () => () => {
      if (useMarkup.getState().owner === env.current.uri) useMarkup.getState().reset()
    },
    [],
  )

  // Moves the document, keeping it inside the screen. The labels re-render only when their value changes.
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
    type Draw = { page: number; action: 'free' | 'eraser' | 'shape'; points: number[]; start: { x: number; y: number }; last: { x: number; y: number }; erased: Set<number> }
    let draw: Draw | null = null

    // ---- where a touch lands on the pages ----
    const pagePoint = (i: number, sx: number, sy: number, inside: boolean) => {
      const c = cam.current
      const t = tops.current[i]
      if (!t) return null
      const dx = (sx - c.x) / c.s
      const dy = (sy - c.y) / c.s
      const w = env.current.pageWidth
      const nx = (dx - space.lg) / w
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
      }
      const mine = ++stamp
      if (later) requestAnimationFrame(() => (stamp === mine ? reset() : undefined))
      else reset()
      setInk((cur) => (cur.page === -1 ? cur : { page: -1, ink: NO_INK }))
    }

    const commitDraw = (d: Draw) => {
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
        if (!env.current.editing || pointers !== 1) return
        const sx = x - view.current.left
        const sy = y - view.current.top
        const i = pageAt(sy)
        const p = i === null ? null : pagePoint(i, sx, sy, true)
        if (i === null || !p || !model(i)) return
        const tool = env.current.pen.tool
        const d: Draw = { page: i, action: tool === 'eraser' ? 'eraser' : tool === 'shape' ? 'shape' : 'free', points: [p.x, p.y], start: p, last: p, erased: new Set() }
        draw = d
        const touch = { x: sx, y: sy }
        if (d.action === 'free') {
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
            if (d.action === 'free') {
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
    })
  }

  const pageWidth = width - space.lg * 2
  env.current = { editing, pen, pageWidth, uri }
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

  const toggleEdit = () => {
    tap()
    setEditing((v) => !v)
  }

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
  const allDocs = useAllDocuments()
  const pair = useMemo(() => {
    const current = docId ? (allDocs.data ?? []).find((d) => d.id === docId) : undefined
    return current ? markedPair(current, allDocs.data ?? []) : null
  }, [docId, allDocs.data])
  const showing: 'original' | 'marked' = pair && docId === pair.marked.id ? 'marked' : 'original'
  const [switching, setSwitching] = useState(false)
  // The row keeps its place while marking up (so the page never jumps), but cannot be used then.
  const locked = trayOn || marked > 0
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

  return (
    <Screen edges={trayOn ? ['top'] : ['top', 'bottom']}>
      <Header
        title={name ?? 'Document'}
        leftTitle
        onBack={leave}
        right={
          <View style={styles.actions}>
            <PressScale onPress={readText} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Read text (OCR)">
              <Text style={styles.ocr}>OCR</Text>
            </PressScale>
            {marked > 0 && !trayOn ? (
              <PressScale onPress={() => void saveCopy()} disabled={saving} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Save a copy with your marks">
                {saving ? <ActivityIndicator color={colors.ink} /> : <Feather name="download" size={22} color={colors.ink} />}
              </PressScale>
            ) : null}
            <PressScale
              onPress={toggleEdit}
              style={[styles.iconBtn, editing && styles.iconOn]}
              accessibilityRole="button"
              accessibilityLabel={editing ? 'Stop marking up' : 'Mark up this document'}
              accessibilityState={{ selected: editing }}
            >
              <Feather name="edit-3" size={22} color={editing ? colors.white : colors.ink} />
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
      {pair ? (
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
              {switching && showing !== which ? (
                <ActivityIndicator size="small" color={colors.ink} />
              ) : (
                <Text style={[styles.segText, showing === which && styles.segTextOn]}>{which === 'original' ? 'Original' : 'Marked'}</Text>
              )}
            </PressScale>
          ))}
        </View>
      ) : null}
      {failed && (pages?.length ?? 0) === 0 ? (
        <EmptyState icon="file-text" title="This PDF could not be shown" message="You can still share or save it using the button at the top." />
      ) : pages === null || pages.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.bar} size="large" />
          <Text style={[type.small, styles.loading]}>Opening document…</Text>
        </View>
      ) : (
        <>
            <GestureDetector gesture={touchPage}>
  <View ref={box} style={styles.viewport} onLayout={onLayout}>
              <Reanimated.View style={[styles.sheet, { width, height: total.current }, camStyle]}>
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
                    pen={pen}
                  />
                ))}
              </Reanimated.View>
            </View>
            </GestureDetector>
        </>
      )}
      {trayOn ? (
        <Reanimated.View style={trayStyle}>
          <MarkupTray
            title="Markup"
            drawer
            open
            doneLabel={saving ? 'Saving…' : 'Save'}
            doneIcon="download"
            doneDisabled={marked === 0 || saving || !done}
            onDone={() => void saveCopy()}
            leftAction={<UndoRedo canUndo={canUndo} canRedo={canRedo} onUndo={() => useMarkup.getState().undo()} onRedo={() => useMarkup.getState().redo()} />}
            {...tray}
          />
        </Reanimated.View>
      ) : pages !== null && pages.length > 0 ? (
        <View style={styles.zoomBar}>
            <PressScale
              onPress={() => zoomTo(cam.current.s / STEP)}
              disabled={hud.percent <= MIN_ZOOM * 100}
              style={[styles.zoomBtn, hud.percent <= MIN_ZOOM * 100 && styles.off]}
              accessibilityRole="button"
              accessibilityLabel="Zoom out"
            >
              <Feather name="zoom-out" size={22} color={colors.ink} />
            </PressScale>
            <Text style={styles.zoomText}>{`Page ${hud.page + 1} of ${count}  ·  ${hud.percent}%`}</Text>
            <PressScale
              onPress={() => zoomTo(cam.current.s * STEP)}
              disabled={hud.percent >= MAX_ZOOM * 100}
              style={[styles.zoomBtn, hud.percent >= MAX_ZOOM * 100 && styles.off]}
              accessibilityRole="button"
              accessibilityLabel="Zoom in"
            >
              <Feather name="zoom-in" size={22} color={colors.ink} />
            </PressScale>
          </View>
      ) : null}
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
  iconOn: { backgroundColor: colors.bar, borderRadius: hit / 2 },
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
