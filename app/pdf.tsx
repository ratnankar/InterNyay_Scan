import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { File } from 'expo-file-system'
import * as Print from 'expo-print'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Animated, Image, PanResponder, Pressable, StyleSheet, Text, View, type ViewInstance, useWindowDimensions } from 'react-native'
import PdfThumbnail, { PdfThumbnailErrorCodes } from 'react-native-pdf-thumbnail'
import { EmptyState, Header, Screen } from '@/components/ui'
import { sharePdf } from '@/pdf/localPdf'
import { type Theme, fonts, hit, space, useStyles, useTheme } from '@/theme'

type PageImage = { uri: string; width: number; height: number }

const MIN_ZOOM = 1
const MAX_ZOOM = 5
const STEP = 1.5
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
// Pixel limits for a drawn page: sharp when zoomed in, without using too much memory.
const PAGE_PX = 2400
const PAGE_MAX_HEIGHT = 3400

export default function PdfViewer() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { uri, name } = useLocalSearchParams<{ uri: string; name?: string }>()
  const { width } = useWindowDimensions()
  const [pages, setPages] = useState<PageImage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [done, setDone] = useState(false)
  // Where the document sits: screen = (x, y) + scale * layout. Moving it never re-lays out the pages.
  const cam = useRef({ x: 0, y: 0, s: 1 })
  const anim = useRef({ x: new Animated.Value(0), y: new Animated.Value(0), s: new Animated.Value(1) }).current
  const box = useRef<ViewInstance>(null)
  const view = useRef({ left: 0, top: 0, w: 0, h: 0 })
  const tops = useRef<{ top: number; height: number }[]>([])
  const total = useRef(0)
  const frame = useRef(0)
  const [hud, setHud] = useState({ page: 0, percent: 100 })

  // Page 1 appears as soon as it is drawn; the rest follow one by one while the person is already reading.
  useEffect(() => {
    let alive = true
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
    anim.x.setValue(next.x)
    anim.y.setValue(next.y)
    anim.s.setValue(next.s)
    const middle = (h / 2 - next.y) / s
    let page = tops.current.findIndex((t) => middle < t.top + t.height + space.md)
    if (page < 0) page = Math.max(0, tops.current.length - 1)
    const percent = Math.round(s * 100)
    setHud((cur) => (cur.page === page && cur.percent === percent ? cur : { page, percent }))
  }, [anim])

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

  // One finger scrolls, two fingers zoom around the point between them.
  const gesture = useMemo(() => {
    let fingers = 0
    let start = { cx: 0, cy: 0, d: 1, x: 0, y: 0, s: 1 }
    const read = (t: readonly { pageX: number; pageY: number }[]) => {
      const a = t[0]
      const b = t[1] ?? t[0]
      return {
        cx: (a.pageX + b.pageX) / 2 - view.current.left,
        cy: (a.pageY + b.pageY) / 2 - view.current.top,
        d: Math.max(1, Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY)),
      }
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        stop()
        fingers = 0
      },
      onPanResponderMove: (e) => {
        const t = e.nativeEvent.touches
        if (t.length === 0) return
        const now = read(t)
        const count = Math.min(2, t.length)
        // Adding or lifting a finger starts again from where the page is, so it never jumps.
        if (count !== fingers) {
          fingers = count
          start = { ...now, ...cam.current }
          return
        }
        const s = count === 2 ? clampZoom(start.s * (now.d / start.d)) : start.s
        move(now.cx - ((start.cx - start.x) / start.s) * s, now.cy - ((start.cy - start.y) / start.s) * s, s)
      },
      onPanResponderRelease: (_e, g) => {
        if (fingers === 1) fling(g.vx, g.vy)
      },
    })
  }, [move, stop, fling])

  const onLayout = () => {
    box.current?.measureInWindow((left, top, w, h) => {
      view.current = { left, top, w, h }
      const { x, y, s } = cam.current
      move(x, y, s)
    })
  }

  const pageWidth = width - space.lg * 2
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

  // Markup works on a copy of the pages; this PDF, and the document in InterNyay, stay as they are.
  const markup = () => router.push({ pathname: '/markup', params: { uri, name: name ?? 'Document' } })

  const readText = () => router.push({ pathname: '/ocr', params: { uri, name: name ?? 'Document', page: String(hud.page) } })

  return (
    <Screen edges={['top', 'bottom']}>
      <Header
        title={name ?? 'Document'}
        leftTitle
        onBack={() => router.back()}
        right={
          <View style={styles.actions}>
            <Pressable onPress={readText} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Read text (OCR)">
              <Text style={styles.ocr}>OCR</Text>
            </Pressable>
            <Pressable onPress={markup} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Markup">
              <Feather name="edit-3" size={22} color={colors.ink} />
            </Pressable>
            <Pressable onPress={() => void print()} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Print">
              <Feather name="printer" size={22} color={colors.ink} />
            </Pressable>
            <Pressable onPress={() => void share()} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Share or save PDF">
              <Feather name="share-2" size={22} color={colors.ink} />
            </Pressable>
          </View>
        }
      />
      {failed && (pages?.length ?? 0) === 0 ? (
        <EmptyState icon="file-text" title="This PDF could not be shown" message="You can still share or save it using the button at the top." />
      ) : pages === null || pages.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.bar} size="large" />
          <Text style={[type.small, styles.loading]}>Opening document…</Text>
        </View>
      ) : (
        <>
          <View ref={box} style={styles.viewport} onLayout={onLayout} {...gesture.panHandlers}>
            <Animated.View style={[styles.sheet, { width, height: total.current, transform: [{ translateX: anim.x }, { translateY: anim.y }, { scale: anim.s }] }]}>
              {pages.map((item, index) => (
                <View
                  key={`${index}-${item.uri}`}
                  style={[styles.pageWrap, { top: tops.current[index].top, width: pageWidth + 2, height: tops.current[index].height }]}
                  accessibilityLabel={`Page ${index + 1} of ${pages.length}`}
                >
                  {/* Only the pages near the one on screen hold their picture, to save memory. */}
                  {Math.abs(index - hud.page) <= 2 && <Image source={{ uri: item.uri }} style={styles.flex} resizeMode="contain" resizeMethod="scale" fadeDuration={0} />}
                </View>
              ))}
            </Animated.View>
          </View>
          <View style={styles.zoomBar}>
            <Pressable
              onPress={() => zoomTo(cam.current.s / STEP)}
              disabled={hud.percent <= MIN_ZOOM * 100}
              style={[styles.zoomBtn, hud.percent <= MIN_ZOOM * 100 && styles.off]}
              accessibilityRole="button"
              accessibilityLabel="Zoom out"
            >
              <Feather name="zoom-out" size={22} color={colors.ink} />
            </Pressable>
            <Text style={styles.zoomText}>{`Page ${hud.page + 1} of ${count}  ·  ${hud.percent}%`}</Text>
            <Pressable
              onPress={() => zoomTo(cam.current.s * STEP)}
              disabled={hud.percent >= MAX_ZOOM * 100}
              style={[styles.zoomBtn, hud.percent >= MAX_ZOOM * 100 && styles.off]}
              accessibilityRole="button"
              accessibilityLabel="Zoom in"
            >
              <Feather name="zoom-in" size={22} color={colors.ink} />
            </Pressable>
          </View>
        </>
      )}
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
})
