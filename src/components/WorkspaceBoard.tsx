import { Feather } from '@expo/vector-icons'
import { Canvas, Circle, Line, vec } from '@shopify/react-native-skia'
import { type Ref, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Alert, Image, KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, TextInput, View, type ViewInstance } from 'react-native'
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler'
import Reanimated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { PressScale } from '@/components/PressScale'
import { LiveInk, StrokeEl } from '@/components/StrokeEl'
import { kvGet, kvSet } from '@/db'
import { useWorkspaces } from '@/store/workspace'
import { type Theme, fonts, hit, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'
import { hasLink, inkFields, inkNear, inkPoints, linkLine, textCardHeight } from '@/workspace/logic'
import { CARD_COLORS, HEADING_COLORS, LINK_COLOR, type Entry } from '@/workspace/types'

// The workspace canvas, as in LiquidText: excerpts with their source, coloured headings, notes ("InkBoxes"),
// red link lines and freehand drawings (FingerDraw) on a pale blue sheet. Used inside the document screen
// (next to the PDF) and by the full-screen workspace.

const MIN_ZOOM = 0.3
const MAX_ZOOM = 2.5
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
const SHEET = '#DCE7F6'
const INK_WIDTH = 3
const HIGHLIGHT_WIDTH = 14
const HIGHLIGHT_OPACITY = 0.4

export type BoardHandle = {
  // A new note ("InkBox") or heading in the middle of what is on screen, opened for typing
  addNote: () => void
  addHeading: () => void
  zoom: (factor: number) => void
}

type Props = {
  workspaceId: string
  // The pen in hand: with one, a finger draws on the canvas (two fingers still move and zoom it)
  inkTool?: 'pen' | 'highlight' | 'eraser' | null
  inkColor?: string
  initialScale?: number
  // The excerpt's source button was tapped
  onSource: (entry: Entry) => void
  ref?: Ref<BoardHandle>
}

type CardProps = { entry: Entry; selected: boolean; linking: boolean; scale: React.RefObject<number>; onTap: (id: string) => void; onSource: (e: Entry) => void }

const Card = memo(function Card({ entry, selected, linking, scale, onTap, onSource }: CardProps) {
  const styles = useStyles(makeStyles)
  const [asImage, setAsImage] = useState(false)
  const start = useRef({ x: 0, y: 0 })
  const moved = useRef(false)
  const drag = usePanGesture({
    runOnJS: true,
    minDistance: 6,
    onBegin: () => {
      const e = useWorkspaces.getState().entries.find((x) => x.id === entry.id)
      start.current = { x: e?.x ?? entry.x, y: e?.y ?? entry.y }
      moved.current = false
    },
    onUpdate: (e) => {
      moved.current = true
      const s = scale.current || 1
      useWorkspaces.getState().drag(entry.id, start.current.x + e.translationX / s, start.current.y + e.translationY / s)
    },
    onFinalize: () => {
      if (moved.current) {
        useWorkspaces.getState().bringToFront(entry.id)
        useWorkspaces.getState().persist(entry.id)
      }
    },
  })
  const heading = entry.kind === 'heading'
  const note = entry.kind === 'note'
  const bg = heading ? (entry.color ?? HEADING_COLORS[0]) : (entry.color ?? '#FFFFFF')
  const showImage = entry.kind === 'excerpt' && !!entry.image && (asImage || entry.body.length === 0)
  const source = entry.kind === 'excerpt' && entry.docName ? `-${entry.docName}${entry.page ? `, p.${entry.page}` : ''}` : null
  return (
    <GestureDetector gesture={drag}>
      <View
        style={[
          styles.card,
          heading ? styles.heading : note ? styles.note : styles.excerpt,
          { left: entry.x, top: entry.y, width: entry.w, height: entry.h, backgroundColor: bg, zIndex: entry.z },
          selected && styles.selected,
          linking && styles.linking,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${entry.kind}: ${entry.body || 'picture'}`}
        onTouchEnd={() => {
          if (!moved.current) onTap(entry.id)
        }}
      >
        {showImage ? (
          <Image source={{ uri: `data:image/jpeg;base64,${entry.image}` }} style={styles.pic} resizeMode="contain" />
        ) : (
          <Text style={heading ? styles.headingText : styles.cardText} numberOfLines={heading ? 3 : undefined}>
            {entry.body}
          </Text>
        )}
        {source ? (
          <Text style={styles.source} numberOfLines={1}>
            {source}
          </Text>
        ) : null}
        {entry.kind === 'excerpt' && entry.docId ? (
          <PressScale onPress={() => onSource(entry)} style={styles.badge} hitSlop={10} accessibilityRole="button" accessibilityLabel="Go to the page it came from">
            <Feather name="chevron-left" size={16} color="#FFFFFF" />
          </PressScale>
        ) : null}
        {entry.kind === 'excerpt' && entry.image && entry.body.length > 0 ? (
          <PressScale onPress={() => setAsImage((v) => !v)} style={styles.flip} accessibilityRole="button" accessibilityLabel={asImage ? 'Show as text' : 'Show as picture'}>
            <Feather name={asImage ? 'type' : 'image'} size={12} color="#0A1628" />
          </PressScale>
        ) : null}
      </View>
    </GestureDetector>
  )
})

export function WorkspaceBoard({ workspaceId, inkTool = null, inkColor = '#FF3B30', initialScale = 1, onSource, ref }: Props) {
  const draw = inkTool !== null
  const eraser = inkTool === 'eraser'
  const highlight = inkTool === 'highlight'
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const all = useWorkspaces((s) => s.entries)
  const entries = useMemo(() => all.filter((e) => e.workspaceId === workspaceId && !e.deleted), [all, workspaceId])
  const cards = useMemo(() => entries.filter((e) => e.kind !== 'link' && e.kind !== 'ink'), [entries])
  const inks = useMemo(() => entries.filter((e) => e.kind === 'ink').map((e) => ({ id: e.id, color: e.color ?? '#FF3B30', hl: e.z === 1, px: inkPoints(e) })).filter((e) => e.px.length >= 2), [entries])
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  const lines = useMemo(
    () =>
      entries.filter((e) => e.kind === 'link').flatMap((l) => {
        const line = linkLine(l, byId)
        return line ? [{ id: l.id, color: l.color ?? LINK_COLOR, ...line }] : []
      }),
    [entries, byId],
  )

  const [selected, setSelected] = useState<string | null>(null)
  const [linkFrom, setLinkFrom] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  // Camera: screen = (x, y) + scale * canvas
  const cam = useRef({ x: 0, y: 0, s: initialScale })
  const scaleRef = useRef(initialScale)
  const camX = useSharedValue(0)
  const camY = useSharedValue(0)
  const camS = useSharedValue(initialScale)
  const camStyle = useAnimatedStyle(() => ({ transform: [{ translateX: camX.get() }, { translateY: camY.get() }, { scale: camS.get() }] }))
  const box = useRef<ViewInstance>(null)
  const view = useRef({ left: 0, top: 0, w: 0, h: 0 })

  const rememberCamRef = useRef<() => void>(() => undefined)
  const setCam = useCallback((x: number, y: number, s: number) => {
    cam.current = { x, y, s }
    scaleRef.current = s
    camX.set(x)
    camY.set(y)
    camS.set(s)
    rememberCamRef.current()
  }, [camX, camY, camS])

  const zoomTo = useCallback((target: number) => {
    const { x, y, s } = cam.current
    const next = clampZoom(target)
    const { w, h } = view.current
    setCam(w / 2 - ((w / 2 - x) / s) * next, h / 2 - ((h / 2 - y) / s) * next, next)
  }, [setCam])

  const move = useMemo(() => {
    let start = { cx: 0, cy: 0, d: 1, x: 0, y: 0, s: 1 }
    let fingers = 0
    return {
      update: (x: number, y: number, pointers: number, zoom: number) => {
        if (pointers === 0) return
        const now = { cx: x - view.current.left, cy: y - view.current.top, d: zoom }
        const count = Math.min(2, pointers)
        if (count !== fingers) {
          fingers = count
          start = { ...now, ...cam.current }
          return
        }
        const s = count === 2 ? clampZoom(start.s * (now.d / start.d)) : start.s
        setCam(now.cx - ((start.cx - start.x) / start.s) * s, now.cy - ((start.cy - start.y) / start.s) * s, s)
      },
      end: () => {
        fingers = 0
      },
    }
  }, [setCam])
  const zoomNow = useRef(1)
  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 4,
    averageTouches: true,
    onUpdate: (e) => move.update(e.absoluteX, e.absoluteY, e.numberOfPointers, zoomNow.current),
    onFinalize: () => move.end(),
  })
  const pinch = usePinchGesture({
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
  const touch = useSimultaneousGestures(pan, pinch)
  // With a pen in hand the canvas is moved with two fingers
  const pan2 = usePanGesture({
    runOnJS: true,
    minPointers: 2,
    averageTouches: true,
    onUpdate: (e) => move.update(e.absoluteX, e.absoluteY, e.numberOfPointers, zoomNow.current),
    onFinalize: () => move.end(),
  })

  // FingerDraw: one finger draws a stroke (or, with the eraser, removes the drawings it touches)
  const liveInk = useSharedValue<number[]>([])
  const strokePoints = useRef<number[]>([])
  const toCanvas = (ax: number, ay: number) => {
    const { x, y, s } = cam.current
    return { x: (ax - view.current.left - x) / s, y: (ay - view.current.top - y) / s }
  }
  const wipe = (p: { x: number; y: number }) => {
    const st = useWorkspaces.getState()
    const reach = 14 / cam.current.s
    for (const e of st.entries) {
      if (!e.deleted && e.kind === 'ink' && e.workspaceId === workspaceId && inkNear(inkPoints(e), p.x, p.y, reach)) st.removeEntry(e.id)
    }
  }
  const drawing = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    maxPointers: 1,
    onBegin: (e) => {
      const p = toCanvas(e.absoluteX, e.absoluteY)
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
    onFinalize: () => {
      const pts = strokePoints.current
      strokePoints.current = []
      liveInk.set([])
      if (eraser || pts.length < 2) return
      const f = inkFields(pts.length === 2 ? [pts[0], pts[1], pts[0] + 0.1, pts[1]] : pts)
      // z tells a highlighter stroke (1) from a pen stroke (0)
      useWorkspaces.getState().add(workspaceId, 'ink', { ...f, color: inkColor, z: highlight ? 1 : 0 })
    },
  })

  rememberCamRef.current = () => rememberCam()
  const penAndHands = useSimultaneousGestures(drawing, pan2, pinch)

  // Remembers where the canvas was left, per workspace
  const camKey = `ws_cam_${workspaceId}`
  const camTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const restored = useRef(false)
  useEffect(() => {
    let alive = true
    void kvGet(camKey).then((raw) => {
      if (!alive || !raw) return
      try {
        const c = JSON.parse(raw) as { x: number; y: number; s: number }
        if ([c.x, c.y, c.s].every((n) => typeof n === 'number' && Number.isFinite(n)) && c.s > 0) setCam(c.x, c.y, clampZoom(c.s))
      } catch {
        // A damaged value is ignored; the canvas starts at the top left.
      }
    }).finally(() => {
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

  const onLayout = () =>
    box.current?.measureInWindow((left, top, w, h) => {
      view.current = { left, top, w, h }
    })

  const extent = useMemo(() => {
    let w = 600
    let h = 600
    for (const c of cards) {
      w = Math.max(w, c.x + c.w + 400)
      h = Math.max(h, c.y + c.h + 400)
    }
    for (const i of inks) for (let k = 0; k < i.px.length; k += 2) {
      w = Math.max(w, i.px[k] + 400)
      h = Math.max(h, i.px[k + 1] + 400)
    }
    return { w, h }
  }, [cards, inks])

  const onTap = useCallback((cardId: string) => {
    if (linkFrom) {
      const st = useWorkspaces.getState()
      if (linkFrom !== cardId) {
        const existing = st.entries.find(
          (e) => !e.deleted && e.kind === 'link' && e.workspaceId === workspaceId && ((e.fromId === linkFrom && e.toId === cardId) || (e.fromId === cardId && e.toId === linkFrom)),
        )
        // Linking two cards that are already linked takes the link away
        if (existing) st.removeEntry(existing.id)
        else if (!hasLink(st.entries, workspaceId, linkFrom, cardId)) st.link(workspaceId, linkFrom, cardId)
        tap()
      }
      setLinkFrom(null)
      setSelected(cardId)
      return
    }
    setSelected((cur) => (cur === cardId ? null : cardId))
  }, [linkFrom, workspaceId])

  const addCard = useCallback((kind: 'note' | 'heading') => {
    tap()
    const { x, y, s } = cam.current
    const { w, h } = view.current
    const cx = (w / 2 - x) / s
    const cy = (h / 2 - y) / s
    // Small to start with, and never wider than the pane
    const width = Math.round(Math.min(170, Math.max(90, (w / s) * 0.8)))
    const e = useWorkspaces.getState().add(workspaceId, kind, {
      w: width,
      h: textCardHeight('', kind, false),
      x: Math.max(0, cx - width / 2),
      y: Math.max(0, cy - 30),
      color: kind === 'heading' ? HEADING_COLORS[useWorkspaces.getState().entries.filter((c) => c.kind === 'heading' && !c.deleted).length % HEADING_COLORS.length] : null,
    })
    setSelected(e.id)
    setDraft('')
    setEditing(e.id)
  }, [workspaceId])

  useImperativeHandle(ref, () => ({ addNote: () => addCard('note'), addHeading: () => addCard('heading'), zoom: (f) => zoomTo(cam.current.s * f) }), [addCard, zoomTo])

  const current = selected ? byId.get(selected) : undefined
  const editTarget = editing ? byId.get(editing) : undefined

  const saveText = () => {
    if (!editTarget) return
    const text = draft.slice(0, 20000)
    if (editTarget.kind !== 'excerpt' && text.trim().length === 0 && editTarget.body.length === 0) {
      useWorkspaces.getState().removeEntry(editTarget.id)
      setSelected(null)
    } else {
      useWorkspaces.getState().update(editTarget.id, { body: text, h: textCardHeight(text, editTarget.kind as 'excerpt' | 'note' | 'heading', editTarget.kind === 'excerpt' && !!editTarget.docName) })
    }
    setEditing(null)
  }

  const askDelete = () => {
    if (!current) return
    Alert.alert('Delete this card?', 'Its links are deleted too. The document is not changed.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { useWorkspaces.getState().removeEntry(current.id); setSelected(null) } },
    ])
  }

  useEffect(() => {
    if (draw) {
      setSelected(null)
      setLinkFrom(null)
    }
  }, [draw])

  const palette = current?.kind === 'heading' ? HEADING_COLORS : CARD_COLORS

  return (
    <View style={styles.board}>
      <GestureDetector gesture={touch}>
        <View ref={box} style={StyleSheet.absoluteFill} onLayout={onLayout} onTouchStart={() => { setSelected(null); setLinkFrom(null) }} />
      </GestureDetector>
      {cards.length === 0 && inks.length === 0 ? (
        <View style={styles.hint} pointerEvents="none">
          <Text style={styles.hintText}>{'Your workspace is empty.\nTurn on Text Select and drag over the document, or tap New InkBox.'}</Text>
        </View>
      ) : null}
      <Reanimated.View style={[styles.sheet, { width: extent.w, height: extent.h }, camStyle]} pointerEvents="box-none">
        <Canvas style={{ width: extent.w, height: extent.h }} pointerEvents="none">
          {inks.map((i) => (
            <StrokeEl key={i.id} px={i.px} size={i.hl ? HIGHLIGHT_WIDTH : INK_WIDTH} color={i.color} opacity={i.hl ? HIGHLIGHT_OPACITY : 1} blend={i.hl ? 'multiply' : undefined} />
          ))}
          {lines.map((l) => (
            <Line key={l.id} p1={vec(l.a.x, l.a.y)} p2={vec(l.b.x, l.b.y)} color={l.color} style="stroke" strokeWidth={2} strokeCap="round" />
          ))}
          {lines.map((l) => (
            <Circle key={`a${l.id}`} cx={l.a.x} cy={l.a.y} r={4} color="#FFFFFF" />
          ))}
          {lines.map((l) => (
            <Circle key={`b${l.id}`} cx={l.b.x} cy={l.b.y} r={4} color="#FFFFFF" />
          ))}
          {lines.map((l) => (
            <Circle key={`ra${l.id}`} cx={l.a.x} cy={l.a.y} r={4} color={l.color} style="stroke" strokeWidth={1.5} />
          ))}
          {lines.map((l) => (
            <Circle key={`rb${l.id}`} cx={l.b.x} cy={l.b.y} r={4} color={l.color} style="stroke" strokeWidth={1.5} />
          ))}
          {draw && !eraser ? <LiveInk points={liveInk} size={highlight ? HIGHLIGHT_WIDTH : INK_WIDTH} color={inkColor} opacity={highlight ? HIGHLIGHT_OPACITY : 1} blend={highlight ? 'multiply' : undefined} /> : null}
        </Canvas>
        {cards.map((c) => (
          <Card key={c.id} entry={c} selected={selected === c.id} linking={linkFrom === c.id} scale={scaleRef} onTap={onTap} onSource={onSource} />
        ))}
      </Reanimated.View>
      {draw ? (
        <GestureDetector gesture={penAndHands}>
          <View style={styles.drawLayer} accessibilityLabel="Drawing area" />
        </GestureDetector>
      ) : null}

      {current && !draw ? (
        <View style={styles.selectBar}>
          {linkFrom ? (
            <Text style={styles.linkHint}>Tap the card to link to</Text>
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
              {palette.map((c) => (
                <PressScale key={c} onPress={() => useWorkspaces.getState().update(current.id, { color: c })} style={[styles.dot, { backgroundColor: c }, current.color === c && styles.dotOn]} accessibilityRole="button" accessibilityLabel={`Colour ${c}`} />
              ))}
              <PressScale onPress={askDelete} style={styles.tool} accessibilityRole="button" accessibilityLabel="Delete card">
                <Feather name="trash-2" size={18} color={colors.seal} />
              </PressScale>
            </>
          )}
        </View>
      ) : null}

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
    board: { flex: 1, overflow: 'hidden', backgroundColor: SHEET },
    sheet: { position: 'absolute', left: 0, top: 0, transformOrigin: 'top left' },
    drawLayer: { ...StyleSheet.absoluteFill, zIndex: 50 },
    hint: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: space.lg },
    hintText: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 19, textAlign: 'center', color: '#4B5B73' },
    card: {
      position: 'absolute',
      overflow: 'visible',
      shadowColor: '#0A1628',
      shadowOpacity: 0.2,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 2 },
      elevation: 2,
    },
    excerpt: { borderRadius: 10, paddingLeft: 26, paddingRight: 8, paddingTop: 8, paddingBottom: 20 },
    note: { borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#C3D0E3' },
    heading: { borderRadius: 18, paddingHorizontal: 14, justifyContent: 'center' },
    selected: { borderWidth: 2, borderColor: '#2F80ED' },
    linking: { borderWidth: 3, borderColor: LINK_COLOR },
    cardText: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, color: '#0A1628' },
    headingText: { fontFamily: fonts.sansSemi, fontSize: 13, lineHeight: 18, color: '#0A1628', textAlign: 'center' },
    source: { position: 'absolute', right: 8, bottom: 4, left: 26, textAlign: 'right', fontFamily: fonts.sans, fontSize: 9, fontStyle: 'italic', color: '#4B5B73' },
    badge: { position: 'absolute', left: 3, top: 6, width: 20, height: 20, borderRadius: 10, backgroundColor: '#2F80ED', alignItems: 'center', justifyContent: 'center' },
    pic: { flex: 1 },
    flip: { position: 'absolute', right: 4, top: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(255,255,255,0.85)', alignItems: 'center', justifyContent: 'center' },
    selectBar: { position: 'absolute', left: space.sm, right: space.sm, bottom: space.sm, zIndex: 60, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: space.xs, paddingVertical: space.xs, paddingHorizontal: space.sm, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
    linkHint: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.ink, paddingVertical: space.sm },
    tool: { minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
    dot: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, borderColor: colors.line },
    dotOn: { borderWidth: 3, borderColor: '#2F80ED' },
    modalWrap: { flex: 1, justifyContent: 'center', padding: space.lg, backgroundColor: colors.scrim },
    modal: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.md },
    modalInput: { minHeight: 90, maxHeight: 200, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: space.md, color: colors.ink, fontFamily: fonts.sans, fontSize: 16, textAlignVertical: 'top' },
    modalRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.sm },
    modalBtn: { minHeight: hit, paddingHorizontal: space.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
    modalPrimary: { backgroundColor: colors.bar },
  })
