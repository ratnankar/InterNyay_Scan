import { useMemo, useRef, useState } from 'react'
import { Image, type LayoutChangeEvent, PanResponder, ScrollView, StyleSheet, View } from 'react-native'
import { type PickWord, nearestWord, rangeBetween, selectionExtent, wordAt } from '@/ocr/select'
import { type Theme, useStyles } from '@/theme'

type Props = {
  uri: string
  width: number
  height: number
  words: PickWord[]
  selected: Set<number>
  onChange: (next: Set<number>) => void
  zoom: number
}

// A scanned page with every recognised word laid over it. Tap a word to pick it, or press on a word
// and drag to pick everything from there to where you lift. Dragging on empty paper scrolls the page.
// The picked text has a handle at its start and one at its end; drag either to change the selection.
const KNOB = 18
const GAP = 6
const HIT = 44
export function SelectableImage({ uri, width, height, words, selected, onChange, zoom }: Props) {
  const styles = useStyles(makeStyles)
  const [viewport, setViewport] = useState(0)
  const displayW = Math.max(1, viewport * zoom)
  const scale = displayW / width
  const displayH = height * scale

  // The responder is created once, so it reads the latest values through a ref.
  const live = useRef({ words, selected, scale, onChange })
  live.current = { words, selected, scale, onChange }
  const drag = useRef({ anchor: -1, base: new Set<number>(), moved: false, startX: 0, startY: 0 })
  const grab = useRef<{ fixed: number; px: number; py: number } | null>(null)

  const hit = (x: number, y: number) => {
    const { words: ws, scale: sc } = live.current
    return wordAt(ws, x / sc, y / sc, 6 / sc)
  }

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (e) => hit(e.nativeEvent.locationX, e.nativeEvent.locationY) >= 0,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          const { locationX: x, locationY: y } = e.nativeEvent
          drag.current = { anchor: hit(x, y), base: new Set(live.current.selected), moved: false, startX: x, startY: y }
        },
        onPanResponderMove: (_e, g) => {
          const d = drag.current
          if (!d.moved && Math.hypot(g.dx, g.dy) < 8) return
          d.moved = true
          const idx = hit(d.startX + g.dx, d.startY + g.dy)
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

  const handles = useMemo(() => {
    const make = (kind: 'start' | 'end') =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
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
          const { words: ws, scale: sc } = live.current
          const idx = nearestWord(ws, (gr.px + g.dx) / sc, (gr.py + g.dy) / sc)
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

  const extent = selectionExtent(selected, words.length)
  const first = extent ? words[extent.lo] : null
  const last = extent ? words[extent.hi] : null

  const onLayout = (e: LayoutChangeEvent) => setViewport(e.nativeEvent.layout.width)

  return (
    <View style={styles.frame} onLayout={onLayout}>
      {viewport > 0 ? (
        <ScrollView nestedScrollEnabled style={styles.vertical}>
          <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={zoom > 1}>
            <View {...responder.panHandlers} style={{ width: displayW, height: displayH }}>
              <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="stretch" pointerEvents="none" />
              {words.map((w, i) => (
                <View
                  key={i}
                  pointerEvents="none"
                  style={[
                    styles.box,
                    selected.has(i) ? styles.on : styles.off,
                    { left: w.x * scale, top: w.y * scale, width: Math.max(4, w.w * scale), height: Math.max(4, w.h * scale) },
                  ]}
                />
              ))}
              {first ? (
                <View
                  {...handles.start.panHandlers}
                  accessibilityRole="adjustable"
                  accessibilityLabel="Start of selected text"
                  style={[styles.handle, { left: first.x * scale - HIT / 2, top: first.y * scale - KNOB - GAP, height: KNOB + GAP + Math.max(4, first.h * scale) + GAP }]}
                >
                  <View style={[styles.knob, { top: GAP }]} />
                  <View style={[styles.bar, { top: GAP + KNOB, height: Math.max(4, first.h * scale) }]} />
                </View>
              ) : null}
              {last ? (
                <View
                  {...handles.end.panHandlers}
                  accessibilityRole="adjustable"
                  accessibilityLabel="End of selected text"
                  style={[styles.handle, { left: (last.x + last.w) * scale - HIT / 2, top: last.y * scale - GAP, height: GAP + Math.max(4, last.h * scale) + KNOB + GAP }]}
                >
                  <View style={[styles.bar, { top: GAP, height: Math.max(4, last.h * scale) }]} />
                  <View style={[styles.knob, { top: GAP + Math.max(4, last.h * scale) }]} />
                </View>
              ) : null}
            </View>
          </ScrollView>
        </ScrollView>
      ) : null}
    </View>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  frame: { flex: 1, backgroundColor: colors.paper, overflow: 'hidden' },
  vertical: { flex: 1 },
  box: { position: 'absolute', borderRadius: 2 },
  on: { backgroundColor: colors.bar, opacity: 0.4 },
  handle: { position: 'absolute', width: HIT },
  bar: { position: 'absolute', left: HIT / 2 - 1.25, width: 2.5, backgroundColor: colors.bar },
  knob: { position: 'absolute', left: HIT / 2 - KNOB / 2, width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: colors.bar, borderWidth: 2, borderColor: colors.white },
  off: { borderWidth: 1, borderColor: colors.bar, opacity: 0.22 },
})
