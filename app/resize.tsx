import { Feather } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Image, type LayoutChangeEvent, PanResponder, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { Button, Header, Screen } from '@/components/ui'
import { orientedSize } from '@/imaging/marks'
import { MAX_PHOTO_SCALE, MIN_PHOTO_SCALE, PAGE_SIZES, clampPhoto, isCustom, pageSizeRatio, type PageSizeId, type PhotoPlace } from '@/imaging/pageSizes'
import { usePreview } from '@/imaging/usePreview'
import type { EditPage } from '@/pipeline/types'
import { useDraft } from '@/store/draft'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'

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
  const latest = useRef({ photo, sheetW: 1, sheetH: 1 })

  // One finger moves the photo, two fingers pinch it bigger or smaller.
  const stage = useMemo(() => {
    let pinchFrom = 0
    let pinchScale = 1
    let moveFrom = { dx: 0, dy: 0, x: 0, y: 0 }
    const spread = (t: readonly { pageX: number; pageY: number }[]) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY)
    const rebase = (dx: number, dy: number) => {
      moveFrom = { dx, dy, x: latest.current.photo.x, y: latest.current.photo.y }
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        pinchFrom = 0
        rebase(0, 0)
      },
      onPanResponderMove: (e, g) => {
        const t = e.nativeEvent.touches
        const now = latest.current
        if (t.length >= 2) {
          const d = Math.max(1, spread(t))
          if (pinchFrom === 0) {
            pinchFrom = d
            pinchScale = now.photo.scale
          }
          setPhoto(clampPhoto(pinchScale * (d / pinchFrom), now.photo.x, now.photo.y))
          rebase(g.dx, g.dy)
          return
        }
        if (pinchFrom !== 0) {
          pinchFrom = 0
          rebase(g.dx, g.dy)
        }
        setPhoto(clampPhoto(now.photo.scale, moveFrom.x + (g.dx - moveFrom.dx) / now.sheetW, moveFrom.y + (g.dy - moveFrom.dy) / now.sheetH))
      },
    })
  }, [])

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
  latest.current = { photo, sheetW: Math.max(1, sheetW), sheetH: Math.max(1, sheetH) }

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

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Resize pages" onBack={() => router.back()} right={<Button label="Apply" onPress={apply} style={styles.apply} />} />
      <View style={styles.stage} onLayout={onLayout} {...stage.panHandlers}>
        <View style={[styles.sheet, { width: sheetW, height: sheetH }]}>
          {preview.uri ? (
            <Image
              source={{ uri: preview.uri }}
              style={[styles.image, { transform: [{ translateX: photo.x * sheetW }, { translateY: photo.y * sheetH }, { scale: photo.scale }] }]}
              resizeMode="contain"
            />
          ) : (
            <ActivityIndicator color={colors.bar} />
          )}
        </View>
      </View>
      <View style={styles.sizeRow}>
        <Text style={styles.sizeName}>{`Photo ${Math.round(photo.scale * 100)}%`}</Text>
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
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.options} style={styles.optionScroll}>
        {PAGE_SIZES.map((o) => {
          const on = o.id === choice
          const landscape = o.ratio !== null && o.ratio > 1
          return (
            <Pressable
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
            </Pressable>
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
