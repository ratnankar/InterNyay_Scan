import { Feather } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { Canvas, Circle, Path, Skia } from '@shopify/react-native-skia'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, type LayoutChangeEvent, PanResponder, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { Magnifier } from '@/components/Magnifier'
import { SwapImage } from '@/components/SwapImage'
import { Sheet } from '@/components/Sheet'
import { Button, Header, Screen } from '@/components/ui'
import {
  HIGHLIGHT_COLORS,
  PEN_COLORS,
  TEXT_COLORS,
  clamp01,
  curveOps,
  orientedSize,
  shortEdge,
  simplifyPoints,
  textBounds,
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

const LOUPE = 132
const LOUPE_ZOOM = 2.5
const MAX_ZOOM = 6
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(1, z))
type View2D = { z: number; x: number; y: number }
const MODES: Mode[] = ['markup', 'magic', 'cleanup', 'text']
const TITLES: Record<Mode, string> = { markup: 'Markup', magic: 'Magic eraser', cleanup: 'Cleanup', text: 'Add text' }
const HINTS: Record<Mode, string> = {
  markup: 'Draw on the page with a pen or highlighter. Pinch with two fingers to zoom in.',
  magic: 'Paint over a stain, mark or signature. Only the ink under the brush is replaced, with the paper around it. Pinch with two fingers to zoom in and move the page for exact work.',
  cleanup: 'Paint over anything you want wiped to clean white. Pinch with two fingers to zoom in and move the page.',
  text: 'Tap Add text, type your words, then drag the box wherever you want it on the page.',
}

function Swatches({ palette, value, onChange }: { palette: string[]; value: string; onChange: (c: string) => void }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.swatches}>
      {palette.map((c) => (
        <Pressable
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

function SliderRow({
  label,
  value,
  min,
  max,
  onDone,
}: {
  label: string
  value: number
  min: number
  max: number
  onDone: (v: number) => void
}) {
  const { colors } = useTheme()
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
        minimumTrackTintColor={colors.bar}
        maximumTrackTintColor={colors.line}
        thumbTintColor={colors.bar}
        onSlidingComplete={onDone}
        accessibilityLabel={label}
      />
    </View>
  )
}

function TextFrame({ rect, selected, onSelect, onMove, onScale }: { rect: Rect; selected: boolean; onSelect: () => void; onMove: (dx: number, dy: number) => void; onScale: (factor: number) => void }) {
  const styles = useStyles(makeStyles)
  const [drag, setDrag] = useState({ x: 0, y: 0 })
  const moved = useRef(false)
  const [grow, setGrow] = useState(0)
  const latest = useRef({ onSelect, onMove, onScale, w: rect.w })
  latest.current = { onSelect, onMove, onScale, w: Math.max(rect.w, 32) }
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          moved.current = false
          latest.current.onSelect()
        },
        onPanResponderMove: (_, g) => {
          if (Math.abs(g.dx) + Math.abs(g.dy) > 4) moved.current = true
          setDrag({ x: g.dx, y: g.dy })
        },
        onPanResponderRelease: (_, g) => {
          setDrag({ x: 0, y: 0 })
          if (moved.current) latest.current.onMove(g.dx, g.dy)
        },
        onPanResponderTerminate: () => setDrag({ x: 0, y: 0 }),
      }),
    [],
  )
  const handle = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderMove: (_, g) => setGrow(g.dx),
        onPanResponderRelease: (_, g) => {
          setGrow(0)
          latest.current.onScale(Math.max(0.3, (latest.current.w + g.dx) / latest.current.w))
        },
        onPanResponderTerminate: () => setGrow(0),
      }),
    [],
  )
  const baseW = Math.max(rect.w, 32)
  const baseH = Math.max(rect.h, 32)
  const factor = Math.max(0.3, (baseW + grow) / baseW)
  const w = baseW * factor
  const h = baseH * factor
  return (
    <View
      {...responder.panHandlers}
      accessibilityRole="button"
      accessibilityLabel="Text box"
      accessibilityState={{ selected }}
      style={[styles.frame, selected && styles.frameOn, { left: rect.x + drag.x - (baseW - rect.w) / 2, top: rect.y + drag.y - (baseH - rect.h) / 2, width: w, height: h }]}
    >
      {selected ? <View {...handle.panHandlers} accessibilityRole="adjustable" accessibilityLabel="Drag to resize text" style={styles.grip} hitSlop={12} /> : null}
    </View>
  )
}

function livePath(points: number[]) {
  const b = Skia.PathBuilder.Make()
  for (const { op, v } of curveOps(points)) {
    if (op === 'M') b.moveTo(v[0], v[1])
    else if (op === 'L') b.lineTo(v[0], v[1])
    else b.quadTo(v[0], v[1], v[2], v[3])
  }
  return b.build()
}

function liveStyle(kind: StrokeKind, color: string): { color: string; opacity: number; blend?: 'multiply' } {
  if (kind === 'highlight') return { color, opacity: 0.45, blend: 'multiply' }
  if (kind === 'magic') return { color: '#16386F', opacity: 0.35 }
  if (kind === 'clean') return { color: '#8A96A3', opacity: 0.45 }
  return { color, opacity: 1 }
}

export default function Annotate() {
  const { colors, type, dark } = useTheme()
  const styles = useStyles(makeStyles)
  const { id, mode: modeParam } = useLocalSearchParams<{ id: string; mode?: string }>()
  const mode: Mode = MODES.includes(modeParam as Mode) ? (modeParam as Mode) : 'markup'
  const page = useDraft((s) => s.pages.find((p) => p.id === id))

  const [strokes, setStrokes] = useState<Stroke[]>(page?.strokes ?? [])
  const [texts, setTexts] = useState<TextBox[]>(page?.texts ?? [])
  const [history, setHistory] = useState<Snapshot[]>([])
  const [future, setFuture] = useState<Snapshot[]>([])
  const [edit, setEdit] = useState(0)
  const [pending, setPending] = useState<{ n: number; stroke: Stroke }[]>([])
  const [live, setLive] = useState<number[]>([])
  const [touch, setTouch] = useState<{ x: number; y: number } | null>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [shownRev, setShownRev] = useState(-1)
  const [view, setView] = useState<View2D>({ z: 1, x: 0, y: 0 })

  const [tool, setTool] = useState<'pen' | 'highlight'>('pen')
  const [penColor, setPenColor] = useState(PEN_COLORS[1])
  const [hlColor, setHlColor] = useState(HIGHLIGHT_COLORS[0])
  const [penWidth, setPenWidth] = useState(0.006)
  const [hlWidth, setHlWidth] = useState(0.035)
  const [eraseWidth, setEraseWidth] = useState(0.045)

  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ value: string } | null>(null)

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
  // Zoomed in, the picture is drawn larger so it stays sharp.
  const preview = usePreview(working, view.z > 1.6 ? 2400 : 1400, 60, `ann${page?.rev ?? 0}`)

  const kind: StrokeKind = mode === 'magic' ? 'magic' : mode === 'cleanup' ? 'clean' : tool === 'highlight' ? 'highlight' : 'pen'
  const brush = {
    kind,
    color: tool === 'highlight' ? hlColor : penColor,
    width: mode === 'markup' ? (tool === 'highlight' ? hlWidth : penWidth) : eraseWidth,
  }

  const state = useRef({ strokes, texts, edit, brush, rect, mode, view, box })
  state.current = { strokes, texts, edit, brush, rect, mode, view, box }

  const commit = (next: Snapshot, added?: Stroke) => {
    const cur = state.current
    setHistory((h) => [...h, { strokes: cur.strokes, texts: cur.texts }])
    setFuture([])
    setStrokes(next.strokes)
    setTexts(next.texts)
    const n = cur.edit + 1
    setEdit(n)
    state.current = { ...cur, strokes: next.strokes, texts: next.texts, edit: n }
    if (added) setPending((p) => [...p, { n, stroke: added }])
  }
  const commitRef = useRef(commit)
  commitRef.current = commit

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

  // One finger paints. Two fingers zoom and move the page; a stroke that was started is dropped.
  const responder = useMemo(() => {
    let origin = { x: 0, y: 0 }
    let stage = { x: 0, y: 0 }
    let points: number[] = []
    let pinch: { d0: number; view0: View2D; cx: number; cy: number } | null = null
    const toNorm = (dx: number, dy: number) => {
      const { rect: r, view: v } = state.current
      if (r.w === 0 || r.h === 0) return null
      const cx = (origin.x + dx - v.x) / v.z
      const cy = (origin.y + dy - v.y) / v.z
      return { x: clamp01((cx - r.x) / r.w), y: clamp01((cy - r.y) / r.h) }
    }
    const spread = (t: readonly { pageX: number; pageY: number }[]) => Math.max(1, Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY))
    return PanResponder.create({
      onStartShouldSetPanResponder: () => state.current.mode !== 'text',
      onMoveShouldSetPanResponder: () => state.current.mode !== 'text',
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const t = e.nativeEvent.touches[0] ?? e.nativeEvent
        // The stage is the touched view, so page position minus position in the view is its corner on screen.
        stage = { x: t.pageX - t.locationX, y: t.pageY - t.locationY }
        origin = { x: t.locationX, y: t.locationY }
        pinch = null
        if (e.nativeEvent.touches.length >= 2) {
          points = []
          return
        }
        const p = toNorm(0, 0)
        points = p ? [p.x, p.y] : []
        const r = state.current.rect
        setLive(p ? [r.x + p.x * r.w, r.y + p.y * r.h] : [])
        setTouch(origin)
      },
      onPanResponderMove: (e, g) => {
        const t = e.nativeEvent.touches
        if (t.length >= 2) {
          const mid = { x: (t[0].pageX + t[1].pageX) / 2 - stage.x, y: (t[0].pageY + t[1].pageY) / 2 - stage.y }
          if (!pinch) {
            points = []
            setLive([])
            setTouch(null)
            const v = state.current.view
            pinch = { d0: spread(t), view0: v, cx: (mid.x - v.x) / v.z, cy: (mid.y - v.y) / v.z }
          }
          const z = clampZoom(pinch.view0.z * (spread(t) / pinch.d0))
          const { w, h } = state.current.box
          setView({
            z,
            x: Math.min(0, Math.max(w * (1 - z), mid.x - pinch.cx * z)),
            y: Math.min(0, Math.max(h * (1 - z), mid.y - pinch.cy * z)),
          })
          return
        }
        if (pinch) return
        setTouch({ x: origin.x + g.dx, y: origin.y + g.dy })
        const p = toNorm(g.dx, g.dy)
        if (!p || points.length === 0) return
        points.push(p.x, p.y)
        const r = state.current.rect
        setLive((cur) => [...cur, r.x + p.x * r.w, r.y + p.y * r.h])
      },
      onPanResponderRelease: () => {
        setLive([])
        setTouch(null)
        const wasPinch = pinch !== null
        pinch = null
        if (wasPinch || points.length < 2) {
          points = []
          return
        }
        const b = state.current.brush
        const stroke: Stroke = { kind: b.kind, color: b.color, width: b.width, points: simplifyPoints(points, 0.0015) }
        points = []
        commitRef.current({ strokes: [...state.current.strokes, stroke], texts: state.current.texts }, stroke)
      },
      onPanResponderTerminate: () => {
        points = []
        pinch = null
        setLive([])
        setTouch(null)
      },
    })
  }, [])

  if (!page || !working) return <Screen>{null}</Screen>

  const dirty = history.length > 0
  const overlay = pending.filter((p) => p.n > shownRev && strokes.includes(p.stroke))
  const short = shortEdge(rect.w, rect.h)
  const zoomed: LensRect = { x: view.x + rect.x * view.z, y: view.y + rect.y * view.z, w: rect.w * view.z, h: rect.h * view.z }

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
      { text: 'Remove all', style: 'destructive', onPress: () => commit({ strokes: [], texts: [] }) },
    ])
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
    if (value.length > 0) {
      const fresh: TextBox = { id: newId(), text: value, cx: 0.5, cy: 0.5, size: 0.035, w: 0.6, color: TEXT_COLORS[0], bg: false, rot: 0 }
      commit({ strokes, texts: [...texts, fresh] })
      setSelected(fresh.id)
    }
    setEditing(null)
  }

  const palette = tool === 'highlight' ? HIGHLIGHT_COLORS : PEN_COLORS

  return (
    <Screen edges={['top', 'bottom']}>
      <Header
        title={TITLES[mode]}
        onBack={cancel}
        sideWidth={176}
        right={
          <View style={styles.headerActions}>
            <Pressable onPress={undo} disabled={!dirty} hitSlop={6} accessibilityRole="button" accessibilityLabel="Undo" style={styles.iconBtn}>
              <Feather name="corner-up-left" size={22} color={dirty ? colors.ink : colors.line} />
            </Pressable>
            <Pressable onPress={redo} disabled={future.length === 0} hitSlop={6} accessibilityRole="button" accessibilityLabel="Redo" style={styles.iconBtn}>
              <Feather name="corner-up-right" size={22} color={future.length > 0 ? colors.ink : colors.line} />
            </Pressable>
            <Button label="Done" onPress={done} style={styles.done} />
          </View>
        }
      />

      <View style={styles.stage} onLayout={onLayout} {...responder.panHandlers}>
        <View pointerEvents="none" style={[styles.overlay, { transformOrigin: '0 0', transform: [{ translateX: view.x }, { translateY: view.y }, { scale: view.z }] }]}>
        <SwapImage uri={preview.uri} tag={preview.rev} onShown={(t) => setShownRev(t ?? -1)} />
        <Canvas style={styles.overlay} pointerEvents="none">
          {[...overlay.map((o) => o.stroke), ...(live.length >= 2 ? [{ kind, color: brush.color, width: brush.width, points: live } as Stroke] : [])].map((s, i) => {
            const style = liveStyle(s.kind, s.color)
            const isLive = s.points === live
            const px = isLive ? s.points : s.points.map((v, j) => (j % 2 === 0 ? rect.x + v * rect.w : rect.y + v * rect.h))
            const size = Math.max(1, s.width * short)
            if (px.length < 4) return <Circle key={i} cx={px[0]} cy={px[1]} r={size / 2} color={style.color} opacity={style.opacity} />
            return (
              <Path
                key={i}
                path={livePath(px)}
                color={style.color}
                style="stroke"
                strokeWidth={size}
                strokeCap="round"
                strokeJoin="round"
                opacity={style.opacity}
                blendMode={style.blend}
              />
            )
          })}
        </Canvas>
        </View>

        {view.z > 1.01 ? (
          <Pressable onPress={() => setView({ z: 1, x: 0, y: 0 })} style={styles.zoomPill} accessibilityRole="button" accessibilityLabel="Show whole page">
            <Feather name="minimize" size={14} color={colors.white} />
            <Text style={styles.zoomPillText}>{`${view.z.toFixed(1)}×  Fit`}</Text>
          </Pressable>
        ) : null}

        {touch && preview.uri && mode !== 'text' && box.w > 0 && view.z < 2 ? (
          <Magnifier
            uri={preview.uri}
            shown={zoomed}
            focus={touch}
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
                onScale={(f) => patchText(t.id, { size: Math.min(0.2, Math.max(0.012, t.size * f)), w: Math.min(2.5, Math.max(0.05, t.w * f)) })}
                onMove={(dx, dy) => patchText(t.id, { cx: clamp01(t.cx + dx / rect.w), cy: clamp01(t.cy + dy / rect.h) })}
              />
            ))
          : null}

        {preview.busy ? (
          <View style={styles.busy} pointerEvents="none">
            <ActivityIndicator color={colors.bar} />
          </View>
        ) : null}
      </View>

      <View style={styles.panel}>
        {mode === 'markup' ? (
          <>
            <View style={styles.toolRow}>
              <Pressable onPress={() => setTool('pen')} style={[styles.toolBtn, tool === 'pen' && styles.toolBtnOn]} accessibilityRole="button" accessibilityLabel="Pen" accessibilityState={{ selected: tool === 'pen' }}>
                <Feather name="edit-2" size={18} color={tool === 'pen' ? colors.white : colors.ink} />
                <Text style={[styles.toolText, tool === 'pen' && styles.toolTextOn]}>Pen</Text>
              </Pressable>
              <Pressable onPress={() => setTool('highlight')} style={[styles.toolBtn, tool === 'highlight' && styles.toolBtnOn]} accessibilityRole="button" accessibilityLabel="Highlighter" accessibilityState={{ selected: tool === 'highlight' }}>
                <Feather name="edit-3" size={18} color={tool === 'highlight' ? colors.white : colors.ink} />
                <Text style={[styles.toolText, tool === 'highlight' && styles.toolTextOn]}>Highlighter</Text>
              </Pressable>
              <Pressable onPress={clearAll} style={styles.toolBtn} accessibilityRole="button" accessibilityLabel="Remove all markup">
                <Feather name="trash-2" size={18} color={colors.seal} />
                <Text style={[styles.toolText, { color: colors.seal }]}>Clear</Text>
              </Pressable>
            </View>
            <Swatches palette={palette} value={tool === 'highlight' ? hlColor : penColor} onChange={tool === 'highlight' ? setHlColor : setPenColor} />
            <SliderRow
              label="Thickness"
              value={tool === 'highlight' ? hlWidth : penWidth}
              min={tool === 'highlight' ? 0.015 : 0.002}
              max={tool === 'highlight' ? 0.07 : 0.02}
              onDone={tool === 'highlight' ? setHlWidth : setPenWidth}
            />
          </>
        ) : null}

        {mode === 'magic' || mode === 'cleanup' ? (
          <>
            <Text style={type.small}>{HINTS[mode]}</Text>
            <SliderRow label="Brush size" value={eraseWidth} min={0.012} max={0.12} onDone={setEraseWidth} />
          </>
        ) : null}

        {mode === 'text' ? (
          <>
            <View style={styles.toolRow}>
              <Button label="Add text" icon="plus" variant="secondary" onPress={() => setEditing({ value: '' })} style={styles.flex} />
              {selectedBox ? (
                <Button
                  label="Delete"
                  icon="trash-2"
                  variant="secondary"
                  onPress={() => {
                    commit({ strokes, texts: texts.filter((t) => t.id !== selectedBox.id) })
                    setSelected(null)
                  }}
                  style={styles.flex}
                />
              ) : null}
            </View>
            {selectedBox ? (
              <>
                <Swatches palette={TEXT_COLORS} value={selectedBox.color} onChange={(c) => patchText(selectedBox.id, { color: c })} />
                <SliderRow label="Size" value={selectedBox.size} min={0.015} max={0.12} onDone={(v) => patchText(selectedBox.id, { size: v })} />
                <View style={styles.toolRow}>
                  <Text style={[type.small, styles.flex]}>White background behind text</Text>
                  <Switch value={selectedBox.bg} onValueChange={(v) => patchText(selectedBox.id, { bg: v })} trackColor={{ true: colors.bar }} accessibilityLabel="White background" />
                </View>
              </>
            ) : (
              <Text style={type.small}>{texts.length > 0 ? 'Tap a text box to select it, drag it to move it, or drag its corner to resize it.' : HINTS.text}</Text>
            )}
          </>
        ) : null}
      </View>

      <Sheet visible={editing !== null} title="Add text" onClose={() => setEditing(null)}>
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
        <View style={styles.toolRow}>
          <Button label="Cancel" variant="secondary" onPress={() => setEditing(null)} style={styles.flex} />
          <Button label="Done" onPress={saveText} style={styles.flex} />
        </View>
      </Sheet>
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.xs },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  done: { minHeight: 40, paddingHorizontal: space.md, marginLeft: space.xs },
  stage: { flex: 1, marginHorizontal: space.lg, borderRadius: radius.md, backgroundColor: colors.stage, overflow: 'hidden' },
  overlay: { ...StyleSheet.absoluteFill },
  zoomPill: { position: 'absolute', top: space.md, left: space.md, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: space.xs + 2, borderRadius: radius.pill, backgroundColor: colors.veilStrong },
  zoomPillText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.white },
  busy: { position: 'absolute', top: space.md, right: space.md, padding: space.sm, borderRadius: radius.pill, backgroundColor: colors.veilStrong },
  panel: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, gap: space.sm },
  toolRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  toolBtn: { flex: 1, minHeight: 44, borderRadius: radius.md, backgroundColor: colors.barTint, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  toolBtnOn: { backgroundColor: colors.bar },
  toolText: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.ink },
  toolTextOn: { color: colors.white },
  swatches: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.line },
  swatchOn: { borderWidth: 3, borderColor: colors.bar },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sliderName: { width: 82, fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  slider: { flex: 1, height: 36 },
  frame: { position: 'absolute', borderWidth: 1.5, borderColor: 'rgba(22,56,111,0.55)', borderStyle: 'dashed', borderRadius: 4 },
  grip: { position: 'absolute', right: -12, bottom: -12, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.white, borderWidth: 3, borderColor: colors.bar },
  frameOn: { borderWidth: 2, borderStyle: 'solid', borderColor: colors.bar, backgroundColor: 'rgba(22,56,111,0.08)' },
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
