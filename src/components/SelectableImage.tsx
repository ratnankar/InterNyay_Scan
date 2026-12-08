import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react'
import { Image, type LayoutChangeEvent, PanResponder, StyleSheet, View } from 'react-native'
import { type PickWord, nearestWord, rangeBetween, selectionExtent, wordAt } from '@/ocr/select'
import { type Theme, useStyles } from '@/theme'

type Props = {
  uri: string
  width: number
  height: number
  words: PickWord[]
  selected: Set<number>
  onChange: (next: Set<number>) => void
  // Requested zoom (1 = whole page across the screen). Pinching changes it too and reports it back.
  zoom: number
  onZoomChange?: (zoom: number) => void
}

// A scanned page with every recognised word laid over it. Tap a word to pick it, or press on a word
// and drag to pick everything from there to where you lift. The picked text has a handle at its start
// and one at its end; drag either to change the selection. Pinch with two fingers to zoom in or out
// (the point between your fingers stays put) and drag on the paper with one finger to move the page.
const KNOB = 18
const GAP = 6
const HIT = 44
const MIN_ZOOM = 1
const MAX_ZOOM = 6

type View2 = { z: number; x: number; y: number }

export function SelectableImage({ uri, width, height, words, selected, onChange, zoom, onZoomChange }: Props) {
  const styles = useStyles(makeStyles)
  const [frame, setFrame] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View2>({ z: 1, x: 0, y: 0 })
  const fit = frame.w / width
  const pageH = height * fit

  // The responders are created once, so they read the latest values through a ref.
  const live = useRef({ words, selected, scale: fit, onChange, z: 1, frame, pageH, view, onZoomChange })
  live.current = { words, selected, scale: fit, onChange, z: view.z, frame, pageH, view, onZoomChange }
  const drag = useRef({ anchor: -1, base: new Set<number>(), moved: false, startX: 0, startY: 0 })
  const grab = useRef<{ fixed: number; px: number; py: number } | null>(null)
  const box = useRef<ComponentRef<typeof View>>(null)
  const origin = useRef({ x: 0, y: 0 })

  const clampView = (z: number, x: number, y: number): View2 => {
    const { frame: f, pageH: ph } = live.current
    const zz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
    const cw = f.w * zz
    const ch = ph * zz
    const cx = cw <= f.w ? 0 : Math.min(0, Math.max(f.w - cw, x))
    const cy = ch <= f.h ? (f.h - ch) / 2 : Math.min(0, Math.max(f.h - ch, y))
    return { z: zz, x: cx, y: cy }
  }
  const put = (next: View2) => {
    live.current.view = next
    setView(next)
  }

  // Keeps the page inside the frame when the frame or the picture changes.
  useEffect(() => {
    if (frame.w === 0) return
    put(clampView(live.current.view.z, live.current.view.x, live.current.view.y))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame.w, frame.h, pageH])

  // The Zoom in / Fit page button: zoom about the centre of the frame.
  useEffect(() => {
    const cur = live.current.view
    if (frame.w === 0 || Math.abs(cur.z - zoom) < 0.02) return
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
    const cx = frame.w / 2
    const cy = frame.h / 2
    const r = z / cur.z
    put(clampView(z, cx - (cx - cur.x) * r, cy - (cy - cur.y) * r))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom])

  const hit = (x: number, y: number) => {
    const { words: ws, scale: sc, z } = live.current
    return wordAt(ws, x / sc, y / sc, 6 / (sc * z))
  }

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (e) => e.nativeEvent.touches.length === 1 && hit(e.nativeEvent.locationX, e.nativeEvent.locationY) >= 0,
        // A second finger takes the gesture over: it becomes a pinch.
        onPanResponderTerminationRequest: (e) => e.nativeEvent.touches.length >= 2,
        onPanResponderGrant: (e) => {
          const { locationX: x, locationY: y } = e.nativeEvent
          drag.current = { anchor: hit(x, y), base: new Set(live.current.selected), moved: false, startX: x, startY: y }
        },
        onPanResponderMove: (e, g) => {
          const d = drag.current
          if (e.nativeEvent.touches.length >= 2) return
          if (!d.moved && Math.hypot(g.dx, g.dy) < 8) return
          d.moved = true
          const z = live.current.z
          const idx = hit(d.startX + g.dx / z, d.startY + g.dy / z)
          if (idx >= 0 && d.anchor >= 0) live.current.onChange(new Set(rangeBetween(d.anchor, idx)))
        },
        onPanResponderRelease: () => {
          const d = drag.current
          if (d.moved || d.anchor < 0) return
          const next = new Set(d.base)
          if (next.has(d.anchor)) next.delete(d.anchor)
          else next.add(d.anchor)
          live.current.onChange(next)
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // Two fingers pinch, one finger on empty paper moves the page.
  const pan = useMemo(() => {
    let pinch: { dist: number; z: number; mx: number; my: number; x: number; y: number } | null = null
    let move = { dx: 0, dy: 0, x: 0, y: 0 }
    const spread = (t: readonly { pageX: number; pageY: number }[]) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY)
    const rebase = (dx: number, dy: number) => {
      const v = live.current.view
      move = { dx, dy, x: v.x, y: v.y }
    }
    const measure = () => box.current?.measureInWindow((x, y) => (origin.current = { x, y }))
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: (e) => e.nativeEvent.touches.length >= 2,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        pinch = null
        measure()
        rebase(0, 0)
      },
      onPanResponderMove: (e, g) => {
        const t = e.nativeEvent.touches
        const v = live.current.view
        if (t.length >= 2) {
          const d = Math.max(1, spread(t))
          const mx = (t[0].pageX + t[1].pageX) / 2 - origin.current.x
          const my = (t[0].pageY + t[1].pageY) / 2 - origin.current.y
          if (!pinch) pinch = { dist: d, z: v.z, mx, my, x: v.x, y: v.y }
          const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.z * (d / pinch.dist)))
          const r = z / pinch.z
          // The page point that was between the fingers stays between them, even as they drift.
          put(clampView(z, mx - (pinch.mx - pinch.x) * r, my - (pinch.my - pinch.y) * r))
          rebase(g.dx, g.dy)
          return
        }
        if (pinch) {
          pinch = null
          rebase(g.dx, g.dy)
        }
        put(clampView(v.z, move.x + (g.dx - move.dx), move.y + (g.dy - move.dy)))
      },
      onPanResponderRelease: () => {
        pinch = null
        live.current.onZoomChange?.(Math.round(live.current.view.z * 100) / 100)
      },
      onPanResponderTerminate: () => {
        pinch = null
        live.current.onZoomChange?.(Math.round(live.current.view.z * 100) / 100)
      },
    })
  }, [])

  const handles = useMemo(() => {
    const make = (kind: 'start' | 'end') =>
      PanResponder.create({
        onStartShouldSetPanResponder: (e) => e.nativeEvent.touches.length === 1,
        onPanResponderTerminationRequest: (e) => e.nativeEvent.touches.length >= 2,
        onPanResponderGrant: () => {
          const { words: ws, selected: sel, scale: sc } = live.current
          const ext = selectionExtent(sel, ws.length)
          if (!ext) return
          const w = ws[kind === 'start' ? ext.lo : ext.hi]
          grab.current = { fixed: kind === 'start' ? ext.hi : ext.lo, px: (kind === 'start' ? w.x : w.x + w.w) * sc, py: (w.y + w.h / 2) * sc }
        },
        onPanResponderMove: (_e, g) => {
          const gr = grab.current
          if (!gr) return
          const { words: ws, scale: sc, z } = live.current
          const idx = nearestWord(ws, (gr.px + g.dx / z) / sc, (gr.py + g.dy / z) / sc)
          if (idx >= 0) live.current.onChange(new Set(rangeBetween(gr.fixed, idx)))
        },
        onPanResponderRelease: () => {
          grab.current = null
        },
        onPanResponderTerminate: () => {
          grab.current = null
        },
      })
    return { start: make('start'), end: make('end') }
  }, [])

  // Boxes do not depend on the zoom, so pinching only changes the transform and never redraws them.
  const layer = useMemo(
    () =>
      words.map((w, i) => (
        <View
          key={i}
          pointerEvents="none"
          style={[styles.box, selected.has(i) ? styles.on : styles.off, { left: w.x * fit, top: w.y * fit, width: Math.max(4, w.w * fit), height: Math.max(4, w.h * fit) }]}
        />
      )),
    [words, selected, fit, styles],
  )

  const extent = selectionExtent(selected, words.length)
  const first = extent ? words[extent.lo] : null
  const last = extent ? words[extent.hi] : null

  // Handles keep their size on the screen however far the page is zoomed.
  const u = 1 / view.z
  const knob = KNOB * u
  const gap = GAP * u
  const hitW = HIT * u
  const stem = 2.5 * u
  const firstH = first ? Math.max(4, first.h * fit) : 0
  const lastH = last ? Math.max(4, last.h * fit) : 0

  const onLayout = (e: LayoutChangeEvent) => {
    setFrame({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
    box.current?.measureInWindow((x, y) => (origin.current = { x, y }))
  }

  return (
    <View ref={box} style={styles.frame} onLayout={onLayout} {...pan.panHandlers}>
      {frame.w > 0 ? (
        <View
          {...responder.panHandlers}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: frame.w,
            height: pageH,
            transformOrigin: '0 0',
            transform: [{ translateX: view.x }, { translateY: view.y }, { scale: view.z }],
          }}
        >
          <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="stretch" pointerEvents="none" />
          {layer}
          {first ? (
            <View
              {...handles.start.panHandlers}
              accessibilityRole="adjustable"
              accessibilityLabel="Start of selected text"
              style={[styles.handle, { width: hitW, left: first.x * fit - hitW / 2, top: first.y * fit - knob - gap, height: knob + gap + firstH + gap }]}
            >
              <View style={[styles.knob, { top: gap, left: hitW / 2 - knob / 2, width: knob, height: knob, borderRadius: knob / 2, borderWidth: 2 * u }]} />
              <View style={[styles.bar, { left: hitW / 2 - stem / 2, width: stem, top: gap + knob, height: firstH }]} />
            </View>
          ) : null}
          {last ? (
            <View
              {...handles.end.panHandlers}
              accessibilityRole="adjustable"
              accessibilityLabel="End of selected text"
              style={[styles.handle, { width: hitW, left: (last.x + last.w) * fit - hitW / 2, top: last.y * fit - gap, height: gap + lastH + knob + gap }]}
            >
              <View style={[styles.bar, { left: hitW / 2 - stem / 2, width: stem, top: gap, height: lastH }]} />
              <View style={[styles.knob, { top: gap + lastH, left: hitW / 2 - knob / 2, width: knob, height: knob, borderRadius: knob / 2, borderWidth: 2 * u }]} />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  frame: { flex: 1, backgroundColor: colors.paper, overflow: 'hidden' },
  box: { position: 'absolute', borderRadius: 2 },
  on: { backgroundColor: colors.bar, opacity: 0.4 },
  handle: { position: 'absolute' },
  bar: { position: 'absolute', backgroundColor: colors.bar },
  knob: { position: 'absolute', backgroundColor: colors.bar, borderColor: colors.white },
  off: { borderWidth: 1, borderColor: colors.bar, opacity: 0.22 },
})
