import { Feather } from '@expo/vector-icons'
import { Canvas, Circle, Group, Path, Points } from '@shopify/react-native-skia'
import { type Ref, type RefObject, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Alert, Image, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View, type ViewInstance } from 'react-native'
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler'
import Reanimated, { useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated'
import { ColorPopup } from '@/components/ColorPopup'
import { PressScale } from '@/components/PressScale'
import { LiveInk, StrokeEl } from '@/components/StrokeEl'
import { kvGet, kvSet } from '@/db'
import { useWorkspaces } from '@/store/workspace'
import { type Theme, fonts, hit, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'
import { centerCamera, clampCardSize, contentBounds, fitCamera, hasLink, inkFields, inkNear, inkPoints, isHexColor, linkCurve, linkLine, readableOn, textCardHeight } from '@/workspace/logic'
import { CARD_COLORS, HEADING_COLORS, LINK_COLOR, type Entry } from '@/workspace/types'

const MIN_ZOOM = 0.3
const MAX_ZOOM = 2.5
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
const DEFAULT_PEN = 3
const DEFAULT_MARKER = 14
const HIGHLIGHT_OPACITY = 0.4
const GRID = 32
const HISTORY_LIMIT = 60
const ACCENT = '#2F80ED'
const LINK_KEY = 'ws_link_color'

const SHEET_LIGHT = { bg: '#DCE7F6', dot: '#B4C5DE', hint: '#4B5B73' }
const SHEET_DARK = { bg: '#0F1626', dot: '#25314B', hint: '#8C9AB2' }

export type BoardHandle = {
  addNote: () => void
  addHeading: () => void
  zoom: (factor: number) => void
  fit: () => void
  badgePoint: (entryId: string) => { x: number; y: number } | null
  focus: (entryId: string) => void
  undo: () => void
  redo: () => void
}

type Props = {
  workspaceId: string
  inkTool?: 'pen' | 'highlight' | 'eraser' | null
  inkColor?: string
  inkWidth?: number
  initialScale?: number
  bottomInset?: number
  onSource: (entry: Entry) => void
  onHistory?: (state: { canUndo: boolean; canRedo: boolean }) => void
  ref?: Ref<BoardHandle>
}

type Patch = Partial<Pick<Entry, 'x' | 'y' | 'w' | 'h' | 'color' | 'body'>>
type Action = { kind: 'add' | 'remove'; entries: Entry[] } | { kind: 'patch'; id: string; before: Patch; after: Patch }

type CardProps = {
  entry: Entry
  selected: boolean
  linking: boolean
  pulsing: boolean
  scale: RefObject<number>
  onTap: (id: string) => void
  onEdit: (id: string) => void
  onSource: (e: Entry) => void
  onMoved: (id: string, from: { x: number; y: number }, to: { x: number; y: number }) => void
  onResized: (id: string, from: { w: number; h: number }, to: { w: number; h: number }) => void
}

const Card = memo(function Card({ entry, selected, linking, pulsing, scale, onTap, onEdit, onSource, onMoved, onResized }: CardProps) {
  const styles = useStyles(makeStyles)
  const [asImage, setAsImage] = useState(false)
  const start = useRef({ x: 0, y: 0 })
  const startSize = useRef({ w: 0, h: 0 })
  const moved = useRef(false)
  const latest = () => useWorkspaces.getState().entries.find((x) => x.id === entry.id)
  const drag = usePanGesture({
    runOnJS: true,
    minDistance: 6,
    onBegin: () => {
      const e = latest()
      start.current = { x: e?.x ?? entry.x, y: e?.y ?? entry.y }
      moved.current = false
    },
    onUpdate: (e) => {
      moved.current = true
      const s = scale.current || 1
      useWorkspaces.getState().drag(entry.id, start.current.x + e.translationX / s, start.current.y + e.translationY / s)
    },
    onFinalize: () => {
      if (!moved.current) return
      useWorkspaces.getState().bringToFront(entry.id)
      useWorkspaces.getState().persist(entry.id)
      const e = latest()
      if (e && (e.x !== start.current.x || e.y !== start.current.y)) onMoved(entry.id, start.current, { x: e.x, y: e.y })
    },
  })
  const doubleTap = useTapGesture({
    runOnJS: true,
    numberOfTaps: 2,
    maxDistance: 12,
    onActivate: () => onEdit(entry.id),
  })
  const cardGesture = useSimultaneousGestures(drag, doubleTap)
  const resize = usePanGesture({
    runOnJS: true,
    minDistance: 2,
    onBegin: () => {
      const e = latest()
      startSize.current = { w: e?.w ?? entry.w, h: e?.h ?? entry.h }
    },
    onUpdate: (e) => {
      const s = scale.current || 1
      const next = clampCardSize(startSize.current.w + e.translationX / s, startSize.current.h + e.translationY / s, entry.kind)
      useWorkspaces.getState().reshape(entry.id, next.w, next.h)
    },
    onFinalize: () => {
      useWorkspaces.getState().persist(entry.id)
      const e = latest()
      if (e && (e.w !== startSize.current.w || e.h !== startSize.current.h)) onResized(entry.id, startSize.current, { w: e.w, h: e.h })
    },
  })
  const heading = entry.kind === 'heading'
  const note = entry.kind === 'note'
  const bg = heading ? (entry.color ?? HEADING_COLORS[0]) : (entry.color ?? '#FFFFFF')
  const ink = readableOn(bg)
  const showImage = entry.kind === 'excerpt' && !!entry.image && (asImage || entry.body.length === 0)
  const hasSource = entry.kind === 'excerpt' && !!entry.docName
  const sourceName = entry.docName ?? ''
  return (
    <View style={[styles.slot, { left: entry.x, top: entry.y, width: entry.w, height: entry.h, zIndex: entry.z }]} pointerEvents="box-none">
      <GestureDetector gesture={cardGesture}>
        <View
          style={[styles.card, heading ? styles.heading : note ? styles.note : styles.excerpt, { backgroundColor: bg }, selected && styles.selected, linking && styles.linking, pulsing && styles.pulsing]}
          accessibilityRole="button"
          accessibilityLabel={`${entry.kind}: ${entry.body || 'picture'}`}
          onTouchEnd={() => {
            if (!moved.current) onTap(entry.id)
          }}
        >
          {note ? <Feather name="edit-2" size={11} color={ink} style={styles.noteIcon} /> : null}
          {showImage ? (
            <Image source={{ uri: `data:image/jpeg;base64,${entry.image}` }} style={styles.pic} resizeMode="contain" />
          ) : (
            <Text style={[heading ? styles.headingText : styles.cardText, { color: ink }]} numberOfLines={heading ? 3 : undefined}>
              {entry.body}
            </Text>
          )}
          {hasSource ? (
            <View style={styles.footer}>
              <Text style={[styles.source, { color: ink }]} numberOfLines={1}>
                {sourceName}
              </Text>
              {entry.page ? (
                <View style={styles.pagePill}>
                  <Text style={styles.pageText}>{`p.${entry.page}`}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </GestureDetector>
      {entry.kind === 'excerpt' && (entry.docId || entry.page) ? (
        <PressScale onPress={() => onSource(entry)} style={styles.badge} hitSlop={14} accessibilityRole="button" accessibilityLabel="Go to the place it came from in the document">
          <Feather name="arrow-left" size={15} color="#FFFFFF" />
        </PressScale>
      ) : null}
      {entry.kind === 'excerpt' && entry.image && entry.body.length > 0 ? (
        <PressScale onPress={() => setAsImage((v) => !v)} style={styles.flip} hitSlop={8} accessibilityRole="button" accessibilityLabel={asImage ? 'Show as text' : 'Show as picture'}>
          <Feather name={asImage ? 'type' : 'image'} size={12} color="#0A1628" />
        </PressScale>
      ) : null}
      {selected ? (
        <GestureDetector gesture={resize}>
          <View style={styles.resize} accessibilityLabel="Resize the card" accessibilityRole="adjustable" hitSlop={10}>
            <Feather name="maximize-2" size={11} color="#FFFFFF" style={styles.resizeIcon} />
          </View>
        </GestureDetector>
      ) : null}
    </View>
  )
})

export function WorkspaceBoard({ workspaceId, inkTool = null, inkColor = '#FF3B30', inkWidth, initialScale = 1, bottomInset = 0, onSource, onHistory, ref }: Props) {
  const draw = inkTool !== null
  const eraser = inkTool === 'eraser'
  const highlight = inkTool === 'highlight'
  const { colors, type, dark } = useTheme()
  const sheet = dark ? SHEET_DARK : SHEET_LIGHT
  const styles = useStyles(makeStyles)
  const all = useWorkspaces((s) => s.entries)
  const entries = useMemo(() => all.filter((e) => e.workspaceId === workspaceId && !e.deleted), [all, workspaceId])
  const cards = useMemo(() => entries.filter((e) => e.kind !== 'link' && e.kind !== 'ink'), [entries])
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  const hostsRef = useRef(byId)
  hostsRef.current = byId
  const inks = useMemo(
    () =>
      entries
        .filter((e) => e.kind === 'ink')
        .flatMap((e) => {
          const host = e.fromId ? byId.get(e.fromId) : undefined
          if (e.fromId && !host) return []
          const px = inkPoints({ x: e.x + (host?.x ?? 0), y: e.y + (host?.y ?? 0), body: e.body })
          return px.length >= 2 ? [{ id: e.id, color: e.color ?? '#FF3B30', hl: e.z === 1, size: e.rw ?? (e.z === 1 ? DEFAULT_MARKER : DEFAULT_PEN), px }] : []
        }),
    [entries, byId],
  )
  const lines = useMemo(
    () =>
      entries
        .filter((e) => e.kind === 'link')
        .flatMap((l) => {
          const line = linkLine(l, byId)
          if (!line) return []
          const curve = linkCurve(line.a, line.b)
          const d = `M${line.a.x} ${line.a.y} C${curve.c1.x} ${curve.c1.y} ${curve.c2.x} ${curve.c2.y} ${line.b.x} ${line.b.y}`
          return [{ id: l.id, from: l.fromId, to: l.toId, color: l.color ?? LINK_COLOR, a: line.a, b: line.b, mid: curve.mid, d }]
        }),
    [entries, byId],
  )

  const [selected, setSelected] = useState<string | null>(null)
  const [linkFrom, setLinkFrom] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [pulse, setPulse] = useState<string | null>(null)
  const [pickFor, setPickFor] = useState<'card' | 'link' | null>(null)
  const [linkColor, setLinkColor] = useState(LINK_COLOR)
  const [hist, setHist] = useState({ canUndo: false, canRedo: false })

  const undoStack = useRef<Action[]>([])
  const redoStack = useRef<Action[]>([])
  const syncHistory = useCallback(() => setHist({ canUndo: undoStack.current.length > 0, canRedo: redoStack.current.length > 0 }), [])
  const record = useCallback(
    (action: Action) => {
      undoStack.current = [...undoStack.current, action].slice(-HISTORY_LIMIT)
      redoStack.current = []
      syncHistory()
    },
    [syncHistory],
  )
  useEffect(() => {
    onHistory?.(hist)
  }, [hist, onHistory])

  const cam = useRef({ x: 0, y: 0, s: initialScale })
  const scaleRef = useRef(initialScale)
  const camX = useSharedValue(0)
  const camY = useSharedValue(0)
  const camS = useSharedValue(initialScale)
  const camStyle = useAnimatedStyle(() => ({ transform: [{ translateX: camX.get() }, { translateY: camY.get() }, { scale: camS.get() }] }))
  const viewW = useSharedValue(0)
  const viewH = useSharedValue(0)
  const world = useDerivedValue(() => [{ translateX: camX.get() }, { translateY: camY.get() }, { scale: camS.get() }])
  // The grid is drawn only for what is on screen, so the board has no edge in any direction.
  const dots = useDerivedValue(() => {
    let step = GRID * camS.get()
    while (step < 18) step *= 2
    const out: { x: number; y: number }[] = []
    for (let x = ((camX.get() % step) + step) % step; x < viewW.get(); x += step)
      for (let y = ((camY.get() % step) + step) % step; y < viewH.get(); y += step) out.push({ x, y })
    return out
  })
  const dotSize = useDerivedValue(() => 2.4 * camS.get())
  const box = useRef<ViewInstance>(null)
  const view = useRef({ left: 0, top: 0, w: 0, h: 0 })
  const glideFrame = useRef(0)

  const rememberCamRef = useRef<() => void>(() => undefined)
  const setCam = useCallback(
    (x: number, y: number, s: number) => {
      cam.current = { x, y, s }
      scaleRef.current = s
      camX.set(x)
      camY.set(y)
      camS.set(s)
      rememberCamRef.current()
    },
    [camX, camY, camS],
  )

  const glide = useCallback(
    (to: { x: number; y: number; s: number }) => {
      cancelAnimationFrame(glideFrame.current)
      const from = { ...cam.current }
      const began = Date.now()
      const span = 280
      const step = () => {
        const t = Math.min(1, (Date.now() - began) / span)
        const k = 1 - Math.pow(1 - t, 3)
        setCam(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k, from.s + (to.s - from.s) * k)
        if (t < 1) glideFrame.current = requestAnimationFrame(step)
      }
      glideFrame.current = requestAnimationFrame(step)
    },
    [setCam],
  )
  useEffect(() => () => cancelAnimationFrame(glideFrame.current), [])

  const zoomTo = useCallback(
    (target: number) => {
      const { x, y, s } = cam.current
      const next = clampZoom(target)
      const { w, h } = view.current
      glide({ x: w / 2 - ((w / 2 - x) / s) * next, y: h / 2 - ((h / 2 - y) / s) * next, s: next })
    },
    [glide],
  )

  // Dragging moves the board by how far the fingers travelled; pinching scales it about the point between them.
  // The two are separate so that a pinch works even when that middle point stays still.
  const last = useRef({ x: 0, y: 0, fingers: 0 })
  const lastScale = useRef(1)
  const drag = (ax: number, ay: number, pointers: number) => {
    if (pointers === 0) return
    cancelAnimationFrame(glideFrame.current)
    const prev = last.current
    last.current = { x: ax, y: ay, fingers: pointers }
    if (pointers !== prev.fingers) return
    const { x, y, s } = cam.current
    setCam(x + ax - prev.x, y + ay - prev.y, s)
  }
  const dragEnd = () => {
    last.current.fingers = 0
  }
  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 4,
    averageTouches: true,
    onUpdate: (e) => drag(e.absoluteX, e.absoluteY, e.numberOfPointers),
    onFinalize: dragEnd,
  })
  const pinch = usePinchGesture({
    runOnJS: true,
    onActivate: () => {
      lastScale.current = 1
    },
    onUpdate: (e) => {
      const factor = e.scale / lastScale.current
      lastScale.current = e.scale
      if (!Number.isFinite(factor) || factor <= 0) return
      cancelAnimationFrame(glideFrame.current)
      const { x, y, s } = cam.current
      const next = clampZoom(s * factor)
      setCam(e.focalX - ((e.focalX - x) / s) * next, e.focalY - ((e.focalY - y) / s) * next, next)
    },
  })
  const touch = useSimultaneousGestures(pan, pinch)
  const pan2 = usePanGesture({
    runOnJS: true,
    minPointers: 2,
    averageTouches: true,
    onUpdate: (e) => drag(e.absoluteX, e.absoluteY, e.numberOfPointers),
    onFinalize: dragEnd,
  })

  const liveInk = useSharedValue<number[]>([])
  const strokePoints = useRef<number[]>([])
  const erased = useRef<Entry[]>([])
  const penSize = inkWidth ?? (highlight ? DEFAULT_MARKER : DEFAULT_PEN)
  const toCanvas = (ax: number, ay: number) => {
    const { x, y, s } = cam.current
    return { x: (ax - view.current.left - x) / s, y: (ay - view.current.top - y) / s }
  }
  const wipe = (p: { x: number; y: number }) => {
    const st = useWorkspaces.getState()
    const reach = 14 / cam.current.s
    for (const e of st.entries) {
      if (e.deleted || e.kind !== 'ink' || e.workspaceId !== workspaceId) continue
      const host = e.fromId ? hostsRef.current.get(e.fromId) : undefined
      if (e.fromId && !host) continue
      if (inkNear(inkPoints({ x: e.x + (host?.x ?? 0), y: e.y + (host?.y ?? 0), body: e.body }), p.x, p.y, reach)) {
        erased.current.push(e)
        st.removeEntry(e.id)
      }
    }
  }
  const drawing = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    maxPointers: 1,
    onBegin: (e) => {
      const p = toCanvas(e.absoluteX, e.absoluteY)
      erased.current = []
      if (eraser) return wipe(p)
      strokePoints.current = [p.x, p.y]
      liveInk.set([p.x, p.y])
    },
    onUpdate: (e) => {
      const p = toCanvas(e.absoluteX, e.absoluteY)
      if (eraser) return wipe(p)
      const pts = strokePoints.current
      if (Math.hypot(p.x - pts[pts.length - 2], p.y - pts[pts.length - 1]) < 1.5 / cam.current.s) return
      pts.push(p.x, p.y)
      liveInk.set(pts.slice())
    },
    onFinalize: (e) => {
      // A second finger cancels the pen: the few points drawn by then are the start of a pinch, not ink.
      const pts = e.canceled && strokePoints.current.length < 24 ? [] : strokePoints.current
      strokePoints.current = []
      liveInk.set([])
      if (eraser) {
        if (erased.current.length > 0) record({ kind: 'remove', entries: erased.current })
        erased.current = []
        return
      }
      if (pts.length < 2) return
      const raw = pts.length === 2 ? [pts[0], pts[1], pts[0] + 0.1, pts[1]] : pts
      const f = inkFields(raw)
      const made = useWorkspaces.getState().add(workspaceId, 'ink', { ...f, color: inkColor, z: highlight ? 1 : 0, rw: penSize })
      record({ kind: 'add', entries: [made] })
    },
  })

  rememberCamRef.current = () => rememberCam()
  const penAndHands = useSimultaneousGestures(drawing, pan2, pinch)

  const camKey = `ws_cam_${workspaceId}`
  const camTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const restored = useRef(false)
  useEffect(() => {
    let alive = true
    void kvGet(camKey)
      .then((raw) => {
        if (!alive || !raw) return
        try {
          const c = JSON.parse(raw) as { x: number; y: number; s: number }
          if ([c.x, c.y, c.s].every((n) => typeof n === 'number' && Number.isFinite(n)) && c.s > 0) setCam(c.x, c.y, clampZoom(c.s))
        } catch {
          return
        }
      })
      .finally(() => {
        restored.current = true
      })
    return () => {
      alive = false
      if (camTimer.current) clearTimeout(camTimer.current)
    }
  }, [camKey, setCam])
  const rememberCam = useCallback(() => {
    if (!restored.current) return
    if (camTimer.current) clearTimeout(camTimer.current)
    camTimer.current = setTimeout(() => void kvSet(camKey, JSON.stringify(cam.current)), 600)
  }, [camKey])

  useEffect(() => {
    let alive = true
    void kvGet(LINK_KEY).then((raw) => {
      if (alive && isHexColor(raw)) setLinkColor(raw)
    })
    return () => {
      alive = false
    }
  }, [])

  const onLayout = () =>
    box.current?.measureInWindow((left, top, w, h) => {
      view.current = { left, top, w, h }
      viewW.set(w)
      viewH.set(h)
    })

  const extent = useMemo(() => {
    let w = 600
    let h = 600
    for (const c of cards) {
      w = Math.max(w, c.x + c.w + 400)
      h = Math.max(h, c.y + c.h + 400)
    }
    for (const i of inks)
      for (let k = 0; k < i.px.length; k += 2) {
        w = Math.max(w, i.px[k] + 400)
        h = Math.max(h, i.px[k + 1] + 400)
      }
    return { w: Math.ceil(w / 200) * 200, h: Math.ceil(h / 200) * 200 }
  }, [cards, inks])

  const onMoved = useCallback((id: string, from: { x: number; y: number }, to: { x: number; y: number }) => record({ kind: 'patch', id, before: from, after: to }), [record])
  const onResized = useCallback((id: string, from: { w: number; h: number }, to: { w: number; h: number }) => record({ kind: 'patch', id, before: from, after: to }), [record])

  const onTap = useCallback(
    (cardId: string) => {
      if (linkFrom) {
        const st = useWorkspaces.getState()
        if (linkFrom !== cardId) {
          const existing = st.entries.find(
            (e) => !e.deleted && e.kind === 'link' && e.workspaceId === workspaceId && ((e.fromId === linkFrom && e.toId === cardId) || (e.fromId === cardId && e.toId === linkFrom)),
          )
          if (existing) {
            st.removeEntry(existing.id)
            record({ kind: 'remove', entries: [existing] })
          } else if (!hasLink(st.entries, workspaceId, linkFrom, cardId)) {
            const made = st.link(workspaceId, linkFrom, cardId, linkColor)
            if (made) record({ kind: 'add', entries: [made] })
          }
          tap()
        }
        setLinkFrom(null)
        setSelected(cardId)
        return
      }
      setSelected((cur) => (cur === cardId ? null : cardId))
    },
    [linkFrom, workspaceId, linkColor, record],
  )

  const startEdit = useCallback((id: string) => {
    const c = useWorkspaces.getState().entries.find((e) => e.id === id && !e.deleted)
    if (!c || c.kind === 'link' || c.kind === 'ink') return
    if (c.kind === 'excerpt' && c.body.length === 0) return
    tap()
    setSelected(id)
    setDraft(c.body)
    setEditing(id)
  }, [])

  const addCard = useCallback(
    (kind: 'note' | 'heading') => {
      tap()
      const { x, y, s } = cam.current
      const { w, h } = view.current
      const cx = (w / 2 - x) / s
      const cy = (h / 2 - y) / s
      const width = Math.round(Math.min(170, Math.max(110, (w / s) * 0.8)))
      const e = useWorkspaces.getState().add(workspaceId, kind, {
        w: width,
        h: textCardHeight('', kind, false),
        x: cx - width / 2,
        y: cy - 30,
        color: kind === 'heading' ? HEADING_COLORS[useWorkspaces.getState().entries.filter((c) => c.kind === 'heading' && !c.deleted).length % HEADING_COLORS.length] : null,
      })
      setSelected(e.id)
      setDraft('')
      setEditing(e.id)
    },
    [workspaceId],
  )

  const fit = useCallback(() => {
    const bounds = contentBounds(useWorkspaces.getState().entries, workspaceId)
    const { w, h } = view.current
    if (!bounds || w <= 0 || h <= 0) return glide({ x: 0, y: 0, s: 1 })
    glide(fitCamera(bounds, { w, h }, MIN_ZOOM, 1.4))
  }, [glide, workspaceId])

  const focus = useCallback(
    (entryId: string) => {
      const target = useWorkspaces.getState().entries.find((e) => e.id === entryId && !e.deleted)
      const { w, h } = view.current
      if (!target || w <= 0 || h <= 0) return
      glide(centerCamera({ x: target.x, y: target.y, w: target.w, h: target.h }, { w, h }, Math.min(1.2, Math.max(cam.current.s, 0.8))))
      setSelected(entryId)
      setPulse(entryId)
    },
    [glide],
  )
  useEffect(() => {
    if (!pulse) return
    const t = setTimeout(() => setPulse(null), 1800)
    return () => clearTimeout(t)
  }, [pulse])

  const perform = useCallback(
    (action: Action, direction: 'undo' | 'redo') => {
      const st = useWorkspaces.getState()
      const removing = (action.kind === 'add' && direction === 'undo') || (action.kind === 'remove' && direction === 'redo')
      if (action.kind === 'patch') st.update(action.id, direction === 'undo' ? action.before : action.after)
      else if (removing) action.entries.forEach((e) => st.removeEntry(e.id))
      else action.entries.forEach((e) => st.restore(e))
      setSelected(null)
    },
    [],
  )
  const undo = useCallback(() => {
    const action = undoStack.current[undoStack.current.length - 1]
    if (!action) return
    undoStack.current = undoStack.current.slice(0, -1)
    redoStack.current = [...redoStack.current, action]
    perform(action, 'undo')
    syncHistory()
  }, [perform, syncHistory])
  const redo = useCallback(() => {
    const action = redoStack.current[redoStack.current.length - 1]
    if (!action) return
    redoStack.current = redoStack.current.slice(0, -1)
    undoStack.current = [...undoStack.current, action]
    perform(action, 'redo')
    syncHistory()
  }, [perform, syncHistory])

  useImperativeHandle(
    ref,
    () => ({ addNote: () => addCard('note'), addHeading: () => addCard('heading'), zoom: (f) => zoomTo(cam.current.s * f), fit,
      focus,
      undo,
      redo,
      badgePoint: (id: string) => {
        const c = useWorkspaces.getState().entries.find((e) => e.id === id && !e.deleted)
        const { left, top, w } = view.current
        if (!c || w <= 0) return null
        const { x, y, s } = cam.current
        return { x: left + x + s * (c.x - 11), y: top + y + s * (c.y + 23) }
      },
    }),
    [addCard, zoomTo, fit, focus, undo, redo],
  )

  const current = selected ? byId.get(selected) : undefined
  const editTarget = editing ? byId.get(editing) : undefined

  const saveText = () => {
    if (!editTarget) return
    const text = draft.slice(0, 20000)
    if (editTarget.kind !== 'excerpt' && text.trim().length === 0 && editTarget.body.length === 0) {
      useWorkspaces.getState().removeEntry(editTarget.id)
      setSelected(null)
    } else if (text !== editTarget.body) {
      const h = textCardHeight(text, editTarget.kind as 'excerpt' | 'note' | 'heading', editTarget.kind === 'excerpt' && !!editTarget.docName)
      const nextH = Math.max(editTarget.h, h)
      record({ kind: 'patch', id: editTarget.id, before: { body: editTarget.body, h: editTarget.h }, after: { body: text, h: nextH } })
      useWorkspaces.getState().update(editTarget.id, { body: text, h: nextH })
    }
    setEditing(null)
  }

  const askDelete = () => {
    if (!current) return
    Alert.alert('Delete this card?', 'Its links are deleted too. The document is not changed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          const st = useWorkspaces.getState()
          const gone = st.entries.filter((e) => !e.deleted && (e.id === current.id || ((e.kind === 'link' || e.kind === 'ink') && (e.fromId === current.id || e.toId === current.id))))
          st.removeEntry(current.id)
          record({ kind: 'remove', entries: gone })
          setSelected(null)
        },
      },
    ])
  }

  const duplicate = () => {
    if (!current) return
    tap()
    const copy = useWorkspaces.getState().duplicate(current.id)
    if (!copy) return
    record({ kind: 'add', entries: [copy] })
    setSelected(copy.id)
  }

  const recolor = (hex: string) => {
    if (!current) return
    if (current.color === hex) return
    record({ kind: 'patch', id: current.id, before: { color: current.color }, after: { color: hex } })
    useWorkspaces.getState().update(current.id, { color: hex })
  }

  const unlink = (id: string) => {
    const st = useWorkspaces.getState()
    const link = st.entries.find((e) => e.id === id && !e.deleted)
    if (!link) return
    tap()
    st.removeEntry(id)
    record({ kind: 'remove', entries: [link] })
  }

  const pickColor = (hex: string) => {
    if (pickFor === 'link') {
      setLinkColor(hex)
      void kvSet(LINK_KEY, hex)
    } else recolor(hex)
  }

  useEffect(() => {
    if (draw) {
      setSelected(null)
      setLinkFrom(null)
    }
  }, [draw])

  const palette = current?.kind === 'heading' ? HEADING_COLORS : CARD_COLORS
  const pickerValue = pickFor === 'link' ? linkColor : (current?.color ?? (current?.kind === 'heading' ? HEADING_COLORS[0] : '#FFFFFF'))
  const empty = cards.length === 0 && inks.length === 0

  return (
    <View style={[styles.board, { backgroundColor: sheet.bg }]}>
      <GestureDetector gesture={touch}>
        <View
          ref={box}
          style={StyleSheet.absoluteFill}
          onLayout={onLayout}
          onTouchStart={() => {
            setSelected(null)
            setLinkFrom(null)
          }}
        />
      </GestureDetector>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Canvas style={StyleSheet.absoluteFill}>
          <Points points={dots} mode="points" color={sheet.dot} style="stroke" strokeWidth={dotSize} strokeCap="round" />
          <Group transform={world}>
          {inks.map((i) => (
            <StrokeEl key={i.id} px={i.px} size={i.size} color={i.color} opacity={i.hl ? HIGHLIGHT_OPACITY : 1} blend={i.hl ? 'multiply' : undefined} />
          ))}
          {lines.map((l) => (
            <Path key={l.id} path={l.d} color={l.color} style="stroke" strokeWidth={1.4} strokeCap="round" />
          ))}
          {lines.map((l) => (
            <Circle key={`a${l.id}`} cx={l.a.x} cy={l.a.y} r={4} color="#FFFFFF" />
          ))}
          {lines.map((l) => (
            <Circle key={`b${l.id}`} cx={l.b.x} cy={l.b.y} r={4} color="#FFFFFF" />
          ))}
          {lines.map((l) => (
            <Circle key={`ra${l.id}`} cx={l.a.x} cy={l.a.y} r={3.5} color={l.color} style="stroke" strokeWidth={1.4} />
          ))}
          {lines.map((l) => (
            <Circle key={`rb${l.id}`} cx={l.b.x} cy={l.b.y} r={3.5} color={l.color} style="stroke" strokeWidth={1.4} />
          ))}
          {draw && !eraser ? <LiveInk points={liveInk} size={penSize} color={inkColor} opacity={highlight ? HIGHLIGHT_OPACITY : 1} blend={highlight ? 'multiply' : undefined} /> : null}
          </Group>
        </Canvas>
      </View>
      {empty ? (
        <View style={styles.hint} pointerEvents="none">
          <View style={styles.hintIcon}>
            <Feather name="layout" size={22} color={sheet.hint} />
          </View>
          <Text style={[styles.hintTitle, { color: sheet.hint }]}>Your workspace is empty</Text>
          <Text style={[styles.hintText, { color: sheet.hint }]}>{'Turn on Select and drag over the document,\nor add an InkBox to start.'}</Text>
        </View>
      ) : null}
      <Reanimated.View style={[styles.sheet, { width: extent.w, height: extent.h }, camStyle]} pointerEvents="box-none">
        {cards.map((c) => (
          <Card key={c.id} entry={c} selected={selected === c.id} linking={linkFrom === c.id} pulsing={pulse === c.id} scale={scaleRef} onTap={onTap} onEdit={startEdit} onSource={onSource} onMoved={onMoved} onResized={onResized} />
        ))}
        {selected && !draw
          ? lines
              .filter((l) => l.from === selected || l.to === selected)
              .map((l) => (
                <PressScale key={`x${l.id}`} onPress={() => unlink(l.id)} style={[styles.unlink, { left: l.mid.x - 13, top: l.mid.y - 13, backgroundColor: l.color }]} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove this link">
                  <Feather name="x" size={13} color="#FFFFFF" />
                </PressScale>
              ))
          : null}
      </Reanimated.View>
      {draw ? (
        <GestureDetector gesture={penAndHands}>
          <View style={styles.drawLayer} accessibilityLabel="Drawing area" />
        </GestureDetector>
      ) : null}

      {current && !draw ? (
        <View style={[styles.selectBar, { bottom: space.sm + bottomInset }]}>
          {linkFrom ? (
            <>
              <Feather name="link" size={15} color={colors.ink} />
              <Text style={styles.linkHint}>Tap the card to link to</Text>
              <PressScale onPress={() => setPickFor('link')} style={[styles.dot, { backgroundColor: linkColor }]} accessibilityRole="button" accessibilityLabel="Link colour" />
            </>
          ) : (
            <>
              {current.kind !== 'excerpt' || current.body.length > 0 ? (
                <PressScale onPress={() => { setDraft(current.body); setEditing(current.id) }} style={styles.tool} accessibilityRole="button" accessibilityLabel="Edit text">
                  <Feather name="edit-3" size={18} color={colors.ink} />
                </PressScale>
              ) : null}
              <PressScale onPress={() => { tap(); setLinkFrom(current.id) }} style={styles.tool} accessibilityRole="button" accessibilityLabel="Link to another card">
                <Feather name="link" size={18} color={colors.ink} />
              </PressScale>
              <PressScale onPress={duplicate} style={styles.tool} accessibilityRole="button" accessibilityLabel="Duplicate card">
                <Feather name="copy" size={18} color={colors.ink} />
              </PressScale>
              <View style={styles.barSep} />
              {palette.map((c) => (
                <PressScale key={c} onPress={() => recolor(c)} style={[styles.dot, { backgroundColor: c }, current.color?.toUpperCase() === c.toUpperCase() && styles.dotOn]} accessibilityRole="button" accessibilityLabel={`Colour ${c}`} />
              ))}
              <PressScale onPress={() => { tap(); setPickFor('card') }} style={styles.paletteBtn} accessibilityRole="button" accessibilityLabel="More colours and the colour wheel">
                <Feather name="droplet" size={15} color={colors.ink} />
              </PressScale>
              <View style={styles.barSep} />
              <PressScale onPress={askDelete} style={styles.tool} accessibilityRole="button" accessibilityLabel="Delete card">
                <Feather name="trash-2" size={18} color={colors.seal} />
              </PressScale>
            </>
          )}
        </View>
      ) : null}

      <Modal visible={pickFor !== null} transparent animationType="fade" onRequestClose={() => setPickFor(null)}>
        <GestureHandlerRootView style={styles.modalFill}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPickFor(null)} accessibilityLabel="Close the colours" />
          <View style={styles.pickWrap} pointerEvents="box-none">
            <ColorPopup value={pickerValue} onPick={pickColor} onClose={() => setPickFor(null)} title={pickFor === 'link' ? 'Link colour' : 'Card colour'} />
          </View>
        </GestureHandlerRootView>
      </Modal>

      <Modal visible={!!editTarget} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalWrap}>
          <View style={styles.modal}>
            <Text style={type.heading}>{editTarget?.kind === 'heading' ? 'Heading' : editTarget?.kind === 'excerpt' ? 'Excerpt text' : 'InkBox'}</Text>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              multiline={editTarget?.kind !== 'heading'}
              autoFocus
              placeholder={editTarget?.kind === 'heading' ? 'Heading' : 'Write here'}
              placeholderTextColor={colors.inkFaint}
              style={styles.modalInput}
              maxLength={20000}
            />
            <View style={styles.modalRow}>
              <PressScale onPress={() => setEditing(null)} style={styles.modalBtn} accessibilityRole="button">
                <Text style={type.label}>Cancel</Text>
              </PressScale>
              <PressScale onPress={saveText} style={[styles.modalBtn, styles.modalPrimary]} accessibilityRole="button">
                <Text style={[type.label, { color: colors.white }]}>Save</Text>
              </PressScale>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  )
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    board: { flex: 1, overflow: 'hidden' },
    sheet: { position: 'absolute', left: 0, top: 0, transformOrigin: 'top left' },
    drawLayer: { ...StyleSheet.absoluteFill, zIndex: 50 },
    hint: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: space.lg, gap: 6 },
    hintIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.35)' },
    hintTitle: { fontFamily: fonts.sansSemi, fontSize: 14, textAlign: 'center' },
    hintText: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 18, textAlign: 'center' },
    slot: { position: 'absolute' },
    card: {
      flex: 1,
      overflow: 'visible',
      shadowColor: '#0A1628',
      shadowOpacity: 0.22,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 3 },
      elevation: 3,
    },
    excerpt: { borderRadius: 12, paddingLeft: 24, paddingRight: 10, paddingTop: 10, paddingBottom: 26, borderWidth: 1, borderColor: 'rgba(10,22,40,0.08)' },
    note: { borderRadius: 12, paddingHorizontal: 12, paddingTop: 22, paddingBottom: 10, borderWidth: 1, borderColor: 'rgba(10,22,40,0.14)' },
    heading: { borderRadius: 22, paddingHorizontal: 16, justifyContent: 'center' },
    selected: { borderWidth: 2, borderColor: ACCENT },
    linking: { borderWidth: 3, borderColor: LINK_COLOR },
    pulsing: { borderWidth: 3, borderColor: '#FFB020' },
    noteIcon: { position: 'absolute', left: 10, top: 7, opacity: 0.45 },
    cardText: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17 },
    headingText: { fontFamily: fonts.sansSemi, fontSize: 13.5, lineHeight: 18, textAlign: 'center' },
    footer: { position: 'absolute', left: 24, right: 8, bottom: 5, flexDirection: 'row', alignItems: 'center', gap: 6 },
    source: { flex: 1, fontFamily: fonts.sans, fontSize: 9.5, fontStyle: 'italic', opacity: 0.65 },
    pagePill: { paddingHorizontal: 6, height: 15, borderRadius: 8, backgroundColor: 'rgba(10,22,40,0.1)', alignItems: 'center', justifyContent: 'center' },
    pageText: { fontFamily: fonts.sansSemi, fontSize: 9, color: '#0A1628' },
    badge: { position: 'absolute', left: -11, top: 9, width: 28, height: 28, borderRadius: 14, backgroundColor: ACCENT, borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', shadowColor: '#0A1628', shadowOpacity: 0.3, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 4 },
    pic: { flex: 1, borderRadius: 6 },
    flip: { position: 'absolute', right: 5, top: 5, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(255,255,255,0.9)', borderWidth: 1, borderColor: 'rgba(10,22,40,0.12)', alignItems: 'center', justifyContent: 'center' },
    resize: { position: 'absolute', right: -9, bottom: -9, width: 22, height: 22, borderRadius: 11, backgroundColor: ACCENT, borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', elevation: 5 },
    resizeIcon: { transform: [{ rotate: '90deg' }] },
    unlink: { position: 'absolute', width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', zIndex: 99999, elevation: 6 },
    selectBar: { position: 'absolute', left: space.sm, right: space.sm, bottom: space.sm, zIndex: 60, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: space.xs, paddingVertical: space.xs, paddingHorizontal: space.sm, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, shadowColor: '#0A1628', shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
    linkHint: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.ink, paddingVertical: space.sm },
    tool: { minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
    barSep: { width: 1, height: 20, backgroundColor: colors.line },
    dot: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: colors.line },
    dotOn: { borderWidth: 3, borderColor: ACCENT },
    paletteBtn: { width: 28, height: 28, borderRadius: 14, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.paper },
    modalFill: { flex: 1 },
    pickWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.md },
    modalWrap: { flex: 1, justifyContent: 'center', padding: space.lg, backgroundColor: colors.scrim },
    modal: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.md },
    modalInput: { minHeight: 90, maxHeight: 200, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: space.md, color: colors.ink, fontFamily: fonts.sans, fontSize: 16, textAlignVertical: 'top' },
    modalRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.sm },
    modalBtn: { minHeight: hit, paddingHorizontal: space.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
    modalPrimary: { backgroundColor: colors.bar },
  })
