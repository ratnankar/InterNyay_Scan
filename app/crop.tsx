import { Canvas, Path, Skia } from '@shopify/react-native-skia'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { Alert, Image, LayoutChangeEvent, StyleSheet, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { type SharedValue, useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { LiveMagnifier } from '@/components/LiveMagnifier'
import { Button, Header, Screen } from '@/components/ui'
import { clampQuad, polygonArea, rectQuad, solveHomography, type Quad } from '@/imaging/geometry'
import { detectQuadCached } from '@/imaging/render'
import { useDraft } from '@/store/draft'
import { type Theme, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'

const HANDLE = 34
const LOUPE = 128
const LOUPE_ZOOM = 3
const MANUAL_INSET = 0.07

function insetQuad(width: number, height: number): Quad {
  const dx = width * MANUAL_INSET
  const dy = height * MANUAL_INSET
  return [
    { x: dx, y: dy },
    { x: width - dx, y: dy },
    { x: width - dx, y: height - dy },
    { x: dx, y: height - dy },
  ]
}

type Geometry = { scale: number; ox: number; oy: number }

function Handle({
  index,
  corners,
  geo,
  focus,
  lens,
  width,
  height,
  label,
  onCommit,
}: {
  index: number
  corners: SharedValue<Quad>
  geo: SharedValue<Geometry>
  focus: SharedValue<{ x: number; y: number }>
  lens: SharedValue<number>
  width: number
  height: number
  label: string
  onCommit: (q: Quad) => void
}) {
  const styles = useStyles(makeStyles)
  const fromX = useSharedValue(0)
  const fromY = useSharedValue(0)

  const pan = usePanGesture({
    onActivate: () => {
      'worklet'
      const p = corners.get()[index]
      fromX.set(p.x)
      fromY.set(p.y)
      const g = geo.get()
      focus.set({ x: g.ox + p.x * g.scale, y: g.oy + p.y * g.scale })
      lens.set(1)
      scheduleOnRN(tap)
    },
    onUpdate: (e) => {
      'worklet'
      const g = geo.get()
      const next = corners.get().slice() as Quad
      const p = {
        x: Math.min(width, Math.max(0, fromX.get() + e.translationX / g.scale)),
        y: Math.min(height, Math.max(0, fromY.get() + e.translationY / g.scale)),
      }
      next[index] = p
      corners.set(next)
      focus.set({ x: g.ox + p.x * g.scale, y: g.oy + p.y * g.scale })
    },
    onDeactivate: () => {
      'worklet'
      lens.set(0)
      scheduleOnRN(onCommit, corners.get())
    },
  })

  const style = useAnimatedStyle(() => {
    const g = geo.get()
    const p = corners.get()[index]
    return { transform: [{ translateX: g.ox + p.x * g.scale - HANDLE }, { translateY: g.oy + p.y * g.scale - HANDLE }] }
  })

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[styles.handleHit, style]} accessibilityLabel={label}>
        <View style={styles.handle} />
      </Animated.View>
    </GestureDetector>
  )
}

export default function Crop() {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  const { id, manual } = useLocalSearchParams<{ id: string; manual?: string }>()
  const page = useDraft((s) => s.pages.find((p) => p.id === id))
  const updatePage = useDraft((s) => s.updatePage)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [quad, setQuad] = useState<Quad>(() => (page ? (page.quad ?? (manual === '1' ? insetQuad(page.width, page.height) : rectQuad(page.width, page.height))) : rectQuad(1, 1)))
  const [busy, setBusy] = useState(false)

  const geometry = useMemo<Geometry>(() => {
    if (!page || box.w === 0) return { scale: 1, ox: 0, oy: 0 }
    const scale = Math.min(box.w / page.width, box.h / page.height)
    return { scale, ox: (box.w - page.width * scale) / 2, oy: (box.h - page.height * scale) / 2 }
  }, [page, box])

  const pageW = page?.width ?? 0
  const pageH = page?.height ?? 0
  const commit = (q: Quad) => setQuad(clampQuad(q, pageW, pageH))

  const corners = useSharedValue<Quad>(quad)
  const geo = useSharedValue<Geometry>(geometry)
  const focus = useSharedValue({ x: 0, y: 0 })
  const lens = useSharedValue(0)

  useEffect(() => {
    corners.set(quad)
  }, [quad, corners])

  useEffect(() => {
    geo.set(geometry)
  }, [geometry, geo])

  const outline = useDerivedValue(() => {
    const g = geo.get()
    const q = corners.get()
    const builder = Skia.PathBuilder.Make()
    builder.moveTo(g.ox + q[0].x * g.scale, g.oy + q[0].y * g.scale)
    for (let i = 1; i < 4; i++) builder.lineTo(g.ox + q[i].x * g.scale, g.oy + q[i].y * g.scale)
    builder.close()
    return builder.build()
  })

  // Look for the edges while the screen opens, so Auto has its answer by the time it is pressed.
  const sourceUri = page?.sourceUri
  useEffect(() => {
    if (sourceUri && pageW > 0) void detectQuadCached(sourceUri, { width: pageW, height: pageH }).catch(() => undefined)
  }, [sourceUri, pageW, pageH])

  if (!page) return <Screen>{null}</Screen>

  const auto = async () => {
    setBusy(true)
    try {
      const found = await detectQuadCached(page.sourceUri, { width: page.width, height: page.height })
      if (found) setQuad(clampQuad(found, page.width, page.height))
      else Alert.alert('Edges not found', 'Drag the corners to the edges of the page.')
    } catch {
      Alert.alert('Edges not found', 'Drag the corners to the edges of the page.')
    } finally {
      setBusy(false)
    }
  }

  const apply = () => {
    if (polygonArea(quad) < page.width * page.height * 0.04) {
      Alert.alert('Crop area is too small')
      return
    }
    try {
      solveHomography(rectQuad(100, 100), quad)
    } catch {
      Alert.alert('Crop corners are not valid', 'Move the corners so they form a four-sided shape.')
      return
    }
    updatePage(page.id, { quad })
    router.back()
  }

  const onLayout = (e: LayoutChangeEvent) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Crop" onBack={() => router.back()} />
      <View style={styles.stage} onLayout={onLayout}>
        <Image source={{ uri: page.sourceUri }} style={styles.image} resizeMode="contain" />
        <Canvas style={styles.overlay} pointerEvents="none">
          <Path path={outline} color="rgba(22,56,111,0.14)" style="fill" />
          <Path path={outline} color={colors.bar} style="stroke" strokeWidth={2.5} />
        </Canvas>
        {[0, 1, 2, 3].map((i) => (
          <Handle key={i} index={i} corners={corners} geo={geo} focus={focus} lens={lens} width={page.width} height={page.height} label={`Corner ${i + 1}`} onCommit={commit} />
        ))}
        {box.w > 0 ? (
          <LiveMagnifier
            uri={page.sourceUri}
            shown={{ x: geometry.ox, y: geometry.oy, w: page.width * geometry.scale, h: page.height * geometry.scale }}
            focus={focus}
            visible={lens}
            diameter={LOUPE}
            magnification={LOUPE_ZOOM}
            box={box}
          />
        ) : null}
      </View>
      <View style={styles.actions}>
        <Button label="Auto" icon="maximize" variant="secondary" loading={busy} onPress={() => void auto()} style={styles.flex} />
        <Button label="Reset" variant="secondary" onPress={() => setQuad(rectQuad(page.width, page.height))} style={styles.flex} />
        <Button label="Apply" onPress={apply} style={styles.flex} />
      </View>
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  stage: { flex: 1, margin: space.lg, backgroundColor: colors.stage, borderRadius: 12 },
  image: StyleSheet.absoluteFill,
  overlay: StyleSheet.absoluteFill,
  handleHit: { position: 'absolute', left: 0, top: 0, width: HANDLE * 2, height: HANDLE * 2, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.white, borderWidth: 3, borderColor: colors.bar },
  actions: { flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.lg },
  flex: { flex: 1 },
})
