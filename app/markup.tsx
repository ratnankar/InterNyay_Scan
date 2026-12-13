import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, FlatList, ScrollView, type ScrollViewInstance, StyleSheet, Text, View, type ViewInstance, useWindowDimensions } from 'react-native'
import { PressScale } from '@/components/PressScale'
import { MarkupTray, type ToolId } from '@/components/MarkupTray'
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler'
import { useSharedValue } from 'react-native-reanimated'
import { Canvas, LiveInk, LiveShapes, StrokeEl, liveStyle } from '@/components/StrokeEl'
import { SwapImage } from '@/components/SwapImage'
import { Banner, Header, Screen } from '@/components/ui'
import { clamp01, isDrawn, orientedSize, shapePaths, shortEdge, simplifyPoints, strokeNear, type ShapeId, type Stroke, type StrokeKind } from '@/imaging/marks'
import { usePreview } from '@/imaging/usePreview'
import { markupShots, openDocument, pickOcrFile } from '@/ocr/fileSource'
import { saveMarkedCopy } from '@/pdf/saveMarked'
import type { EditPage } from '@/pipeline/types'
import { useMarkup } from '@/store/markup'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'

// Markup on any document in the app: a saved InterNyay document, the PDF open in the viewer, or a PDF
// or photo from the phone. The pages are private pictures drawn from the file; the file itself, and
// the PDF on the InterNyay web app, are never changed. "Save a copy" makes a new PDF on the phone.
//   ?docId=&name=   a saved document (downloaded, or the copy already on the phone)
//   ?uri=&name=     a PDF that is already on the phone (the viewer's)
//   ?pick=1         any PDF or photo chosen from the phone

type Load = { status: 'loading' | 'ready' | 'error'; message: string }

type WidthKey = 'pen' | 'pencil' | 'fountain' | 'highlight' | 'shape'
const RANGES: Record<WidthKey, [number, number]> = {
  pen: [0.002, 0.02],
  pencil: [0.002, 0.02],
  fountain: [0.004, 0.03],
  highlight: [0.015, 0.07],
  shape: [0.002, 0.02],
}
const TOOLSET: ToolId[] = ['pen', 'pencil', 'highlight', 'fountain', 'eraser', 'shape']
// How close the eraser has to be to a stroke, in screen points.
const ERASE_REACH = 14
const ERASE_MARK = 'rgba(255,59,48,0.55)'
const EDIT_RING = '#5E9BF5'
const MAX_ZOOM = 4

type Brush = { kind: StrokeKind; color: string; width: number }
type Pen = { tool: ToolId; shape: ShapeId; brush: Brush }

type CardProps = {
  page: EditPage
  index: number
  total: number
  width: number
  pen: Pen
  // Sharpness of the picture; grows as the document is zoomed in.
  edge: number
  onCommit: (id: string, strokes: Stroke[]) => void
  // Two fingers on a page: pinch to zoom, drag to move. (d = distance between them; x, y = their midpoint on screen.)
  onPinch: (phase: 'start' | 'move', d: number, x: number, y: number) => void
  onTouching: (on: boolean) => void
}

// One page of the document, always ready to draw on: one finger draws, two fingers zoom and move the
// document (and one finger scrolls from anywhere outside the pages).
const PageCard = memo(function PageCard({ page, index, total, width, pen, edge, onCommit, onPinch, onTouching }: CardProps) {
  const styles = useStyles(makeStyles)
  const { colors } = useTheme()
  const size = orientedSize(page)
  const height = Math.round((width * size.height) / size.width)
  const short = shortEdge(width, height)
  const preview = usePreview(page, edge, 60, 'markup-list')
  const marks = page.strokes.length + page.texts.length

  const live = useSharedValue<number[]>([])
  const liveShape = useSharedValue<number[][]>([])
  const [erasing, setErasing] = useState<number[]>([])
  const [touch, setTouch] = useState<{ x: number; y: number } | null>(null)
  const [pending, setPending] = useState<{ n: number; stroke: Stroke }[]>([])
  const [shownRev, setShownRev] = useState(-1)

  // Strokes show at once from here; the picture catches up a moment later.
  useEffect(() => {
    setPending((p) => (p.some((x) => x.n <= shownRev) ? p.filter((x) => x.n > shownRev) : p))
  }, [shownRev])

  const state = useRef({ page, pen, width, height, content: size, onCommit, onPinch })
  state.current = { page, pen, width, height, content: size, onCommit, onPinch }
  const addPending = useRef((n: number, added: Stroke[]) => setPending((p) => [...p, ...added.map((stroke) => ({ n, stroke }))]))

  const engine = useMemo(() => {
    let origin = { x: 0, y: 0 }
    let points: number[] = []
    let action: 'free' | 'eraser' | 'shape' = 'free'
    let start = { x: 0, y: 0 }
    let last = { x: 0, y: 0 }
    let erased = new Set<number>()
    let scrolling = false
    let moved = false

    const toNorm = (dx: number, dy: number) => {
      const { width: w, height: h } = state.current
      return { x: clamp01((origin.x + dx) / w), y: clamp01((origin.y + dy) / h) }
    }
    const px = (p: { x: number; y: number }) => [p.x * state.current.width, p.y * state.current.height]
    const stagePath = (path: number[]) => path.map((v, j) => (j % 2 === 0 ? v * state.current.width : v * state.current.height))
    const shapeAt = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const c = state.current.content
      return shapePaths(state.current.pen.shape, a, b, c.width, c.height)
    }
    const eraseTo = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const { page: pg, content: c, width: w, height: h } = state.current
      const reach = ERASE_REACH / (w / c.width)
      const steps = Math.max(1, Math.ceil(Math.hypot((b.x - a.x) * w, (b.y - a.y) * h) / 6))
      const before = erased.size
      for (let k = 0; k <= steps; k++) {
        const x = a.x + ((b.x - a.x) * k) / steps
        const y = a.y + ((b.y - a.y) * k) / steps
        pg.strokes.forEach((s, i) => {
          if (!erased.has(i) && isDrawn(s) && strokeNear(s, x, y, reach, c.width, c.height)) erased.add(i)
        })
      }
      if (erased.size !== before) setErasing([...erased])
    }
    const clear = () => {
      points = []
      erased = new Set()
      live.set([])
      liveShape.set([])
      setErasing([])
      setTouch(null)
    }

    return {
      begin: (x: number, y: number) => {
        scrolling = false
        moved = false
        points = []
        erased = new Set()
        origin = { x, y }
        const p = toNorm(0, 0)
        start = p
        last = p
        const tool = state.current.pen.tool
        action = tool === 'eraser' ? 'eraser' : tool === 'shape' ? 'shape' : 'free'
        if (action === 'eraser') setTouch(origin)
        if (action === 'free') {
          points = [p.x, p.y]
          live.set(px(p))
        } else if (action === 'eraser') eraseTo(p, p)
        else liveShape.set(shapeAt(p, p).map(stagePath))
      },
      move: (dx: number, dy: number) => {
        if (scrolling) return
        moved = true
        if (action === 'eraser') setTouch({ x: origin.x + dx, y: origin.y + dy })
        const p = toNorm(dx, dy)
        if (action === 'free') {
          if (points.length === 0) return
          points.push(p.x, p.y)
          const q = px(p)
          live.modify((cur) => {
            'worklet'
            cur.push(q[0], q[1])
            return cur
          })
        } else if (action === 'eraser') eraseTo(last, p)
        else liveShape.set(shapeAt(start, p).map(stagePath))
        last = p
      },
      abandon: () => {
        scrolling = true
        clear()
      },
      end: (canceled: boolean) => {
        const cur = state.current
        const done = { action, points, erased, start, last, dropped: scrolling || (canceled && moved) }
        clear()
        scrolling = false
        moved = false
        if (done.dropped) return
        const next = cur.page.rev + 1
        if (done.action === 'free') {
          if (done.points.length < 2) return
          const b = cur.pen.brush
          const stroke: Stroke = { kind: b.kind, color: b.color, width: b.width, points: simplifyPoints(done.points, 0.0015) }
          addPending.current(next, [stroke])
          cur.onCommit(cur.page.id, [...cur.page.strokes, stroke])
        } else if (done.action === 'eraser') {
          if (done.erased.size === 0) return
          cur.onCommit(cur.page.id, cur.page.strokes.filter((_, i) => !done.erased.has(i)))
        } else {
          const far = Math.hypot((done.last.x - done.start.x) * cur.width, (done.last.y - done.start.y) * cur.height)
          if (far < 8) return
          const b = cur.pen.brush
          const added: Stroke[] = shapePaths(cur.pen.shape, done.start, done.last, cur.content.width, cur.content.height).map((pts) => ({ kind: b.kind, color: b.color, width: b.width, points: pts }))
          addPending.current(next, added)
          cur.onCommit(cur.page.id, [...cur.page.strokes, ...added])
        }
      },
    }
  }, [])

  const hold = useRef({ draw: false, pinch: false, pan: false })
  const zoom = useRef({ d: 100, x: 0, y: 0, started: false })
  const release = (key: 'draw' | 'pinch' | 'pan') => {
    hold.current[key] = false
    if (!hold.current.draw && !hold.current.pinch && !hold.current.pan) onTouching(false)
  }
  const engage = (key: 'draw' | 'pinch' | 'pan') => {
    hold.current[key] = true
    onTouching(true)
  }
  const emit = () => {
    const z = zoom.current
    if (!hold.current.pinch || !hold.current.pan) return
    if (!z.started) {
      z.started = true
      engine.abandon()
      state.current.onPinch('start', z.d, z.x, z.y)
      return
    }
    state.current.onPinch('move', z.d, z.x, z.y)
  }

  const draw = usePanGesture({
    runOnJS: true,
    maxPointers: 1,
    minDistance: 0,
    onBegin: (e) => {
      engage('draw')
      engine.begin(e.x, e.y)
    },
    onUpdate: (e) => engine.move(e.translationX, e.translationY),
    onFinalize: (e) => {
      engine.end(e.canceled)
      release('draw')
    },
  })

  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: () => {
      engage('pinch')
      zoom.current.d = 100
    },
    onUpdate: (e) => {
      zoom.current.d = 100 * e.scale
      emit()
    },
    onFinalize: () => {
      zoom.current.started = false
      release('pinch')
    },
  })

  const twoFingers = usePanGesture({
    runOnJS: true,
    minPointers: 2,
    minDistance: 0,
    averageTouches: true,
    onActivate: (e) => {
      engage('pan')
      zoom.current.x = e.absoluteX
      zoom.current.y = e.absoluteY
    },
    onUpdate: (e) => {
      zoom.current.x = e.absoluteX
      zoom.current.y = e.absoluteY
      emit()
    },
    onFinalize: () => {
      zoom.current.started = false
      release('pan')
    },
  })

  const gesture = useSimultaneousGestures(draw, pinch, twoFingers)

  const toPx = (pts: number[]) => pts.map((v, j) => (j % 2 === 0 ? v * width : v * height))
  const inkSize = (s: Stroke) => Math.max(1, s.width * short)
  const overlay = pending.filter((p) => p.n > shownRev && page.strokes.includes(p.stroke))
  const eraserRing = pen.tool === 'eraser' && touch !== null

  return (
    <View style={styles.card}>
      <GestureDetector gesture={gesture}>
        <View style={[styles.sheet, { width, height }, styles.sheetEditing]}>
          <SwapImage uri={preview.uri} tag={preview.rev} onShown={(t) => setShownRev(t ?? -1)} />
          <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
            {overlay.map((o, i) => (
              <StrokeEl key={`p${i}`} px={toPx(o.stroke.points)} size={inkSize(o.stroke)} {...liveStyle(o.stroke.kind, o.stroke.color)} />
            ))}
            <LiveInk points={live} size={Math.max(1, pen.brush.width * short)} {...liveStyle(pen.brush.kind, pen.brush.color)} />
            <LiveShapes shapes={liveShape} size={Math.max(1, pen.brush.width * short)} {...liveStyle(pen.brush.kind, pen.brush.color)} />
            {erasing.map((i) => (page.strokes[i] ? <StrokeEl key={`e${i}`} px={toPx(page.strokes[i].points)} size={inkSize(page.strokes[i]) + 6} color={ERASE_MARK} opacity={1} /> : null))}
          </Canvas>
          {eraserRing && touch ? <View pointerEvents="none" style={[styles.ring, { left: touch.x - ERASE_REACH, top: touch.y - ERASE_REACH }]} /> : null}
          {preview.busy && !preview.uri ? <ActivityIndicator color={colors.bar} style={StyleSheet.absoluteFill} /> : null}
        </View>
      </GestureDetector>
      <View style={styles.cardFoot}>
        <Text style={styles.pageNo}>{marks > 0 ? `Page ${index + 1} of ${total}  ·  Marked` : `Page ${index + 1} of ${total}`}</Text>
      </View>
    </View>
  )
})

export default function MarkupDocument() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { width } = useWindowDimensions()
  const { docId, name: docName, uri: viewUri, pick, photo } = useLocalSearchParams<{ docId?: string; name?: string; uri?: string; pick?: string; photo?: string }>()
  const pages = useMarkup((s) => s.pages)
  const name = useMarkup((s) => s.name)
  const [load, setLoad] = useState<Load>({ status: 'loading', message: 'Opening the file' })
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [touching, setTouching] = useState(false)

  // The pages are always ready to draw on, with the tools in a drawer below.
  const canUndo = useMarkup((s) => s.history.length > 0)
  const canRedo = useMarkup((s) => s.future.length > 0)
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [tool, setTool] = useState<ToolId>('pen')
  const [shape, setShape] = useState<ShapeId>('rect')
  const [options, setOptions] = useState(false)
  const [inkColor, setInkColor] = useState('#FF3B30')
  const [hlColor, setHlColor] = useState('#FFCC00')
  const [widths, setWidths] = useState<Record<WidthKey, number>>({ pen: 0.004, pencil: 0.005, fountain: 0.009, highlight: 0.035, shape: 0.004 })
  const listRef = useRef<FlatList<EditPage>>(null)
  const sideRef = useRef<ScrollViewInstance>(null)
  const frame = useRef<ViewInstance>(null)
  const offset = useRef(0)
  const offsetX = useRef(0)
  const area = useRef({ left: 0, top: 0, w: width })
  const [areaW, setAreaW] = useState(width)
  const [zoom, setZoom] = useState(1)
  const zoomRef = useRef(1)
  const goal = useRef<{ x: number; y: number } | null>(null)
  const grip = useRef({ z0: 1, x0: 0, y0: 0, d0: 1, mx0: 0, my0: 0 })

  useEffect(() => {
    let cancelled = false
    setLoad({ status: 'loading', message: docId ? 'Downloading the document' : 'Opening the file' })
    void (async () => {
      try {
        let uri: string
        let isPdf = true
        let label = docName ?? 'Document'
        if (docId) {
          uri = await openDocument({ id: docId, name: label })
        } else if (viewUri) {
          uri = viewUri
          isPdf = photo !== '1'
        } else {
          const chosen = await pickOcrFile()
          if (!chosen) {
            if (!cancelled) router.back()
            return
          }
          uri = chosen.uri
          isPdf = chosen.pdf
          label = chosen.name.replace(/\.[^.]+$/, '')
        }
        if (!cancelled) setLoad({ status: 'loading', message: 'Preparing the pages' })
        const shots = await markupShots(uri, isPdf)
        if (cancelled) return
        if (shots.length === 0) throw new Error('This file has no pages.')
        useMarkup.getState().start(label.replace(/\.pdf$/i, ''), shots)
        setLoad({ status: 'ready', message: '' })
      } catch (e) {
        if (!cancelled) setLoad({ status: 'error', message: userMessage(e, 'Please try again.') })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [docId, viewUri, pick, photo, docName, attempt])

  // The marked pages are only a working copy; they go when this screen closes.
  useEffect(() => () => useMarkup.getState().reset(), [])

  const marked = pages.filter((p) => p.strokes.length > 0 || p.texts.length > 0).length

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

  const widthKey: WidthKey = tool === 'pen' || tool === 'pencil' || tool === 'fountain' || tool === 'highlight' || tool === 'shape' ? tool : 'pen'
  const pen: Pen = useMemo(
    () => ({
      tool,
      shape,
      brush: {
        kind: tool === 'highlight' ? 'highlight' : tool === 'pencil' ? 'pencil' : 'pen',
        color: tool === 'highlight' ? hlColor : inkColor,
        width: widths[widthKey],
      },
    }),
    [tool, shape, hlColor, inkColor, widths, widthKey],
  )

  const onCommit = useRef((id: string, strokes: Stroke[]) => {
    const page = useMarkup.getState().pages.find((p) => p.id === id)
    if (page) useMarkup.getState().commit(id, { strokes, texts: page.texts })
  }).current
  const moveTo = () => {
    const g = goal.current
    if (!g) return
    sideRef.current?.scrollTo({ x: g.x, animated: false })
    listRef.current?.scrollToOffset({ offset: g.y, animated: false })
  }
  const moveToRef = useRef(moveTo)
  moveToRef.current = moveTo
  // Pinching on a page zooms the whole document around the fingers; moving the fingers moves it. The spot
  // under the fingers when they first touched stays under them.
  const onPinch = useRef((phase: 'start' | 'move', d: number, px: number, py: number) => {
    const a = area.current
    const mx = px - a.left
    const my = py - a.top
    if (phase === 'start') {
      grip.current = { z0: zoomRef.current, x0: offsetX.current, y0: offset.current, d0: Math.max(1, d), mx0: mx, my0: my }
      return
    }
    const g = grip.current
    const z = Math.min(MAX_ZOOM, Math.max(1, Math.round(g.z0 * (d / g.d0) * 50) / 50))
    const cx = (g.x0 + g.mx0) / g.z0
    const cy = (g.y0 + g.my0) / g.z0
    goal.current = { x: Math.min(a.w * (z - 1), Math.max(0, cx * z - mx)), y: Math.max(0, cy * z - my) }
    if (z !== zoomRef.current) {
      zoomRef.current = z
      setZoom(z)
    } else moveToRef.current()
  }).current
  // The larger pages are laid out on the next frame, so the move waits for them.
  useEffect(() => {
    const id = requestAnimationFrame(() => moveToRef.current())
    return () => cancelAnimationFrame(id)
  }, [zoom])
  const fit = () => {
    goal.current = { x: 0, y: offset.current / zoomRef.current }
    zoomRef.current = 1
    setZoom(1)
  }

  // Saves a copy on the phone; the original document is never written to.
  const saveCopy = async () => {
    setSaving(true)
    try {
      await saveMarkedCopy(useMarkup.getState().pages, useMarkup.getState().name)
    } catch (e) {
      Alert.alert('Could not save a copy', userMessage(e, 'Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  const cardWidth = areaW * zoom - space.lg * 2
  const edge = zoom < 1.5 ? 1100 : zoom < 2.5 ? 1800 : 2600

  return (
    <Screen edges={['top']}>
      <Header title={name.length > 0 ? name : 'Markup'} leftTitle onBack={leave} />
      {load.status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.bar} size="large" />
          <Text style={type.small}>{load.message}</Text>
        </View>
      ) : null}
      {load.status === 'error' ? (
        <View style={styles.pad}>
          <Banner tone="bad" message={`The file could not be opened. ${load.message}`} action="Try again" onAction={() => setAttempt((n) => n + 1)} />
        </View>
      ) : null}
      {load.status === 'ready' ? (
        <>
          <View
            ref={frame}
            style={styles.flex}
            onLayout={(e) => {
              const w = e.nativeEvent.layout.width
              area.current.w = w
              setAreaW(w)
              frame.current?.measureInWindow((left, top) => {
                area.current.left = left
                area.current.top = top
              })
            }}
          >
            <ScrollView
              ref={sideRef}
              horizontal
              scrollEnabled={zoom > 1 && !touching}
              bounces={false}
              showsHorizontalScrollIndicator={false}
              scrollEventThrottle={16}
              onScroll={(e) => {
                offsetX.current = e.nativeEvent.contentOffset.x
              }}
              contentContainerStyle={{ width: areaW * zoom }}
            >
              <FlatList
                ref={listRef}
                data={pages}
                extraData={pen}
                style={{ width: areaW * zoom }}
                keyExtractor={(p) => p.id}
                contentContainerStyle={styles.list}
                scrollEnabled={!touching}
                initialNumToRender={2}
                maxToRenderPerBatch={2}
                windowSize={5}
                removeClippedSubviews
                scrollEventThrottle={16}
                onScroll={(e) => {
                  offset.current = e.nativeEvent.contentOffset.y
                }}
                renderItem={({ item, index }) => (
                  <PageCard page={item} index={index} total={pages.length} width={cardWidth} pen={pen} edge={edge} onCommit={onCommit} onPinch={onPinch} onTouching={setTouching} />
                )}
                ListHeaderComponent={
                  <View style={styles.note}>
                    <Feather name="edit-3" size={16} color={colors.inkSoft} />
                    <Text style={[type.small, styles.noteText]}>Draw on any page with one finger. Pinch with two fingers to zoom and move. Your marks stay on this phone; the document in InterNyay is not changed.</Text>
                  </View>
                }
              />
            </ScrollView>
            {zoom > 1.01 ? (
              <PressScale onPress={fit} style={styles.zoomPill} accessibilityRole="button" accessibilityLabel="Show whole page width">
                <Feather name="minimize" size={14} color="#FFFFFF" />
                <Text style={styles.zoomPillText}>{`${zoom.toFixed(1)}×  Fit`}</Text>
              </PressScale>
            ) : null}
          </View>
          <MarkupTray
            title="Markup"
            drawer
            open={drawerOpen}
            onToggleOpen={() => {
              setDrawerOpen((o) => !o)
              setOptions(false)
            }}
            doneLabel={saving ? 'Saving…' : 'Save'}
            doneIcon="download"
            doneDisabled={marked === 0 || saving}
            onDone={() => void saveCopy()}
            leftAction={
              <View style={styles.undoRow}>
                <PressScale
                  onPress={() => {
                    tap()
                    useMarkup.getState().undo()
                  }}
                  disabled={!canUndo}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Undo"
                  style={styles.iconBtn}
                >
                  <Feather name="corner-up-left" size={20} color={canUndo ? '#FFFFFF' : 'rgba(255,255,255,0.28)'} />
                </PressScale>
                <PressScale
                  onPress={() => {
                    tap()
                    useMarkup.getState().redo()
                  }}
                  disabled={!canRedo}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Redo"
                  style={styles.iconBtn}
                >
                  <Feather name="corner-up-right" size={20} color={canRedo ? '#FFFFFF' : 'rgba(255,255,255,0.28)'} />
                </PressScale>
              </View>
            }
            toolset={TOOLSET}
            tool={tool}
            onTool={(next) => {
              setTool(next)
              setOptions(false)
            }}
            color={tool === 'highlight' ? hlColor : inkColor}
            inks={{ pen: inkColor, pencil: inkColor, fountain: inkColor, shape: inkColor, highlight: hlColor }}
            onColor={tool === 'highlight' ? setHlColor : setInkColor}
            width={widths[widthKey]}
            widthRange={RANGES[widthKey]}
            onWidth={(v) => setWidths((w) => ({ ...w, [widthKey]: v }))}
            shape={shape}
            onShape={setShape}
            options={options}
            onToggleOptions={() => setOptions((o) => !o)}
          />
        </>
      ) : null}
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: space.lg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  list: { padding: space.lg, gap: space.lg },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingBottom: space.xs },
  noteText: { flex: 1 },
  card: { gap: space.sm },
  sheet: { backgroundColor: '#FFFFFF', borderRadius: 4, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
  cardFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pageNo: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  zoomPill: { position: 'absolute', top: space.sm, left: space.md, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: space.xs + 2, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.62)' },
  zoomPillText: { fontFamily: fonts.sansMedium, fontSize: 13, color: '#FFFFFF' },
  undoRow: { minWidth: 72, flexDirection: 'row', alignItems: 'center', gap: 2 },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  sheetEditing: { borderColor: EDIT_RING, borderWidth: 2 },
  ring: { position: 'absolute', width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'rgba(0,0,0,0.6)', backgroundColor: 'rgba(255,255,255,0.35)' },
})
