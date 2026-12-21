import { Feather } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { Canvas, DashPathEffect, Path, Rect as SkRect } from '@shopify/react-native-skia'
import { StatusBar } from 'expo-status-bar'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, type LayoutChangeEvent, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { PressScale } from '@/components/PressScale'
import { LiveMagnifier } from '@/components/LiveMagnifier'
import { MarkupTray, TRAY, type ToolId } from '@/components/MarkupTray'
import { SwapImage } from '@/components/SwapImage'
import { Sheet } from '@/components/Sheet'
import { LiveInk, LiveShapes, StrokeEl, smoothPath, liveStyle } from '@/components/StrokeEl'
import { Button, Screen } from '@/components/ui'
import {
  TEXT_COLORS,
  clamp01,
  isDrawn,
  moveStrokes,
  orientedSize,
  shapePaths,
  shortEdge,
  simplifyPoints,
  strokeBounds,
  strokeNear,
  strokesInLasso,
  textBounds,
  type ShapeId,
  type Stroke,
  type StrokeKind,
  type TextBox,
} from '@/imaging/marks'
import { lensScale, type Rect as LensRect } from '@/imaging/magnify'
import { measureText } from '@/imaging/render'
import { usePreview } from '@/imaging/usePreview'
import type { EditPage } from '@/pipeline/types'
import { useDraft } from '@/store/draft'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'
import { newId } from '@/utils/format'

type Mode = 'markup' | 'magic' | 'cleanup' | 'text'
type Snapshot = { strokes: Stroke[]; texts: TextBox[] }
type Rect = { x: number; y: number; w: number; h: number }
type Action = 'free' | 'eraser' | 'lasso' | 'move' | 'shape'
type WidthKey = 'pen' | 'pencil' | 'fountain' | 'highlight' | 'shape'

const LOUPE = 132
const LOUPE_ZOOM = 2.5
const MAX_ZOOM = 6
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(1, z))
type View2D = { z: number; x: number; y: number }
const MODES: Mode[] = ['markup', 'magic', 'cleanup', 'text']
const TITLES: Record<Mode, string> = { markup: 'Markup', magic: 'Magic eraser', cleanup: 'Cleanup', text: 'Add text' }
const HINTS: Record<Mode, string> = {
  markup: '',
  magic: 'Paint over a stain, mark or signature. Only the ink under the brush is replaced, with the paper around it. Pinch with two fingers to zoom in and move the page for exact work.',
  cleanup: 'Paint over anything you want wiped to clean white. Pinch with two fingers to zoom in and move the page.',
  text: 'Tap Add text, type your words, then drag the box wherever you want it on the page.',
}
const RANGES: Record<WidthKey, [number, number]> = {
  pen: [0.002, 0.02],
  pencil: [0.002, 0.02],
  fountain: [0.004, 0.03],
  highlight: [0.015, 0.07],
  shape: [0.002, 0.02],
}
const SELECT = '#5E9BF5'
const ERASE_MARK = 'rgba(255,59,48,0.55)'
// How close the eraser has to be to a stroke, in screen points.
const ERASE_REACH = 14

function DarkSlider({ label, value, min, max, onDone }: { label: string; value: number; min: number; max: number; onDone: (v: number) => void }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.sliderRow}>
      <Text style={styles.sliderName}>{label}</Text>
      <Slider
        key={value}
        style={styles.slider}
        minimumValue={min}
        maximumValue={max}
        value={value}
        minimumTrackTintColor={SELECT}
        maximumTrackTintColor="rgba(255,255,255,0.25)"
        thumbTintColor="#FFFFFF"
        onSlidingComplete={onDone}
        accessibilityLabel={label}
      />
    </View>
  )
}

function DarkButton({ label, icon, onPress, danger }: { label: string; icon: 'plus' | 'trash-2' | 'edit-2'; onPress: () => void; danger?: boolean }) {
  const styles = useStyles(makeStyles)
  return (
    <PressScale onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.darkBtn}>
      <Feather name={icon} size={18} color={danger ? '#FF6B63' : TRAY.text} />
      <Text style={[styles.darkBtnText, danger && { color: '#FF6B63' }]}>{label}</Text>
    </PressScale>
  )
}

function Swatches({ palette, value, onChange }: { palette: string[]; value: string; onChange: (c: string) => void }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.swatches}>
      {palette.map((c) => (
        <PressScale
          key={c}
          onPress={() => {
            tap()
            onChange(c)
          }}
          accessibilityRole="button"
          accessibilityLabel={`Colour ${c}`}
          accessibilityState={{ selected: value === c }}
          style={[styles.swatch, { backgroundColor: c }, value === c && styles.swatchOn]}
        />
      ))}
    </View>
  )
}

function TextFrame({ rect, selected, onSelect, onEdit, onMove, onScale }: { rect: Rect; selected: boolean; onSelect: () => void; onEdit: () => void; onMove: (dx: number, dy: number) => void; onScale: (factor: number) => void }) {
  const styles = useStyles(makeStyles)
  const dragX = useSharedValue(0)
  const dragY = useSharedValue(0)
  const grow = useSharedValue(0)
  const baseW = Math.max(rect.w, 32)
  const baseH = Math.max(rect.h, 32)

  const move = usePanGesture({
    minDistance: 0,
    onBegin: () => {
      'worklet'
      scheduleOnRN(onSelect)
    },
    onUpdate: (e) => {
      'worklet'
      dragX.set(e.translationX)
      dragY.set(e.translationY)
    },
    onDeactivate: (e) => {
      'worklet'
      const moved = Math.abs(e.translationX) + Math.abs(e.translationY) > 4
      dragX.set(0)
      dragY.set(0)
      if (moved) scheduleOnRN(onMove, e.translationX, e.translationY)
      else if (selected) scheduleOnRN(onEdit)
    },
  })

  const resize = usePanGesture({
    minDistance: 0,
    onUpdate: (e) => {
      'worklet'
      grow.set(e.translationX)
    },
    onDeactivate: (e) => {
      'worklet'
      grow.set(0)
      scheduleOnRN(onScale, Math.max(0.3, (baseW + e.translationX) / baseW))
    },
  })

  const frameStyle = useAnimatedStyle(() => {
    const factor = Math.max(0.3, (baseW + grow.get()) / baseW)
    return {
      width: baseW * factor,
      height: baseH * factor,
      transform: [{ translateX: dragX.get() }, { translateY: dragY.get() }],
    }
  })

  return (
    <GestureDetector gesture={move}>
      <Animated.View
        accessibilityRole="button"
        accessibilityLabel="Text box"
        accessibilityState={{ selected }}
        style={[styles.frame, selected && styles.frameOn, { left: rect.x - (baseW - rect.w) / 2, top: rect.y - (baseH - rect.h) / 2 }, frameStyle]}
      >
        {selected ? (
          <GestureDetector gesture={resize}>
            <View accessibilityRole="adjustable" accessibilityLabel="Drag to resize text" style={styles.grip} hitSlop={12} />
          </GestureDetector>
        ) : null}
      </Animated.View>
    </GestureDetector>
  )
}

export default function Annotate() {
  const { colors, dark } = useTheme()
  const styles = useStyles(makeStyles)
  const { id, mode: modeParam } = useLocalSearchParams<{ id: string; mode?: string }>()
  const initialMode: Mode = MODES.includes(modeParam as Mode) ? (modeParam as Mode) : 'markup'
  const page = useDraft((s) => s.pages.find((p) => p.id === id))

  const [mode, setMode] = useState<Mode>(initialMode)
  const [strokes, setStrokes] = useState<Stroke[]>(page?.strokes ?? [])
  const [texts, setTexts] = useState<TextBox[]>(page?.texts ?? [])
  const [history, setHistory] = useState<Snapshot[]>([])
  const [future, setFuture] = useState<Snapshot[]>([])
  const [edit, setEdit] = useState(0)
  const [pending, setPending] = useState<{ n: number; stroke: Stroke }[]>([])
  const live = useSharedValue<number[]>([])
  const focus = useSharedValue({ x: 0, y: 0 })
  const lens = useSharedValue(0)
  const liveShape = useSharedValue<number[][]>([])
  const lassoPx = useSharedValue<number[]>([])
  const lassoPath = useDerivedValue(() => smoothPath(lassoPx.get()))
  const [erasing, setErasing] = useState<number[]>([])
  const [selection, setSelection] = useState<number[]>([])
  const [shift, setShift] = useState<{ x: number; y: number } | null>(null)
  const [touch, setTouch] = useState<{ x: number; y: number } | null>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [shownRev, setShownRev] = useState(-1)
  const [view, setView] = useState<View2D>({ z: 1, x: 0, y: 0 })
  const viewSV = useSharedValue<View2D>({ z: 1, x: 0, y: 0 })

  const [tool, setTool] = useState<ToolId>('pen')
  const [shape, setShape] = useState<ShapeId>('rect')
  const [options, setOptions] = useState(false)
  const [inkColor, setInkColor] = useState('#FF3B30')
  const [hlColor, setHlColor] = useState('#FFCC00')
  const [widths, setWidths] = useState<Record<WidthKey, number>>({ pen: 0.004, pencil: 0.005, fountain: 0.009, highlight: 0.035, shape: 0.004 })
  const [eraseWidth, setEraseWidth] = useState(0.045)

  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ value: string; id?: string } | null>(null)

  const content = page ? orientedSize(page) : { width: 1, height: 1 }
  const rect: Rect = useMemo(() => {
    if (box.w === 0 || box.h === 0) return { x: 0, y: 0, w: 0, h: 0 }
    const scale = Math.min(box.w / content.width, box.h / content.height)
    const w = content.width * scale
    const h = content.height * scale
    return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h }
  }, [box, content.width, content.height])

  // The editor previews the page without a paper size so that screen positions map straight onto the content.
  const working: EditPage | undefined = useMemo(
    () => (page ? { ...page, strokes, texts, pageSize: 'auto', photoScale: 1, photoX: 0, photoY: 0, rev: edit } : undefined),
    [page, strokes, texts, edit],
  )
  const session = useRef(newId()).current
  const holdInk = useRef(false)
  // Zoomed in, the picture is drawn larger so it stays sharp.
  const preview = usePreview(working, view.z > 1.6 ? 2400 : 1400, 60, `ann${page?.rev ?? 0}:${session}`)

  const drawing = mode === 'markup' && tool !== 'eraser' && tool !== 'lasso'
  const kind: StrokeKind = mode === 'magic' ? 'magic' : mode === 'cleanup' ? 'clean' : tool === 'highlight' ? 'highlight' : tool === 'pencil' ? 'pencil' : 'pen'
  const widthKey: WidthKey = tool === 'pen' || tool === 'pencil' || tool === 'fountain' || tool === 'highlight' || tool === 'shape' ? tool : 'pen'
  const brush = {
    kind,
    color: tool === 'highlight' ? hlColor : inkColor,
    width: mode === 'markup' ? widths[widthKey] : eraseWidth,
  }
  const inks: Partial<Record<ToolId, string>> = { pen: inkColor, pencil: inkColor, fountain: inkColor, shape: inkColor, highlight: hlColor }

  const state = useRef({ strokes, texts, edit, brush, rect, mode, view, box, tool, shape, selection, content })
  state.current = { strokes, texts, edit, brush, rect, mode, view, box, tool, shape, selection, content }

  const commit = (next: Snapshot, added?: Stroke[]) => {
    const cur = state.current
    setHistory((h) => [...h, { strokes: cur.strokes, texts: cur.texts }])
    setFuture([])
    setStrokes(next.strokes)
    setTexts(next.texts)
    const n = cur.edit + 1
    setEdit(n)
    state.current = { ...cur, strokes: next.strokes, texts: next.texts, edit: n }
    if (added && added.length > 0) setPending((p) => [...p, ...added.map((stroke) => ({ n, stroke }))])
  }
  const commitRef = useRef(commit)
  commitRef.current = commit

  useEffect(() => {
    if (!holdInk.current) return
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!holdInk.current) return
        holdInk.current = false
        live.set([])
        liveShape.set([])
      }),
    )
  }, [edit, live, liveShape])

  const cancelRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    if (!page) router.back()
  }, [page])

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      cancelRef.current()
      return true
    })
    return () => sub.remove()
  }, [])

  // One finger works the current tool. Two fingers zoom and move the page; whatever was started is dropped.
  const engine = useMemo(() => {
    let origin = { x: 0, y: 0 }
    let points: number[] = []
    let action: Action = 'free'
    let start = { x: 0, y: 0 }
    let last = { x: 0, y: 0 }
    let erased = new Set<number>()
    let lasso: number[] = []
    let moved = { x: 0, y: 0 }
    let travelled = false
    let dropped = false

    const toNorm = (dx: number, dy: number) => {
      const { rect: r, view: v } = state.current
      if (r.w === 0 || r.h === 0) return null
      const cx = (origin.x + dx - v.x) / v.z
      const cy = (origin.y + dy - v.y) / v.z
      return { x: clamp01((cx - r.x) / r.w), y: clamp01((cy - r.y) / r.h) }
    }
    const px = (p: { x: number; y: number }) => {
      const r = state.current.rect
      return [r.x + p.x * r.w, r.y + p.y * r.h]
    }
    const stagePath = (path: number[]) => {
      const r = state.current.rect
      return path.map((v, j) => (j % 2 === 0 ? r.x + v * r.w : r.y + v * r.h))
    }
    const pickAction = (): Action => {
      const cur = state.current
      if (cur.mode !== 'markup') return 'free'
      if (cur.tool === 'eraser') return 'eraser'
      if (cur.tool === 'lasso') return 'lasso'
      if (cur.tool === 'shape') return 'shape'
      return 'free'
    }
    const shapeAt = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const c = state.current.content
      return shapePaths(state.current.shape, a, b, c.width, c.height)
    }
    // Strokes close to the finger, checked along the way from the last point so a fast swipe skips none.
    const eraseTo = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const { strokes: all, content: c, rect: r, view: v } = state.current
      if (r.w === 0) return
      const reach = ERASE_REACH / ((r.w / c.width) * v.z)
      const steps = Math.max(1, Math.ceil((Math.hypot((b.x - a.x) * r.w, (b.y - a.y) * r.h) * v.z) / 6))
      const before = erased.size
      for (let k = 0; k <= steps; k++) {
        const x = a.x + ((b.x - a.x) * k) / steps
        const y = a.y + ((b.y - a.y) * k) / steps
        all.forEach((s, i) => {
          if (!erased.has(i) && isDrawn(s) && strokeNear(s, x, y, reach, c.width, c.height)) erased.add(i)
        })
      }
      if (erased.size !== before) setErasing([...erased])
    }
    const reset = (keepInk = false) => {
      points = []
      lasso = []
      erased = new Set()
      moved = { x: 0, y: 0 }
      if (!keepInk) {
        live.set([])
        liveShape.set([])
      }
      lens.set(0)
      lassoPx.set([])
      setErasing([])
      setShift(null)
      setTouch(null)
    }

    return {
      begin: (x: number, y: number) => {
        holdInk.current = false
        live.set([])
        liveShape.set([])
        origin = { x, y }
        points = []
        lasso = []
        erased = new Set()
        moved = { x: 0, y: 0 }
        travelled = false
        dropped = false
        const p = toNorm(0, 0)
        if (!p) return
        start = p
        last = p
        action = pickAction()
        focus.set(origin)
        lens.set(1)
        if (action === 'eraser') setTouch(origin)
        if (action === 'free') {
          points = [p.x, p.y]
          live.set(px(p))
        } else if (action === 'eraser') {
          eraseTo(p, p)
        } else if (action === 'shape') {
          liveShape.set(shapeAt(p, p).map(stagePath))
        } else {
          const { selection: sel, strokes: all } = state.current
          const b = strokeBounds(all, sel)
          const pad = 0.02
          if (sel.length > 0 && b && p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad) {
            action = 'move'
            setShift({ x: 0, y: 0 })
          } else {
            setSelection([])
            lasso = [p.x, p.y]
            lassoPx.set(px(p))
          }
        }
      },
      move: (dx: number, dy: number) => {
        if (dropped) return
        travelled = true
        const at = { x: origin.x + dx, y: origin.y + dy }
        focus.set(at)
        if (action === 'eraser') setTouch(at)
        const p = toNorm(dx, dy)
        if (!p) return
        if (action === 'free') {
          if (points.length === 0) return
          points.push(p.x, p.y)
          const q = px(p)
          live.set([...live.get(), q[0], q[1]])
        } else if (action === 'eraser') {
          eraseTo(last, p)
        } else if (action === 'shape') {
          liveShape.set(shapeAt(start, p).map(stagePath))
        } else if (action === 'lasso') {
          lasso.push(p.x, p.y)
          const q = px(p)
          lassoPx.set([...lassoPx.get(), q[0], q[1]])
        } else if (action === 'move') {
          moved = { x: p.x - start.x, y: p.y - start.y }
          setShift(moved)
        }
        last = p
      },
      abandon: () => {
        dropped = true
        reset()
      },
      end: (canceled: boolean) => {
        const cur = state.current
        const done = { action, points, lasso, erased, moved, start, last, skip: dropped || (canceled && travelled) }
        const keepInk = !done.skip && (done.action === 'free' || done.action === 'shape')
        reset(keepInk)
        if (keepInk) {
          holdInk.current = true
          setTimeout(() => {
            if (!holdInk.current) return
            holdInk.current = false
            live.set([])
            liveShape.set([])
          }, 400)
        }
        dropped = false
        travelled = false
        if (done.skip) return
        if (done.action === 'free') {
          if (done.points.length < 2) return
          const b = cur.brush
          const stroke: Stroke = { kind: b.kind, color: b.color, width: b.width, points: simplifyPoints(done.points, 0.0015) }
          commitRef.current({ strokes: [...cur.strokes, stroke], texts: cur.texts }, [stroke])
        } else if (done.action === 'eraser') {
          if (done.erased.size === 0) return
          commitRef.current({ strokes: cur.strokes.filter((_, i) => !done.erased.has(i)), texts: cur.texts })
        } else if (done.action === 'shape') {
          const r = cur.rect
          const far = Math.hypot((done.last.x - done.start.x) * r.w, (done.last.y - done.start.y) * r.h) * cur.view.z
          if (far < 8) return
          const b = cur.brush
          const added: Stroke[] = shapePaths(cur.shape, done.start, done.last, cur.content.width, cur.content.height).map((points) => ({ kind: b.kind, color: b.color, width: b.width, points }))
          commitRef.current({ strokes: [...cur.strokes, ...added], texts: cur.texts }, added)
        } else if (done.action === 'lasso') {
          setSelection(strokesInLasso(cur.strokes, done.lasso))
        } else if (done.action === 'move') {
          if (Math.abs(done.moved.x) + Math.abs(done.moved.y) < 0.002) return
          commitRef.current({ strokes: moveStrokes(cur.strokes, cur.selection, done.moved.x, done.moved.y), texts: cur.texts })
        }
      },
    }
  }, [])

  const hold = useRef({ pinch: false, pan: false })
  const grip = useRef<{ view0: View2D; cx: number; cy: number } | null>(null)
  const fingers = useRef({ scale: 1, x: 0, y: 0 })
  const emitZoom = () => {
    if (!hold.current.pinch || !hold.current.pan) return
    const m = fingers.current
    if (!grip.current) {
      engine.abandon()
      const v = viewSV.get()
      grip.current = { view0: v, cx: (m.x - v.x) / v.z, cy: (m.y - v.y) / v.z }
    }
    const g = grip.current
    const z = clampZoom(g.view0.z * m.scale)
    const { w, h } = state.current.box
    viewSV.set({
      z,
      x: Math.min(0, Math.max(w * (1 - z), m.x - g.cx * z)),
      y: Math.min(0, Math.max(h * (1 - z), m.y - g.cy * z)),
    })
  }
  const endZoom = (key: 'pinch' | 'pan') => {
    hold.current[key] = false
    if (grip.current) {
      grip.current = null
      setView(viewSV.get())
    }
  }

  const enabled = mode !== 'text'

  const draw = usePanGesture({
    runOnJS: true,
    enabled,
    maxPointers: 1,
    minDistance: 0,
    onBegin: (e) => engine.begin(e.x, e.y),
    onUpdate: (e) => engine.move(e.translationX, e.translationY),
    onFinalize: (e) => engine.end(e.canceled),
  })

  const pinch = usePinchGesture({
    runOnJS: true,
    enabled,
    onActivate: () => {
      hold.current.pinch = true
      fingers.current.scale = 1
    },
    onUpdate: (e) => {
      fingers.current.scale = e.scale
      emitZoom()
    },
    onFinalize: () => endZoom('pinch'),
  })

  const twoFingers = usePanGesture({
    runOnJS: true,
    enabled,
    minPointers: 2,
    minDistance: 0,
    averageTouches: true,
    onActivate: (e) => {
      hold.current.pan = true
      fingers.current.x = e.x
      fingers.current.y = e.y
    },
    onUpdate: (e) => {
      fingers.current.x = e.x
      fingers.current.y = e.y
      emitZoom()
    },
    onFinalize: () => endZoom('pan'),
  })

  const stage = useSimultaneousGestures(draw, pinch, twoFingers)

  useEffect(() => {
    viewSV.set(view)
  }, [view, viewSV])

  const overlayStyle = useAnimatedStyle(() => {
    const v = viewSV.get()
    return { transform: [{ translateX: v.x }, { translateY: v.y }, { scale: v.z }] }
  })

  if (!page || !working) return <Screen>{null}</Screen>

  const dirty = history.length > 0
  const overlay = pending.filter((p) => p.n > shownRev && strokes.includes(p.stroke))
  const short = shortEdge(rect.w, rect.h)
  const zoomed: LensRect = { x: view.x + rect.x * view.z, y: view.y + rect.y * view.z, w: rect.w * view.z, h: rect.h * view.z }
  const toPx = (pts: number[]) => pts.map((v, j) => (j % 2 === 0 ? rect.x + v * rect.w : rect.y + v * rect.h))

  const undo = () => {
    const last = history[history.length - 1]
    if (!last) return
    tap()
    setFuture((f) => [...f, { strokes, texts }])
    setHistory((h) => h.slice(0, -1))
    setStrokes(last.strokes)
    setTexts(last.texts)
    setEdit((e) => e + 1)
    setSelected(null)
    setSelection([])
  }

  const redo = () => {
    const next = future[future.length - 1]
    if (!next) return
    tap()
    setHistory((h) => [...h, { strokes, texts }])
    setFuture((f) => f.slice(0, -1))
    setStrokes(next.strokes)
    setTexts(next.texts)
    setEdit((e) => e + 1)
    setSelected(null)
    setSelection([])
  }

  const done = () => {
    if (dirty) useDraft.getState().updatePage(page.id, { strokes, texts })
    router.back()
  }

  const cancel = () => {
    if (!dirty) {
      router.back()
      return
    }
    Alert.alert('Discard changes?', 'Your edits to this page will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => router.back() },
    ])
  }

  cancelRef.current = cancel

  const clearAll = () => {
    if (strokes.length === 0 && texts.length === 0) return
    Alert.alert('Remove all markup?', 'This removes every stroke and text box on this page.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove all',
        style: 'destructive',
        onPress: () => {
          setSelection([])
          commit({ strokes: [], texts: [] })
        },
      },
    ])
  }

  const deleteSelection = () => {
    if (selection.length === 0) return
    tap()
    const gone = new Set(selection)
    setSelection([])
    commit({ strokes: strokes.filter((_, i) => !gone.has(i)), texts })
  }

  const pickTool = (next: ToolId) => {
    setTool(next)
    setOptions(false)
    setSelection([])
  }

  const onLayout = (e: LayoutChangeEvent) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })

  // ---- text ----
  const selectedBox = texts.find((t) => t.id === selected) ?? null
  const patchText = (tid: string, change: Partial<TextBox>) =>
    commit({ strokes, texts: texts.map((t) => (t.id === tid ? { ...t, ...change } : t)) })

  const frameFor = (t: TextBox): Rect => {
    const m = measureText(t, content.width, content.height)
    const b = textBounds(t, content.width, content.height, m.width, m.height)
    const k = rect.w / content.width
    return { x: rect.x + b.x * k, y: rect.y + b.y * k, w: b.width * k, h: b.height * k }
  }

  const saveText = () => {
    if (!editing) return
    const value = editing.value.trim()
    if (value.length > 0 && editing.id) {
      patchText(editing.id, { text: value })
    } else if (value.length > 0) {
      const nudge = (texts.length % 6) * 0.04
      const fresh: TextBox = { id: newId(), text: value, cx: 0.5, cy: Math.min(0.9, 0.3 + nudge), size: 0.035, w: 0.6, color: TEXT_COLORS[0], bg: false, rot: 0 }
      commit({ strokes, texts: [...texts, fresh] })
      setSelected(fresh.id)
    }
    setEditing(null)
  }

  // ---- what is drawn over the page ----
  const sel = selection.filter((i) => i < strokes.length)
  const selBounds = strokeBounds(strokes, sel)
  const shiftBy = shift ?? { x: 0, y: 0 }
  const selBox = selBounds
    ? { x: rect.x + (selBounds.x0 + shiftBy.x) * rect.w, y: rect.y + (selBounds.y0 + shiftBy.y) * rect.h, w: (selBounds.x1 - selBounds.x0) * rect.w, h: (selBounds.y1 - selBounds.y0) * rect.h }
    : null
  const inkSize = (s: Stroke) => Math.max(1, s.width * short)
  const shown = (s: Stroke) => (shift ? toPx(s.points).map((v, j) => v + (j % 2 === 0 ? shift.x * rect.w : shift.y * rect.h)) : toPx(s.points))
  const eraserRing = tool === 'eraser' && mode === 'markup' && touch !== null
  const loupe = !!preview.uri && box.w > 0 && view.z < 2 && (mode === 'magic' || mode === 'cleanup' || (mode === 'markup' && drawing && tool !== 'shape'))

  return (
    <Screen edges={['top']} style={styles.screen}>
      <StatusBar style="light" />
      <View style={styles.top}>
        <View style={styles.topGroup}>
          <PressScale onPress={undo} disabled={!dirty} hitSlop={6} accessibilityRole="button" accessibilityLabel="Undo" style={styles.iconBtn}>
            <Feather name="corner-up-left" size={22} color={dirty ? TRAY.text : 'rgba(255,255,255,0.28)'} />
          </PressScale>
          <PressScale onPress={redo} disabled={future.length === 0} hitSlop={6} accessibilityRole="button" accessibilityLabel="Redo" style={styles.iconBtn}>
            <Feather name="corner-up-right" size={22} color={future.length > 0 ? TRAY.text : 'rgba(255,255,255,0.28)'} />
          </PressScale>
        </View>
        <View style={styles.topGroup}>
          {mode === 'markup' || mode === 'text' ? (
            <PressScale
              onPress={() => {
                setMode(mode === 'text' ? 'markup' : 'text')
                setOptions(false)
                setSelection([])
              }}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={mode === 'text' ? 'Back to drawing' : 'Add text'}
              accessibilityState={{ selected: mode === 'text' }}
              style={[styles.iconBtn, mode === 'text' && styles.iconOn]}
            >
              <Feather name={mode === 'text' ? 'edit-3' : 'type'} size={21} color={TRAY.text} />
            </PressScale>
          ) : null}
          <PressScale onPress={clearAll} hitSlop={6} accessibilityRole="button" accessibilityLabel="Remove all markup" style={styles.iconBtn}>
            <Feather name="trash-2" size={21} color={strokes.length + texts.length > 0 ? '#FF6B63' : 'rgba(255,255,255,0.28)'} />
          </PressScale>
        </View>
      </View>

      <GestureDetector gesture={stage}>
        <View style={styles.stage} onLayout={onLayout}>
          <Animated.View pointerEvents="none" style={[styles.overlay, styles.overlayOrigin, overlayStyle]}>
            <SwapImage uri={preview.uri} tag={preview.rev} onShown={(t) => {
                const next = t ?? -1
                requestAnimationFrame(() => requestAnimationFrame(() => setShownRev(next)))
              }} />
            <Canvas style={styles.overlay} pointerEvents="none">
              {overlay.map((o, i) => {
                const style = liveStyle(o.stroke.kind, o.stroke.color)
                return <StrokeEl key={`p${i}`} px={toPx(o.stroke.points)} size={inkSize(o.stroke)} {...style} />
              })}
              <LiveInk points={live} size={Math.max(1, brush.width * short)} {...liveStyle(kind, brush.color)} />
              <LiveShapes shapes={liveShape} size={Math.max(1, brush.width * short)} {...liveStyle(kind, brush.color)} />
              {erasing.map((i) => (strokes[i] ? <StrokeEl key={`e${i}`} px={toPx(strokes[i].points)} size={inkSize(strokes[i]) + 6} color={ERASE_MARK} opacity={1} /> : null))}
              {sel.map((i) => (
                <StrokeEl key={`h${i}`} px={shown(strokes[i])} size={inkSize(strokes[i]) + 8} color={SELECT} opacity={0.35} />
              ))}
              {shift ? sel.map((i) => <StrokeEl key={`g${i}`} px={shown(strokes[i])} size={inkSize(strokes[i])} {...liveStyle(strokes[i].kind, strokes[i].color)} />) : null}
              {selBox ? (
                <SkRect x={selBox.x - 6} y={selBox.y - 6} width={selBox.w + 12} height={selBox.h + 12} style="stroke" strokeWidth={1.5 / view.z} color={SELECT}>
                  <DashPathEffect intervals={[8 / view.z, 6 / view.z]} />
                </SkRect>
              ) : null}
              <Path path={lassoPath} style="stroke" strokeWidth={2 / view.z} color={SELECT}>
                <DashPathEffect intervals={[8 / view.z, 6 / view.z]} />
              </Path>
            </Canvas>
          </Animated.View>

          {view.z > 1.01 ? (
            <PressScale onPress={() => setView({ z: 1, x: 0, y: 0 })} style={styles.zoomPill} accessibilityRole="button" accessibilityLabel="Show whole page">
              <Feather name="minimize" size={14} color="#FFFFFF" />
              <Text style={styles.zoomPillText}>{`${view.z.toFixed(1)}×  Fit`}</Text>
            </PressScale>
          ) : null}

          {tool === 'lasso' && mode === 'markup' && sel.length > 0 && !shift ? (
            <View style={styles.selBar}>
              <Text style={styles.selText}>{sel.length === 1 ? '1 mark selected' : `${sel.length} marks selected`}</Text>
              <PressScale onPress={deleteSelection} hitSlop={8} accessibilityRole="button" accessibilityLabel="Delete selected marks" style={styles.selBtn}>
                <Feather name="trash-2" size={16} color="#FF6B63" />
                <Text style={styles.selDelete}>Delete</Text>
              </PressScale>
              <PressScale onPress={() => setSelection([])} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear selection" style={styles.selBtn}>
                <Feather name="x" size={18} color={TRAY.text} />
              </PressScale>
            </View>
          ) : null}

          {eraserRing && touch ? <View pointerEvents="none" style={[styles.ring, { left: touch.x - ERASE_REACH, top: touch.y - ERASE_REACH }]} /> : null}

          {loupe && preview.uri ? (
            <LiveMagnifier
              uri={preview.uri}
              shown={zoomed}
              focus={focus}
              visible={lens}
              diameter={LOUPE}
              magnification={LOUPE_ZOOM}
              box={box}
              ring={mode === 'magic' || mode === 'cleanup' ? Math.max(1, brush.width * short) * view.z * lensScale(zoomed, LOUPE_ZOOM) : undefined}
            />
          ) : null}

          {mode === 'text'
            ? texts.map((t) => (
                <TextFrame
                  key={t.id}
                  rect={frameFor(t)}
                  selected={t.id === selected}
                  onSelect={() => setSelected(t.id)}
                  onEdit={() => setEditing({ value: t.text, id: t.id })}
                  onScale={(f) => patchText(t.id, { size: Math.min(0.2, Math.max(0.012, t.size * f)), w: Math.min(2.5, Math.max(0.05, t.w * f)) })}
                  onMove={(dx, dy) => patchText(t.id, { cx: clamp01(t.cx + dx / rect.w), cy: clamp01(t.cy + dy / rect.h) })}
                />
              ))
            : null}

          {preview.busy && !preview.uri ? (
            <View style={styles.busy} pointerEvents="none">
              <ActivityIndicator color="#FFFFFF" />
            </View>
          ) : null}
        </View>
      </GestureDetector>

      {mode === 'markup' ? (
        <MarkupTray
          title="Markup"
          onCancel={cancel}
          onDone={done}
          tool={tool}
          onTool={pickTool}
          color={tool === 'highlight' ? hlColor : inkColor}
          inks={inks}
          onColor={tool === 'highlight' ? setHlColor : setInkColor}
          width={widths[widthKey]}
          widthRange={RANGES[widthKey]}
          onWidth={(v) => setWidths((w) => ({ ...w, [widthKey]: v }))}
          shape={shape}
          onShape={setShape}
          options={options}
          onToggleOptions={() => setOptions((o) => !o)}
        />
      ) : (
        <MarkupTray title={TITLES[mode]} onCancel={cancel} onDone={done}>
          {mode === 'magic' || mode === 'cleanup' ? (
            <>
              <Text style={styles.hint}>{HINTS[mode]}</Text>
              <DarkSlider label="Brush size" value={eraseWidth} min={0.012} max={0.12} onDone={setEraseWidth} />
            </>
          ) : null}
          {mode === 'text' ? (
            <>
              <View style={styles.row}>
                <DarkButton label="Add text" icon="plus" onPress={() => setEditing({ value: '' })} />
                {selectedBox ? <DarkButton label="Edit" icon="edit-2" onPress={() => setEditing({ value: selectedBox.text, id: selectedBox.id })} /> : null}
                {selectedBox ? (
                  <DarkButton
                    label="Delete"
                    icon="trash-2"
                    danger
                    onPress={() => {
                      commit({ strokes, texts: texts.filter((t) => t.id !== selectedBox.id) })
                      setSelected(null)
                    }}
                  />
                ) : null}
              </View>
              {selectedBox ? (
                <>
                  <Swatches palette={TEXT_COLORS} value={selectedBox.color} onChange={(c) => patchText(selectedBox.id, { color: c })} />
                  <DarkSlider label="Size" value={selectedBox.size} min={0.015} max={0.12} onDone={(v) => patchText(selectedBox.id, { size: v })} />
                  <View style={styles.row}>
                    <Text style={[styles.hint, styles.flex]}>White background behind text</Text>
                    <Switch value={selectedBox.bg} onValueChange={(v) => patchText(selectedBox.id, { bg: v })} trackColor={{ true: SELECT }} accessibilityLabel="White background" />
                  </View>
                </>
              ) : (
                <Text style={styles.hint}>{texts.length > 0 ? 'Tap a text box to select it, drag it to move it, or drag its corner to resize it.' : HINTS.text}</Text>
              )}
            </>
          ) : null}
        </MarkupTray>
      )}

      <Sheet visible={editing !== null} title={editing?.id ? 'Edit text' : 'Add text'} onClose={() => setEditing(null)}>
        <TextInput
          value={editing?.value ?? ''}
          onChangeText={(v) => setEditing((cur) => (cur ? { ...cur, value: v } : cur))}
          multiline
          autoFocus
          placeholder="Type here"
          placeholderTextColor={colors.inkFaint}
          keyboardAppearance={dark ? 'dark' : 'light'}
          style={styles.input}
          accessibilityLabel="Text"
        />
        <View style={styles.row}>
          <Button label="Cancel" variant="secondary" onPress={() => setEditing(null)} style={styles.flex} />
          <Button label="Done" onPress={saveText} style={styles.flex} />
        </View>
      </Sheet>
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  screen: { backgroundColor: TRAY.screen },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  top: { height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.sm },
  topGroup: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  iconOn: { backgroundColor: 'rgba(94,155,245,0.35)' },
  stage: { flex: 1, marginHorizontal: space.sm, borderRadius: radius.md, backgroundColor: TRAY.stage, overflow: 'hidden', marginBottom: space.sm },
  overlay: { ...StyleSheet.absoluteFill },
  overlayOrigin: { transformOrigin: '0 0' },
  zoomPill: { position: 'absolute', top: space.md, left: space.md, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: space.xs + 2, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.62)' },
  zoomPillText: { fontFamily: fonts.sansMedium, fontSize: 13, color: '#FFFFFF' },
  busy: { position: 'absolute', top: space.md, right: space.md, padding: space.sm, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.62)' },
  ring: { position: 'absolute', width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'rgba(255,255,255,0.95)', backgroundColor: 'rgba(0,0,0,0.12)' },
  selBar: { position: 'absolute', top: space.md, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radius.pill, backgroundColor: 'rgba(28,28,30,0.94)' },
  selText: { fontFamily: fonts.sansMedium, fontSize: 13, color: TRAY.sub },
  selBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, justifyContent: 'center' },
  selDelete: { fontFamily: fonts.sansSemi, fontSize: 14, color: '#FF6B63' },
  hint: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 19, color: TRAY.sub },
  darkBtn: { flex: 1, minHeight: 46, borderRadius: radius.md, backgroundColor: TRAY.tool, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  darkBtnText: { fontFamily: fonts.sansMedium, fontSize: 15, color: TRAY.text },
  swatches: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  swatchOn: { borderWidth: 3, borderColor: SELECT },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sliderName: { width: 82, fontFamily: fonts.sansMedium, fontSize: 13, color: TRAY.sub },
  slider: { flex: 1, height: 36 },
  frame: { position: 'absolute', borderWidth: 1.5, borderColor: 'rgba(94,155,245,0.7)', borderStyle: 'dashed', borderRadius: 4 },
  grip: { position: 'absolute', right: -12, bottom: -12, width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFFFFF', borderWidth: 3, borderColor: SELECT },
  frameOn: { borderWidth: 2, borderStyle: 'solid', borderColor: SELECT, backgroundColor: 'rgba(94,155,245,0.12)' },
  input: {
    minHeight: 110,
    maxHeight: 220,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: space.md,
    marginBottom: space.md,
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.ink,
  },
})
