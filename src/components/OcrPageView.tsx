import { memo, useEffect, useMemo, useRef } from 'react'
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, usePanGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler'
import { PressScale } from '@/components/PressScale'
import { type PickWord, nearestWord, rangeBetween, selectionExtent, wordAt } from '@/ocr/select'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'

export type PageStatus = 'idle' | 'loading' | 'reading' | 'done' | 'error'

type Props = {
  width: number
  height: number
  uri: string | null
  // Width of the picture the words were found on, so their boxes can be scaled to the page on screen.
  sourceWidth: number
  words: PickWord[] | null
  status: PageStatus
  message: string
  selected: Set<number>
  onChange: (next: Set<number>) => void
  // Held while a selection or a handle is being dragged, so the list does not scroll under the finger.
  onLock: (locked: boolean) => void
  onRetry: () => void
}

const KNOB = 18
const GAP = 6
const HIT = 44
const LONG_PRESS = 320

// One page in the scrolling reader: the picture, a status while its text is being read, and (once
// read) every word laid over it. Tap a word to pick it. Press and hold on a word, then drag, to pick
// everything from there to where you lift; round handles at the ends of the pick can be dragged.
// A quick drag that starts on a word scrolls the list, as it does anywhere else on the page.
export const OcrPageView = memo(function OcrPageView({ width, height, uri, sourceWidth, words, status, message, selected, onChange, onLock, onRetry }: Props) {
  const styles = useStyles(makeStyles)
  const { colors } = useTheme()
  const fit = sourceWidth > 0 ? width / sourceWidth : 1
  const list = words ?? []

  const live = useRef({ words: list, selected, fit, onChange, onLock })
  live.current = { words: list, selected, fit, onChange, onLock }
  const grab = useRef<{ fixed: number; px: number; py: number } | null>(null)

  const hit = (x: number, y: number) => wordAt(live.current.words, x / live.current.fit, y / live.current.fit, 6 / live.current.fit)

  const touch = useRef({ anchor: -1, startX: 0, startY: 0, picking: false, onHandle: false })

  const pick = usePanGesture({
    runOnJS: true,
    activateAfterLongPress: LONG_PRESS,
    onBegin: (e) => {
      const t = touch.current
      t.startX = e.x
      t.startY = e.y
      t.anchor = t.onHandle ? -1 : hit(e.x, e.y)
      t.picking = false
    },
    onActivate: () => {
      const t = touch.current
      if (t.anchor < 0) return
      t.picking = true
      tap()
      live.current.onLock(true)
      live.current.onChange(new Set([t.anchor]))
    },
    onUpdate: (e) => {
      const t = touch.current
      if (!t.picking) return
      const idx = hit(t.startX + e.translationX, t.startY + e.translationY)
      if (idx >= 0) live.current.onChange(new Set(rangeBetween(t.anchor, idx)))
    },
    onFinalize: () => {
      const t = touch.current
      if (t.picking) live.current.onLock(false)
      t.picking = false
    },
  })

  const toggle = useTapGesture({
    runOnJS: true,
    maxDuration: LONG_PRESS - 20,
    onActivate: (e) => {
      const t = touch.current
      if (t.onHandle) return
      const idx = hit(e.x, e.y)
      if (idx < 0) return
      const next = new Set(live.current.selected)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      live.current.onChange(next)
    },
  })

  const page = useSimultaneousGestures(pick, toggle)

  const handleConfig = (kind: 'start' | 'end') => ({
    onBegin: () => {
      touch.current.onHandle = true
      const { words: ws, selected: sel, fit: f } = live.current
      const ext = selectionExtent(sel, ws.length)
      if (!ext) return
      live.current.onLock(true)
      const w = ws[kind === 'start' ? ext.lo : ext.hi]
      grab.current = { fixed: kind === 'start' ? ext.hi : ext.lo, px: (kind === 'start' ? w.x : w.x + w.w) * f, py: (w.y + w.h / 2) * f }
    },
    onUpdate: (e: { translationX: number; translationY: number }) => {
      const gr = grab.current
      if (!gr) return
      const { words: ws, fit: f } = live.current
      const idx = nearestWord(ws, (gr.px + e.translationX) / f, (gr.py + e.translationY) / f)
      if (idx >= 0) live.current.onChange(new Set(rangeBetween(gr.fixed, idx)))
    },
    onFinalize: () => {
      grab.current = null
      live.current.onLock(false)
      setTimeout(() => {
        touch.current.onHandle = false
      }, 80)
    },
  })

  const startConfig = handleConfig('start')
  const startHandle = usePanGesture({
    runOnJS: true,
    onBegin: startConfig.onBegin,
    onUpdate: startConfig.onUpdate,
    onFinalize: startConfig.onFinalize,
  })
  const endConfig = handleConfig('end')
  const endHandle = usePanGesture({
    runOnJS: true,
    onBegin: endConfig.onBegin,
    onUpdate: endConfig.onUpdate,
    onFinalize: endConfig.onFinalize,
  })

  // A page that scrolls away mid-drag must not leave the list locked.
  useEffect(() => () => live.current.onLock(false), [])

  const layer = useMemo(
    () =>
      list.map((w, i) => (
        <View
          key={i}
          pointerEvents="none"
          style={[styles.box, selected.has(i) ? styles.on : styles.off, { left: w.x * fit, top: w.y * fit, width: Math.max(4, w.w * fit), height: Math.max(4, w.h * fit) }]}
        />
      )),
    [list, selected, fit, styles],
  )

  const extent = selectionExtent(selected, list.length)
  const first = extent ? list[extent.lo] : null
  const last = extent ? list[extent.hi] : null
  const firstH = first ? Math.max(4, first.h * fit) : 0
  const lastH = last ? Math.max(4, last.h * fit) : 0

  return (
    <View style={[styles.page, { width, height }]}>
      {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="stretch" pointerEvents="none" /> : null}

      {status === 'done' ? (
        <GestureDetector gesture={page}>
          <View style={StyleSheet.absoluteFill}>
            {layer}
            {first ? (
              <GestureDetector gesture={startHandle}>
                <View
                  accessibilityRole="adjustable"
                  accessibilityLabel="Start of selected text"
                  style={[styles.handle, { width: HIT, left: first.x * fit - HIT / 2, top: first.y * fit - KNOB - GAP, height: KNOB + GAP + firstH + GAP }]}
                >
                  <View style={[styles.knob, { top: GAP, left: HIT / 2 - KNOB / 2 }]} />
                  <View style={[styles.bar, { left: HIT / 2 - 1.25, top: GAP + KNOB, height: firstH }]} />
                </View>
              </GestureDetector>
            ) : null}
            {last ? (
              <GestureDetector gesture={endHandle}>
                <View
                  accessibilityRole="adjustable"
                  accessibilityLabel="End of selected text"
                  style={[styles.handle, { width: HIT, left: (last.x + last.w) * fit - HIT / 2, top: last.y * fit - GAP, height: GAP + lastH + KNOB + GAP }]}
                >
                  <View style={[styles.bar, { left: HIT / 2 - 1.25, top: GAP, height: lastH }]} />
                  <View style={[styles.knob, { top: GAP + lastH, left: HIT / 2 - KNOB / 2 }]} />
                </View>
              </GestureDetector>
            ) : null}
          </View>
        </GestureDetector>
      ) : null}

      {status === 'loading' || status === 'reading' ? (
        <View style={styles.pill} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.bar} />
          <Text style={styles.pillText}>{status === 'loading' ? 'Opening page…' : 'Reading text…'}</Text>
        </View>
      ) : null}
      {status === 'idle' ? <View style={styles.center} pointerEvents="none"><ActivityIndicator color={colors.inkFaint} /></View> : null}
      {status === 'done' && list.length === 0 ? (
        <View style={styles.pill} pointerEvents="none">
          <Text style={styles.pillText}>No text found on this page</Text>
        </View>
      ) : null}
      {status === 'error' ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{`This page could not be read. ${message}`}</Text>
          <PressScale onPress={onRetry} accessibilityRole="button" accessibilityLabel="Try this page again" style={styles.retry}>
            <Text style={styles.retryText}>Try again</Text>
          </PressScale>
        </View>
      ) : null}
    </View>
  )
})

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  // Scanned pages always stay white, in the dark theme too.
  page: { backgroundColor: '#FFFFFF', overflow: 'hidden', borderWidth: 1, borderColor: colors.line, borderRadius: 3 },
  box: { position: 'absolute', borderRadius: 2 },
  on: { backgroundColor: colors.bar, opacity: 0.4 },
  off: { borderWidth: 1, borderColor: colors.bar, opacity: 0.2 },
  handle: { position: 'absolute' },
  bar: { position: 'absolute', width: 2.5, backgroundColor: colors.bar },
  knob: { position: 'absolute', width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: colors.bar, borderWidth: 2, borderColor: '#FFFFFF' },
  pill: { position: 'absolute', top: space.sm, right: space.sm, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.94)', borderWidth: 1, borderColor: colors.line },
  pillText: { fontFamily: fonts.sansMedium, fontSize: 13, color: '#3D4859' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.lg },
  errorText: { fontFamily: fonts.sans, fontSize: 14, color: '#3D4859', textAlign: 'center' },
  retry: { paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.pill, backgroundColor: colors.bar },
  retryText: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.white },
})
