import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import { Directory, File, Paths } from 'expo-file-system'
import { router, useLocalSearchParams } from 'expo-router'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, FlatList, PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { MarkupTray, type ToolId } from '@/components/MarkupTray'
import { Canvas, StrokeEl, liveStyle } from '@/components/StrokeEl'
import { SwapImage } from '@/components/SwapImage'
import { Banner, Button, Header, Screen } from '@/components/ui'
import { clamp01, isDrawn, orientedSize, shapePaths, shortEdge, simplifyPoints, strokeNear, type ShapeId, type Stroke, type StrokeKind } from '@/imaging/marks'
import { renderToFile } from '@/imaging/render'
import { usePreview } from '@/imaging/usePreview'
import { markupShots, openDocument, pickOcrFile } from '@/ocr/fileSource'
import { buildLocalPdf, sharePdf } from '@/pdf/localPdf'
import type { EditPage } from '@/pipeline/types'
import { useMarkup } from '@/store/markup'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { success, tap } from '@/utils/haptics'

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

type Brush = { kind: StrokeKind; color: string; width: number }
type Pen = { tool: ToolId; shape: ShapeId; brush: Brush }

type CardProps = {
  page: EditPage
  index: number
  total: number
  width: number
  editing: boolean
  // Pages are being scrolled, not drawn on.
  hand: boolean
  pen: Pen
  onEdit: () => void
  onCommit: (id: string, strokes: Stroke[]) => void
  onScrollBy: (dy: number) => void
}

// One page of the document. Looking at it, it is a picture. Editing, the same picture takes the pen:
// one finger draws, two fingers scroll the document.
const PageCard = memo(function PageCard({ page, index, total, width, editing, hand, pen, onEdit, onCommit, onScrollBy }: CardProps) {
  const styles = useStyles(makeStyles)
  const { colors } = useTheme()
  const size = orientedSize(page)
  const height = Math.round((width * size.height) / size.width)
  const short = shortEdge(width, height)
  const preview = usePreview(page, 1100, 60, 'markup-list')
  const marks = page.strokes.length + page.texts.length

  const [live, setLive] = useState<number[]>([])
  const [liveShape, setLiveShape] = useState<number[][]>([])
  const [erasing, setErasing] = useState<number[]>([])
  const [touch, setTouch] = useState<{ x: number; y: number } | null>(null)
  const [pending, setPending] = useState<{ n: number; stroke: Stroke }[]>([])
  const [shownRev, setShownRev] = useState(-1)

  // Strokes show at once from here; the picture catches up a moment later.
  useEffect(() => {
    setPending((p) => (p.some((x) => x.n <= shownRev) ? p.filter((x) => x.n > shownRev) : p))
  }, [shownRev])

  const state = useRef({ page, pen, width, height, content: size, editing, hand, onCommit, onScrollBy })
  state.current = { page, pen, width, height, content: size, editing, hand, onCommit, onScrollBy }
  const addPending = useRef((n: number, added: Stroke[]) => setPending((p) => [...p, ...added.map((stroke) => ({ n, stroke }))]))

  const responder = useMemo(() => {
    let origin = { x: 0, y: 0 }
    let points: number[] = []
    let action: 'free' | 'eraser' | 'shape' = 'free'
    let start = { x: 0, y: 0 }
    let last = { x: 0, y: 0 }
    let erased = new Set<number>()
    let scrolling = false
    let lastMid = 0

    const canDraw = () => state.current.editing && !state.current.hand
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
      setLive([])
      setLiveShape([])
      setErasing([])
      setTouch(null)
    }
    const mid = (t: readonly { pageY: number }[]) => (t[0].pageY + t[1].pageY) / 2

    return PanResponder.create({
      onStartShouldSetPanResponder: canDraw,
      onMoveShouldSetPanResponder: canDraw,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const touches = e.nativeEvent.touches
        scrolling = false
        points = []
        erased = new Set()
        if (touches.length >= 2) {
          scrolling = true
          lastMid = mid(touches)
          return
        }
        const t = touches[0] ?? e.nativeEvent
        origin = { x: t.locationX, y: t.locationY }
        const p = toNorm(0, 0)
        start = p
        last = p
        setTouch(origin)
        const tool = state.current.pen.tool
        action = tool === 'eraser' ? 'eraser' : tool === 'shape' ? 'shape' : 'free'
        if (action === 'free') {
          points = [p.x, p.y]
          setLive(px(p))
        } else if (action === 'eraser') eraseTo(p, p)
        else setLiveShape(shapeAt(p, p).map(stagePath))
      },
      onPanResponderMove: (e, g) => {
        const touches = e.nativeEvent.touches
        if (touches.length >= 2) {
          if (!scrolling) {
            scrolling = true
            clear()
            lastMid = mid(touches)
            return
          }
          const m = mid(touches)
          state.current.onScrollBy(m - lastMid)
          lastMid = m
          return
        }
        if (scrolling) return
        setTouch({ x: origin.x + g.dx, y: origin.y + g.dy })
        const p = toNorm(g.dx, g.dy)
        if (action === 'free') {
          if (points.length === 0) return
          points.push(p.x, p.y)
          const q = px(p)
          setLive((cur) => [...cur, q[0], q[1]])
        } else if (action === 'eraser') eraseTo(last, p)
        else setLiveShape(shapeAt(start, p).map(stagePath))
        last = p
      },
      onPanResponderRelease: () => {
        const cur = state.current
        const done = { action, points, erased, start, last, wasScrolling: scrolling }
        clear()
        scrolling = false
        if (done.wasScrolling) return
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
      onPanResponderTerminate: () => {
        scrolling = false
        clear()
      },
    })
  }, [])

  const toPx = (pts: number[]) => pts.map((v, j) => (j % 2 === 0 ? v * width : v * height))
  const inkSize = (s: Stroke) => Math.max(1, s.width * short)
  const overlay = pending.filter((p) => p.n > shownRev && page.strokes.includes(p.stroke))
  const liveStroke: Stroke | null = live.length >= 2 ? { kind: pen.brush.kind, color: pen.brush.color, width: pen.brush.width, points: live } : null
  const eraserRing = editing && !hand && pen.tool === 'eraser' && touch !== null
  const active = editing && !hand

  return (
    <View style={styles.card}>
      <View {...(active ? responder.panHandlers : {})} style={[styles.sheet, { width, height }, editing && styles.sheetEditing]}>
        <SwapImage uri={preview.uri} tag={preview.rev} onShown={(t) => setShownRev(t ?? -1)} />
        <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
          {overlay.map((o, i) => (
            <StrokeEl key={`p${i}`} px={toPx(o.stroke.points)} size={inkSize(o.stroke)} {...liveStyle(o.stroke.kind, o.stroke.color)} />
          ))}
          {liveStroke ? <StrokeEl px={live} size={inkSize(liveStroke)} {...liveStyle(pen.brush.kind, pen.brush.color)} /> : null}
          {liveShape.map((path, i) => (
            <StrokeEl key={`s${i}`} px={path} size={Math.max(1, pen.brush.width * short)} {...liveStyle(pen.brush.kind, pen.brush.color)} />
          ))}
          {erasing.map((i) => (page.strokes[i] ? <StrokeEl key={`e${i}`} px={toPx(page.strokes[i].points)} size={inkSize(page.strokes[i]) + 6} color={ERASE_MARK} opacity={1} /> : null))}
        </Canvas>
        {eraserRing && touch ? <View pointerEvents="none" style={[styles.ring, { left: touch.x - ERASE_REACH, top: touch.y - ERASE_REACH }]} /> : null}
        {preview.busy && !preview.uri ? <ActivityIndicator color={colors.bar} style={StyleSheet.absoluteFill} /> : null}
      </View>
      <View style={styles.cardFoot}>
        <Text style={styles.pageNo}>{`Page ${index + 1} of ${total}`}</Text>
        {editing ? (
          <Pressable
            onPress={() => {
              tap()
              router.push({ pathname: '/annotate', params: { id: page.id, mode: 'markup', src: 'markup' } })
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Zoom in or add text on page ${index + 1}`}
            style={styles.badge}
          >
            <Feather name="maximize-2" size={13} color={colors.inkSoft} />
            <Text style={styles.badgeText}>Zoom or add text</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={() => {
              tap()
              onEdit()
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Mark up page ${index + 1} of ${total}`}
            style={[styles.badge, marks > 0 && styles.badgeOn]}
          >
            <Feather name="edit-3" size={13} color={marks > 0 ? colors.white : colors.inkSoft} />
            <Text style={[styles.badgeText, marks > 0 && styles.badgeTextOn]}>{marks > 0 ? 'Marked' : 'Tap to mark up'}</Text>
          </Pressable>
        )}
      </View>
    </View>
  )
})

export default function MarkupDocument() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { width } = useWindowDimensions()
  const { docId, name: docName, uri: viewUri, pick } = useLocalSearchParams<{ docId?: string; name?: string; uri?: string; pick?: string }>()
  const pages = useMarkup((s) => s.pages)
  const name = useMarkup((s) => s.name)
  const [load, setLoad] = useState<Load>({ status: 'loading', message: 'Opening the file' })
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)

  // Editing: the pencil makes the pages themselves take the pen, with the tools in a drawer below.
  const canUndo = useMarkup((s) => s.history.length > 0)
  const canRedo = useMarkup((s) => s.future.length > 0)
  const [editing, setEditing] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [hand, setHand] = useState(false)
  const [tool, setTool] = useState<ToolId>('pen')
  const [shape, setShape] = useState<ShapeId>('rect')
  const [options, setOptions] = useState(false)
  const [inkColor, setInkColor] = useState('#FF3B30')
  const [hlColor, setHlColor] = useState('#FFCC00')
  const [widths, setWidths] = useState<Record<WidthKey, number>>({ pen: 0.004, pencil: 0.005, fountain: 0.009, highlight: 0.035, shape: 0.004 })
  const listRef = useRef<FlatList<EditPage>>(null)
  const offset = useRef(0)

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
  }, [docId, viewUri, pick, docName, attempt])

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
  const editingRef = useRef(editing)
  editingRef.current = editing
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (editingRef.current) setEditing(false)
      else leaveRef.current()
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

  const startEditing = () => {
    tap()
    setEditing(true)
    setHand(false)
    setDrawerOpen(true)
  }
  const stopEditing = () => {
    setEditing(false)
    setOptions(false)
  }
  const onCommit = useRef((id: string, strokes: Stroke[]) => {
    const page = useMarkup.getState().pages.find((p) => p.id === id)
    if (page) useMarkup.getState().commit(id, { strokes, texts: page.texts })
  }).current
  // Two fingers on a page move the document, so drawing never fights with scrolling.
  const onScrollBy = useRef((dy: number) => {
    offset.current = Math.max(0, offset.current - dy)
    listRef.current?.scrollToOffset({ offset: offset.current, animated: false })
  }).current

  // Draws every page with its marks into a new PDF. The original document is never written to.
  const saveCopy = async () => {
    setSaving(true)
    try {
      const dir = new Directory(Paths.cache, 'markup-export')
      if (dir.exists) dir.delete()
      dir.create({ intermediates: true })
      const files: { uri: string; width: number; height: number }[] = []
      const current = useMarkup.getState().pages
      for (let i = 0; i < current.length; i++) {
        const p = current[i]
        files.push(await renderToFile(p, Math.max(p.width, p.height), 90, new File(dir, `page-${i + 1}.jpg`)))
      }
      const pdf = await buildLocalPdf(files, `${useMarkup.getState().name || 'Document'} (marked)`)
      dir.delete()
      success()
      await sharePdf(pdf, pdf.name)
    } catch (e) {
      Alert.alert('Could not save a copy', userMessage(e, 'Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  const cardWidth = width - space.lg * 2

  return (
    <Screen edges={editing ? ['top'] : ['top', 'bottom']}>
      <Header
        title={name.length > 0 ? name : 'Markup'}
        leftTitle
        onBack={leave}
        right={
          load.status === 'ready' ? (
            <View style={styles.headerActions}>
              {editing ? (
                <>
                  <Pressable
                    onPress={() => {
                      tap()
                      useMarkup.getState().undo()
                    }}
                    disabled={!canUndo}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel="Undo"
                    style={styles.iconBtn}
                  >
                    <Feather name="corner-up-left" size={20} color={canUndo ? colors.ink : colors.inkFaint} />
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      tap()
                      useMarkup.getState().redo()
                    }}
                    disabled={!canRedo}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel="Redo"
                    style={styles.iconBtn}
                  >
                    <Feather name="corner-up-right" size={20} color={canRedo ? colors.ink : colors.inkFaint} />
                  </Pressable>
                </>
              ) : null}
              <Pressable
                onPress={() => (editing ? stopEditing() : startEditing())}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={editing ? 'Stop editing' : 'Edit the document'}
                accessibilityState={{ selected: editing }}
                style={[styles.iconBtn, editing && styles.iconOn]}
              >
                <Feather name="edit-3" size={20} color={editing ? colors.white : colors.ink} />
              </Pressable>
            </View>
          ) : undefined
        }
      />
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
          <FlatList
            ref={listRef}
            data={pages}
            extraData={{ editing, hand, pen }}
            keyExtractor={(p) => p.id}
            contentContainerStyle={styles.list}
            initialNumToRender={2}
            maxToRenderPerBatch={2}
            windowSize={5}
            removeClippedSubviews
            scrollEventThrottle={16}
            onScroll={(e) => {
              offset.current = e.nativeEvent.contentOffset.y
            }}
            // While drawing, the page is not scrolled by one finger. Two fingers on a page, or the Scroll button, move it.
            scrollEnabled={!editing || hand}
            renderItem={({ item, index }) => (
              <PageCard
                page={item}
                index={index}
                total={pages.length}
                width={cardWidth}
                editing={editing}
                hand={hand}
                pen={pen}
                onEdit={startEditing}
                onCommit={onCommit}
                onScrollBy={onScrollBy}
              />
            )}
            ListHeaderComponent={
              <View style={styles.note}>
                <Feather name={editing ? 'edit-3' : 'shield'} size={16} color={colors.inkSoft} />
                <Text style={[type.small, styles.noteText]}>
                  {editing
                    ? hand
                      ? 'Scroll is on: drag to move through the pages. Pick a tool to draw again.'
                      : 'Draw on any page with one finger. Use two fingers to scroll.'
                    : 'Tap the pencil to draw on the pages. Your marks stay on this phone; the document in InterNyay is not changed.'}
                </Text>
              </View>
            }
          />
          {editing ? (
            <MarkupTray
              title="Markup"
              drawer
              open={drawerOpen}
              onToggleOpen={() => {
                setDrawerOpen((o) => !o)
                setOptions(false)
              }}
              onDone={stopEditing}
              leftAction={
                <Pressable
                  onPress={() => {
                    tap()
                    setHand((h) => !h)
                    setOptions(false)
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Scroll the pages"
                  accessibilityState={{ selected: hand }}
                  style={[styles.scrollBtn, hand && styles.scrollBtnOn]}
                >
                  <Feather name="move" size={15} color="#FFFFFF" />
                  <Text style={styles.scrollText}>Scroll</Text>
                </Pressable>
              }
              toolset={TOOLSET}
              muted={hand}
              tool={tool}
              onTool={(next) => {
                setTool(next)
                setHand(false)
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
              onToggleOptions={() => {
                setHand(false)
                setOptions((o) => !o)
              }}
            />
          ) : (
            <View style={styles.actions}>
              <Button
                label={saving ? 'Saving…' : marked > 0 ? `Save a copy (${marked} page${marked === 1 ? '' : 's'} marked)` : 'Mark up a page to save a copy'}
                icon="share-2"
                onPress={() => void saveCopy()}
                disabled={marked === 0 || saving}
                loading={saving}
                style={styles.flex}
              />
            </View>
          )}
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
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.barTint },
  badgeOn: { backgroundColor: colors.bar },
  badgeText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  badgeTextOn: { color: colors.white },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  iconOn: { backgroundColor: colors.bar },
  sheetEditing: { borderColor: EDIT_RING, borderWidth: 2 },
  ring: { position: 'absolute', width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'rgba(0,0,0,0.6)', backgroundColor: 'rgba(255,255,255,0.35)' },
  scrollBtn: { minWidth: 72, height: 30, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.12)' },
  scrollBtnOn: { backgroundColor: '#5E9BF5' },
  scrollText: { fontFamily: fonts.sansMedium, fontSize: 13, color: '#FFFFFF' },
  actions: { flexDirection: 'row', paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface },
})
