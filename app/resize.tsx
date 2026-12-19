import { Feather } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, type LayoutChangeEvent, ScrollView, StyleSheet, Switch, Text, type TextStyle, View } from 'react-native'
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler'
import Animated, { type SharedValue, useAnimatedReaction, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { PressScale } from '@/components/PressScale'
import { Button, Header, Screen } from '@/components/ui'
import { orientedSize } from '@/imaging/marks'
import { MAX_PHOTO_SCALE, MIN_PHOTO_SCALE, PAGE_SIZES, clampPhoto, isCustom, pageSizeRatio, type PageSizeId, type PhotoPlace } from '@/imaging/pageSizes'
import { usePreview } from '@/imaging/usePreview'
import type { EditPage } from '@/pipeline/types'
import { useDraft } from '@/store/draft'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'

function clampScale(v: number) {
  'worklet'
  return Math.min(MAX_PHOTO_SCALE, Math.max(MIN_PHOTO_SCALE, Number.isFinite(v) ? v : 1))
}

function clampOffset(v: number) {
  'worklet'
  return Math.min(0.5, Math.max(-0.5, Number.isFinite(v) ? v : 0))
}

function ScaleLabel({ scale, initial, style }: { scale: SharedValue<number>; initial: number; style: TextStyle }) {
  const [percent, setPercent] = useState(Math.round(initial * 100))
  useAnimatedReaction(
    () => Math.round(scale.get() * 100),
    (now, before) => {
      if (now !== before) scheduleOnRN(setPercent, now)
    },
  )
  return <Text style={style}>{`Photo ${percent}%`}</Text>
}

export default function Resize() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { id } = useLocalSearchParams<{ id: string }>()
  const page = useDraft((s) => s.pages.find((p) => p.id === id))
  const count = useDraft((s) => s.pages.length)
  // The paper is one of the standard sizes. Fingers change the photo on it, not the paper.
  const [choice, setChoice] = useState<PageSizeId>(page && !isCustom(page.pageSize) ? page.pageSize : 'auto')
  const [photo, setPhoto] = useState<PhotoPlace>(clampPhoto(page?.photoScale ?? 1, page?.photoX ?? 0, page?.photoY ?? 0))
  const [applyAll, setApplyAll] = useState(false)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const scale = useSharedValue(photo.scale)
  const offsetX = useSharedValue(photo.x)
  const offsetY = useSharedValue(photo.y)
  const sheetWidth = useSharedValue(1)
  const sheetHeight = useSharedValue(1)
  const fromX = useSharedValue(0)
  const fromY = useSharedValue(0)
  const fromScale = useSharedValue(1)

  useEffect(() => {
    scale.set(photo.scale)
    offsetX.set(photo.x)
    offsetY.set(photo.y)
  }, [photo, scale, offsetX, offsetY])

  const pan = usePanGesture({
    onActivate: () => {
      'worklet'
      fromX.set(offsetX.get())
      fromY.set(offsetY.get())
    },
    onUpdate: (e) => {
      'worklet'
      offsetX.set(clampOffset(fromX.get() + e.translationX / sheetWidth.get()))
      offsetY.set(clampOffset(fromY.get() + e.translationY / sheetHeight.get()))
    },
    onDeactivate: () => {
      'worklet'
      scheduleOnRN(setPhoto, { scale: scale.get(), x: offsetX.get(), y: offsetY.get() })
    },
  })

  const pinch = usePinchGesture({
    onActivate: () => {
      'worklet'
      fromScale.set(scale.get())
    },
    onUpdate: (e) => {
      'worklet'
      scale.set(clampScale(fromScale.get() * e.scale))
    },
    onDeactivate: () => {
      'worklet'
      scheduleOnRN(setPhoto, { scale: scale.get(), x: offsetX.get(), y: offsetY.get() })
    },
  })

  const stage = useSimultaneousGestures(pan, pinch)

  const photoStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offsetX.get() * sheetWidth.get() }, { translateY: offsetY.get() * sheetHeight.get() }, { scale: scale.get() }],
  }))

  // The picture shown here is the page as it comes out of the editor, drawn to fit the paper.
  const plain: EditPage | undefined = useMemo(
    () => (page ? { ...page, pageSize: 'auto', photoScale: 1, photoX: 0, photoY: 0 } : undefined),
    [page],
  )
  const preview = usePreview(plain, 1000, 40, 'resize')

  useEffect(() => {
    if (!page) router.back()
  }, [page])

  if (!page) return <Screen>{null}</Screen>

  const content = orientedSize(page)
  const ratio = pageSizeRatio(choice) ?? content.width / content.height
  const maxW = Math.max(0, box.w - space.xl * 2)
  const maxH = Math.max(0, box.h - space.xl * 2)
  const sheetW = Math.min(maxW, maxH * ratio)
  const sheetH = sheetW / ratio

  const reset = () => {
    tap()
    setPhoto(clampPhoto(1, 0, 0))
  }

  const apply = () => {
    const change = { pageSize: choice, photoScale: photo.scale, photoX: photo.x, photoY: photo.y }
    if (applyAll) useDraft.getState().applyToAll(change)
    else useDraft.getState().updatePage(page.id, change)
    router.back()
  }

  const onLayout = (e: LayoutChangeEvent) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })

  const onSheetLayout = (e: LayoutChangeEvent) => {
    sheetWidth.set(Math.max(1, e.nativeEvent.layout.width))
    sheetHeight.set(Math.max(1, e.nativeEvent.layout.height))
  }

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Resize pages" onBack={() => router.back()} right={<Button label="Apply" onPress={apply} style={styles.apply} />} />
      <GestureDetector gesture={stage}>
        <View style={styles.stage} onLayout={onLayout}>
          <View style={[styles.sheet, { width: sheetW, height: sheetH }]} onLayout={onSheetLayout}>
            {preview.uri ? <Animated.Image source={{ uri: preview.uri }} style={[styles.image, photoStyle]} resizeMode="contain" /> : <ActivityIndicator color={colors.bar} />}
          </View>
        </View>
      </GestureDetector>
      <View style={styles.sizeRow}>
        <ScaleLabel scale={scale} initial={photo.scale} style={styles.sizeName} />
        <Slider
          style={styles.slider}
          minimumValue={MIN_PHOTO_SCALE}
          maximumValue={MAX_PHOTO_SCALE}
          value={photo.scale}
          minimumTrackTintColor={colors.bar}
          maximumTrackTintColor={colors.line}
          thumbTintColor={colors.bar}
          onValueChange={(v) => setPhoto((p) => (Math.abs(p.scale - v) < 0.0005 ? p : clampPhoto(v, p.x, p.y)))}
          accessibilityLabel="Photo size"
        />
        <Button label="Reset" variant="secondary" onPress={reset} style={styles.reset} />
      </View>
      <Text style={[type.small, styles.note]}>
        Pinch with two fingers to make the photo bigger or smaller, and drag with one finger to move it on the paper.
      </Text>
      {count > 1 ? (
        <View style={styles.applyAll}>
          <Text style={[type.small, styles.applyText]}>{`Apply to all ${count} pages`}</Text>
          <Switch value={applyAll} onValueChange={setApplyAll} trackColor={{ true: colors.bar }} accessibilityLabel="Apply to all pages" />
        </View>
      ) : null}
      <ScrollView showsVerticalScrollIndicator={false} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.options} style={styles.optionScroll}>
        {PAGE_SIZES.map((o) => {
          const on = o.id === choice
          const landscape = o.ratio !== null && o.ratio > 1
          return (
            <PressScale
              key={o.id}
              onPress={() => {
                tap()
                setChoice(o.id)
              }}
              accessibilityRole="button"
              accessibilityLabel={o.label}
              accessibilityState={{ selected: on }}
              style={[styles.option, on && styles.optionOn]}
            >
              <Feather name={o.id === 'auto' ? 'maximize' : 'file'} size={26} color={on ? colors.accent : colors.inkSoft} style={landscape ? styles.rotated : undefined} />
              <Text style={[styles.optionLabel, on && styles.optionLabelOn]} numberOfLines={2}>
                {o.label}
              </Text>
            </PressScale>
          )
        })}
      </ScrollView>
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  apply: { minHeight: 40, paddingHorizontal: space.lg },
  stage: { flex: 1, marginHorizontal: space.lg, borderRadius: radius.md, backgroundColor: colors.stage, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  sheet: { backgroundColor: colors.white, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', shadowColor: '#14202E', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3 },
  image: { width: '100%', height: '100%' },
  note: { paddingHorizontal: space.lg, paddingTop: space.md },
  applyAll: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingTop: space.xs },
  applyText: { flex: 1 },
  optionScroll: { flexGrow: 0 },
  options: { gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md },
  option: { width: 92, minHeight: 84, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 6, borderWidth: 2, borderColor: 'transparent' },
  optionOn: { backgroundColor: colors.barTint, borderColor: colors.bar },
  optionLabel: { fontFamily: fonts.sansMedium, fontSize: 12, textAlign: 'center', color: colors.inkSoft },
  optionLabelOn: { color: colors.accent },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm },
  sizeName: { width: 92, fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft, fontVariant: ['tabular-nums'] },
  slider: { flex: 1, height: 36 },
  reset: { minHeight: 36, paddingHorizontal: space.md },
  rotated: { transform: [{ rotate: '90deg' }] },
})
