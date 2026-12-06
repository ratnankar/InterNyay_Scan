import { Feather } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { File } from 'expo-file-system'
import * as Print from 'expo-print'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, Image, type LayoutChangeEvent, PanResponder, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import PdfThumbnail, { PdfThumbnailErrorCodes } from 'react-native-pdf-thumbnail'
import { EmptyState, Header, Screen } from '@/components/ui'
import { sharePdf } from '@/pdf/localPdf'
import { type Theme, fonts, hit, space, useStyles, useTheme } from '@/theme'

type PageImage = { uri: string; width: number; height: number }

const MIN_ZOOM = 1
const MAX_ZOOM = 5
const STEP = 1.5
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
// Wide enough to stay sharp at the largest zoom on a phone screen, small enough to draw quickly.
const PAGE_PX = 1600

export default function PdfViewer() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { uri, name } = useLocalSearchParams<{ uri: string; name?: string }>()
  const { width } = useWindowDimensions()
  const [pages, setPages] = useState<PageImage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [done, setDone] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [live, setLive] = useState(1)
  const view = useRef({ w: 0, h: 0 })
  const offset = useRef({ x: 0, y: 0 })
  const hScroll = useRef<ScrollViewInstance>(null)
  const list = useRef<FlatList<PageImage>>(null)
  const zoomRef = useRef(1)
  zoomRef.current = zoom

  // Page 1 appears as soon as it is drawn; the rest follow one by one while the person is already reading.
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (!uri) throw new Error('missing file')
        for (let index = 0; alive; index++) {
          let page: PageImage
          try {
            page = await PdfThumbnail.generate(uri, index, { quality: 85, maxWidth: PAGE_PX })
          } catch (e) {
            const code = (e as { code?: string } | null)?.code
            if (index > 0 && code === PdfThumbnailErrorCodes.INVALID_PAGE) break
            throw e
          }
          if (!alive) return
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
    }
  }, [uri])

  const share = async () => {
    try {
      if (uri) await sharePdf(new File(uri), name ?? 'Document')
    } catch (e) {
      Alert.alert('Could not share', e instanceof Error ? e.message : 'Please try again.')
    }
  }

  const print = async () => {
    try {
      if (uri) await Print.printAsync({ uri })
    } catch (e) {
      Alert.alert('Could not print', e instanceof Error ? e.message : 'Please try again.')
    }
  }

  // Zoom keeps the middle of the screen where it is: the scroll position is rescaled to match.
  const commitZoom = (next: number) => {
    const from = zoomRef.current
    const to = clampZoom(next)
    if (to === from) return
    const k = to / from
    const { w, h } = view.current
    const x = Math.max(0, (offset.current.x + w / 2) * k - w / 2)
    const y = Math.max(0, (offset.current.y + h / 2) * k - h / 2)
    setZoom(to)
    setTimeout(() => {
      hScroll.current?.scrollTo({ x, animated: false })
      list.current?.scrollToOffset({ offset: y, animated: false })
    }, 0)
  }
  const commitRef = useRef(commitZoom)
  commitRef.current = commitZoom

  // Two fingers anywhere on the page zoom it. While the fingers move the picture is only scaled
  // (cheap); when they lift, the pages are laid out at the new size so they stay sharp.
  const pinch = useMemo(() => {
    let startDist = 0
    let current = 1
    const dist = (t: readonly { pageX: number; pageY: number }[]) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY)
    const finish = () => {
      if (startDist === 0) return
      startDist = 0
      const next = current
      current = 1
      setLive(1)
      commitRef.current(zoomRef.current * next)
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponderCapture: (e) => e.nativeEvent.touches.length >= 2,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const t = e.nativeEvent.touches
        startDist = t.length >= 2 ? Math.max(1, dist(t)) : 0
        current = 1
      },
      onPanResponderMove: (e) => {
        const t = e.nativeEvent.touches
        if (t.length < 2 || startDist === 0) return
        const target = clampZoom(zoomRef.current * (dist(t) / startDist)) / zoomRef.current
        current = target
        setLive(target)
      },
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    })
  }, [])

  const onLayout = (e: LayoutChangeEvent) => {
    view.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }
  }

  const pageWidth = (width - space.lg * 2) * zoom
  const shown = zoom * live

  return (
    <Screen edges={['top', 'bottom']}>
      <Header
        title={name ?? 'Document'}
        onBack={() => router.back()}
        right={
          <View style={styles.actions}>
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
          <View style={styles.flex} onLayout={onLayout} {...pinch.panHandlers}>
            <View style={[styles.flex, { transform: [{ scale: live }] }]}>
              <ScrollView
                ref={hScroll}
                horizontal
                style={styles.flex}
                contentContainerStyle={{ width: pageWidth + space.lg * 2 }}
                nestedScrollEnabled
                scrollEventThrottle={16}
                onScroll={(e) => {
                  offset.current.x = e.nativeEvent.contentOffset.x
                }}
              >
                <FlatList
                  ref={list}
                  data={pages}
                  keyExtractor={(p, i) => `${i}-${p.uri}`}
                  nestedScrollEnabled
                  scrollEventThrottle={16}
                  onScroll={(e) => {
                    offset.current.y = e.nativeEvent.contentOffset.y
                  }}
                  contentContainerStyle={[styles.list, pages.length === 1 && styles.single]}
                  initialNumToRender={2}
                  windowSize={5}
                  renderItem={({ item, index }) => (
                    <View style={styles.pageWrap} accessibilityLabel={`Page ${index + 1} of ${pages.length}`}>
                      <Image source={{ uri: item.uri }} style={{ width: pageWidth, aspectRatio: item.width / item.height }} resizeMode="contain" />
                    </View>
                  )}
                />
              </ScrollView>
            </View>
          </View>
          <View style={styles.zoomBar}>
            <Pressable
              onPress={() => commitZoom(zoom / STEP)}
              disabled={zoom <= MIN_ZOOM}
              style={[styles.zoomBtn, zoom <= MIN_ZOOM && styles.off]}
              accessibilityRole="button"
              accessibilityLabel="Zoom out"
            >
              <Feather name="zoom-out" size={22} color={colors.ink} />
            </Pressable>
            <Text style={styles.zoomText}>{`${pages.length}${done ? '' : '+'} ${pages.length === 1 && done ? 'page' : 'pages'}  ·  ${Math.round(shown * 100)}%`}</Text>
            <Pressable
              onPress={() => commitZoom(zoom * STEP)}
              disabled={zoom >= MAX_ZOOM}
              style={[styles.zoomBtn, zoom >= MAX_ZOOM && styles.off]}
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
  list: { paddingHorizontal: space.lg, paddingVertical: space.sm, gap: space.md },
  // A lone page is centred vertically; taller (zoomed) pages still scroll normally.
  single: { flexGrow: 1, justifyContent: 'center' },
  pageWrap: { backgroundColor: colors.surface, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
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
