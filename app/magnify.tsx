import Slider from '@react-native-community/slider'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Image, type LayoutChangeEvent, type NativeTouchEvent, PanResponder, StyleSheet, Text, View } from 'react-native'
import { FocusRing, Magnifier } from '@/components/Magnifier'
import { Button, Header, Screen } from '@/components/ui'
import {
  HOME,
  clampToRect,
  fillView,
  fitRect,
  fromUnit,
  lensRegion,
  pinchView,
  toUnit,
  touchCenter,
  touchDistance,
  viewRect,
  type Point,
  type Size,
  type View as PageView,
} from '@/imaging/magnify'
import { orientedSize } from '@/imaging/marks'
import { usePreview } from '@/imaging/usePreview'
import type { EditPage } from '@/pipeline/types'
import { useDraft } from '@/store/draft'
import { colors, fonts, radius, space, type } from '@/theme'

type Mode = 'idle' | 'lens' | 'pinch'

const point = (t: NativeTouchEvent): Point => ({ x: t.locationX, y: t.locationY })

function SliderRow({ label, value, min, max, shown, onChange }: { label: string; value: number; min: number; max: number; shown: string; onChange: (v: number) => void }) {
  return (
    <View style={styles.sliderRow}>
      <Text style={styles.sliderName}>{label}</Text>
      <Slider
        style={styles.slider}
        minimumValue={min}
        maximumValue={max}
        value={value}
        minimumTrackTintColor={colors.bar}
        maximumTrackTintColor={colors.line}
        thumbTintColor={colors.bar}
        onValueChange={onChange}
        accessibilityLabel={label}
      />
      <Text style={styles.sliderValue}>{shown}</Text>
    </View>
  )
}

export default function Magnify() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const page = useDraft((s) => s.pages.find((p) => p.id === id))
  const plain: EditPage | undefined = useMemo(() => (page ? { ...page, pageSize: 'auto' } : undefined), [page])
  const preview = usePreview(plain, 1800, 40, 'magnify')

  const [box, setBox] = useState<Size>({ w: 0, h: 0 })
  const [view, setView] = useState<PageView>(HOME)
  const [lens, setLens] = useState<{ on: boolean; unit: Point }>({ on: false, unit: { x: 0.5, y: 0.5 } })
  const [diameter, setDiameter] = useState(170)
  const [magnification, setMagnification] = useState(3)

  const content = page ? orientedSize(page) : { width: 1, height: 1 }
  const base = useMemo(() => fitRect(box, { w: content.width, h: content.height }), [box, content.width, content.height])

  const latest = useRef({ view, base, box })
  latest.current = { view, base, box }
  const gesture = useRef<{ mode: Mode; view: PageView; anchor: Point; span: number }>({ mode: 'idle', view: HOME, anchor: { x: 0, y: 0 }, span: 1 })

  const responder = useMemo(() => {
    const sync = (touches: readonly NativeTouchEvent[]) => {
      const g = gesture.current
      const now = latest.current
      if (touches.length >= 2) {
        const a = point(touches[0])
        const b = point(touches[1])
        if (g.mode !== 'pinch') {
          g.mode = 'pinch'
          g.view = now.view
          g.anchor = touchCenter(a, b)
          g.span = Math.max(1, touchDistance(a, b))
          return
        }
        setView(pinchView(g.view, now.base, now.box, g.anchor, touchCenter(a, b), touchDistance(a, b) / g.span))
        return
      }
      if (g.mode === 'pinch' || touches.length === 0) return
      g.mode = 'lens'
      const rect = viewRect(now.base, now.view)
      setLens({ on: true, unit: toUnit(clampToRect(point(touches[0]), rect), rect) })
    }
    const finish = () => {
      gesture.current.mode = 'idle'
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => sync(e.nativeEvent.touches),
      onPanResponderStart: (e) => sync(e.nativeEvent.touches),
      onPanResponderMove: (e) => sync(e.nativeEvent.touches),
      onPanResponderRelease: finish,
      onPanResponderTerminate: finish,
    })
  }, [])

  useEffect(() => {
    if (!page) router.back()
  }, [page])

  if (!page) return <Screen>{null}</Screen>

  const shown = viewRect(base, view)
  const focus = fromUnit(lens.unit, shown)

  const fit = () => setView(HOME)

  const enlarge = () => {
    if (!lens.on) return
    const target = fillView(view, base, box, focus, lensRegion(shown, diameter, magnification))
    setView(target)
    setLens((l) => ({ ...l, on: false }))
  }

  const toggle = () => setLens((l) => ({ ...l, on: !l.on }))

  const onLayout = (e: LayoutChangeEvent) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })

  const zoomed = view.s > 1.001

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Magnify" onBack={() => router.back()} />

      <View style={styles.stage} onLayout={onLayout} {...responder.panHandlers}>
        <View style={styles.layer} pointerEvents="none">
          {preview.uri ? (
            <Image
              source={{ uri: preview.uri }}
              resizeMode="contain"
              resizeMethod="scale"
              fadeDuration={0}
              style={[
                styles.page,
                { left: base.x, top: base.y, width: base.w, height: base.h },
                { transform: [{ translateX: view.ox }, { translateY: view.oy }, { scale: view.s }] },
              ]}
            />
          ) : (
            <ActivityIndicator color={colors.bar} style={styles.loader} />
          )}
        </View>

        {preview.uri && lens.on ? (
          <View style={styles.layer} pointerEvents="none">
            <FocusRing point={focus} />
            <Magnifier uri={preview.uri} shown={shown} focus={focus} diameter={diameter} magnification={magnification} box={box} />
          </View>
        ) : null}

        <View style={styles.badge} pointerEvents="none">
          <Text style={styles.badgeText}>{`${Math.round(view.s * 100)}%`}</Text>
        </View>
      </View>

      <View style={styles.panel}>
        <Text style={type.small}>
          {lens.on ? 'Drag to move the circle. Pinch with two fingers to resize the page.' : 'Touch the page to magnify that spot in a circle. Pinch with two fingers to resize the page.'}
        </Text>
        <View style={styles.row}>
          <Button label="Fit page" icon="minimize" variant="secondary" onPress={fit} disabled={!zoomed} style={styles.flex} />
          <Button label="Fill page" icon="maximize" variant="secondary" onPress={enlarge} disabled={!lens.on} style={styles.flex} />
          <Button label={lens.on ? 'Hide circle' : 'Show circle'} icon={lens.on ? 'eye-off' : 'eye'} variant="secondary" onPress={toggle} style={styles.flex} />
        </View>
        <SliderRow label="Zoom" value={magnification} min={1.5} max={6} shown={`${magnification.toFixed(1)}×`} onChange={setMagnification} />
        <SliderRow label="Circle size" value={diameter} min={100} max={260} shown={`${Math.round(diameter)}`} onChange={setDiameter} />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stage: { flex: 1, marginHorizontal: space.lg, borderRadius: radius.md, backgroundColor: '#E7EBEF', overflow: 'hidden' },
  layer: { ...StyleSheet.absoluteFill },
  page: { position: 'absolute', backgroundColor: colors.white },
  loader: { flex: 1 },
  badge: { position: 'absolute', top: space.sm, left: space.sm, paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: 'rgba(20,32,46,0.65)' },
  badgeText: { fontFamily: fonts.sansMedium, fontSize: 12, color: colors.white },
  panel: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, gap: space.sm },
  row: { flexDirection: 'row', gap: space.sm },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sliderName: { width: 82, fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  slider: { flex: 1, height: 36 },
  sliderValue: { width: 44, textAlign: 'right', fontFamily: fonts.sansMedium, fontSize: 13, color: colors.ink },
})
