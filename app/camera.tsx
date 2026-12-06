import { Feather } from '@expo/vector-icons'
import { Canvas, Circle, Group } from '@shopify/react-native-skia'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { File } from 'expo-file-system'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useFrameCallback, useDerivedValue, useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button } from '@/components/ui'
import { MAX_PAGES } from '@/constants'
import { type Quad } from '@/imaging/geometry'
import { normalizeQuad, quadShift, quadToView, uprightQuad } from '@/imaging/live'
import { detectLive } from '@/imaging/render'
import { importFromGallery, pageFromPhoto, type CropRect } from '@/pipeline/importPages'
import type { EditPage } from '@/pipeline/types'
import { useDraft } from '@/store/draft'
import { fonts, radius, space } from '@/theme'
import { success, tap, warn } from '@/utils/haptics'

type Mode = 'auto' | 'manual' | 'id'

const WHITE = '#FFFFFF'
const INK = '#0A1628'
const GOLD = '#D8B856'
const SHADE = 'rgba(255,255,255,0.16)'
const FOUND = '#4CD07D'
const POINT_RING = 13
const POINT_DOT = 6
const GLIDE_MS = 85
const CARD_RATIO = 85.6 / 53.98
const GUIDE_WIDTH = 0.9
const TOP_BAR = 52
const CONTROLS_MIN = 214

const MODES: { id: Mode; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'manual', label: 'Manual' },
  { id: 'id', label: 'ID card' },
]

const HINTS: Record<Mode, string> = {
  auto: 'Looking for the page edges…',
  manual: 'You will set the corners after you capture',
  id: '',
}

function cropFor(photoW: number, photoH: number, viewW: number, viewH: number, guide: { x: number; y: number; w: number; h: number }): CropRect {
  const scale = Math.max(viewW / photoW, viewH / photoH)
  const offsetX = (photoW * scale - viewW) / 2
  const offsetY = (photoH * scale - viewH) / 2
  const originX = Math.max(0, Math.round((guide.x + offsetX) / scale))
  const originY = Math.max(0, Math.round((guide.y + offsetY) / scale))
  const width = Math.min(photoW - originX, Math.round(guide.w / scale))
  const height = Math.min(photoH - originY, Math.round(guide.h / scale))
  return { originX, originY, width: Math.max(1, width), height: Math.max(1, height) }
}

export default function Camera() {
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const [permission, requestPermission] = useCameraPermissions()
  const cameraRef = useRef<CameraView>(null)
  const { append } = useLocalSearchParams<{ append?: string }>()
  const added = useRef<string[]>([])
  const [mode, setMode] = useState<Mode>('auto')
  const [torch, setTorch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [count, setCount] = useState(0)
  const pageCount = useDraft((s) => s.pages.length)
  const [ready, setReady] = useState(false)
  const [found, setFound] = useState(false)
  const [steady, setSteady] = useState(false)
  const busyRef = useRef(false)
  busyRef.current = busy
  const onScreen = useRef(true)
  const shot = useRef<Promise<unknown> | null>(null)

  const previewHeight = Math.min(Math.round((width * 4) / 3), height - insets.top - insets.bottom - TOP_BAR - CONTROLS_MIN)

  const guide = useMemo(() => {
    const w = width * GUIDE_WIDTH
    const h = w / CARD_RATIO
    return { x: (width - w) / 2, y: (previewHeight - h) / 2, w, h }
  }, [width, previewHeight])

  const dynamic = useMemo(
    () =>
      StyleSheet.create({
        top: { paddingTop: insets.top },
        preview: { width, height: previewHeight },
        guideLabel: { top: Math.max(space.sm, guide.y - 40) },
        controls: { paddingBottom: Math.max(insets.bottom, space.md) },
      }),
    [insets.top, insets.bottom, width, previewHeight, guide],
  )

  // Auto mode: small stills of the view are searched for the page again and again. Only the four
  // corner points are drawn. Each new result is just a target; the points are eased towards it on
  // the UI thread every frame, so they glide instead of jumping from result to result.
  const target = useSharedValue<number[]>([0, 0, 0, 0, 0, 0, 0, 0])
  const current = useSharedValue<number[]>([0, 0, 0, 0, 0, 0, 0, 0])
  const wanted = useSharedValue(0)
  const locked = useSharedValue(0)
  const fade = useSharedValue(0)

  useFrameCallback((info) => {
    'worklet'
    const dt = Math.min(64, info.timeSincePreviousFrame ?? 16)
    const k = 1 - Math.exp(-dt / GLIDE_MS)
    const next = current.value.slice()
    let moved = false
    for (let i = 0; i < 8; i++) {
      const d = target.value[i] - next[i]
      if (Math.abs(d) > 0.05) {
        next[i] += d * k
        moved = true
      }
    }
    if (moved) current.value = next
    const f = fade.value + (wanted.value - fade.value) * (1 - Math.exp(-dt / 110))
    fade.value = Math.abs(wanted.value - f) < 0.01 ? wanted.value : f
  })

  const ringColor = useDerivedValue(() => (locked.value > 0.5 ? FOUND : GOLD))
  const p0x = useDerivedValue(() => current.value[0])
  const p0y = useDerivedValue(() => current.value[1])
  const p1x = useDerivedValue(() => current.value[2])
  const p1y = useDerivedValue(() => current.value[3])
  const p2x = useDerivedValue(() => current.value[4])
  const p2y = useDerivedValue(() => current.value[5])
  const p3x = useDerivedValue(() => current.value[6])
  const p3y = useDerivedValue(() => current.value[7])
  const pointXs = [p0x, p1x, p2x, p3x]
  const pointYs = [p0y, p1y, p2y, p3y]

  useEffect(() => {
    const aim = (q: Quad | null, jump: boolean) => {
      if (!q) {
        wanted.value = 0
        return
      }
      const flat = [q[0].x, q[0].y, q[1].x, q[1].y, q[2].x, q[2].y, q[3].x, q[3].y]
      target.value = flat
      if (jump || fade.value < 0.05) current.value = flat
      wanted.value = 1
    }

    if (mode !== 'auto' || !ready || !permission?.granted) {
      aim(null, false)
      setFound(false)
      setSteady(false)
      locked.value = 0
      return
    }
    let alive = true
    void (async () => {
      let misses = 0
      let stable = 0
      let last: Quad | null = null
      let shownQuad: Quad | null = null
      let pending: Quad | null = null
      while (alive) {
        if (busyRef.current || !onScreen.current || !cameraRef.current) {
          await new Promise((r) => setTimeout(r, 200))
          continue
        }
        try {
          const taking = cameraRef.current.takePictureAsync({ quality: 0.1, skipProcessing: true, shutterSound: false, exif: false })
          shot.current = taking.catch(() => null)
          const still = await taking
          const seen = alive && !busyRef.current ? await detectLive(still.uri) : null
          try {
            const f = new File(still.uri)
            if (f.exists) f.delete()
          } catch {
            // Temporary file already gone.
          }
          if (!alive) break
          if (seen?.quad) {
            // A still that arrives on its side is turned upright first.
            const sideways = seen.width > seen.height && previewHeight > width
            let unit = normalizeQuad(seen.quad, seen.width, seen.height)
            if (sideways) unit = uprightQuad(unit)
            const view = quadToView(unit, sideways ? seen.height : seen.width, sideways ? seen.width : seen.height, width, previewHeight)
            misses = 0
            // A big jump is believed only when the next look agrees with it; a single odd result is ignored.
            const far = shownQuad !== null && quadShift(shownQuad, view) > width * 0.3
            if (far && !(pending && quadShift(pending, view) < width * 0.08)) {
              pending = view
            } else {
              pending = null
              // Tiny changes are noise: hold the points still instead of trembling.
              const tiny = shownQuad !== null && quadShift(shownQuad, view) < width * 0.006
              if (!tiny) {
                shownQuad = view
                aim(view, far)
              }
              stable = last && quadShift(last, view) < width * 0.025 ? stable + 1 : 0
              last = view
              const isSteady = stable >= 2
              setSteady(isSteady)
              locked.value = isSteady ? 1 : 0
              setFound(true)
            }
          } else if (seen && ++misses >= 4) {
            last = null
            shownQuad = null
            pending = null
            stable = 0
            setSteady(false)
            setFound(false)
            locked.value = 0
            aim(null, false)
          }
        } catch {
          // A missed look is fine; try again.
        }
        await new Promise((r) => setTimeout(r, 30))
      }
    })()
    return () => {
      alive = false
    }
  }, [mode, ready, permission?.granted, width, previewHeight, target, current, wanted, locked, fade])

  const register = useCallback((pages: EditPage[]) => {
    if (pages.length === 0) return
    useDraft.getState().addPages(pages)
    added.current.push(...pages.map((p) => p.id))
    setCount(added.current.length)
  }, [])

  const room = () => MAX_PAGES - useDraft.getState().pages.length

  const finish = useCallback(() => {
    const draft = useDraft.getState()
    if (draft.pages.length === 0) {
      router.back()
      return
    }
    if (append === '1') {
      const first = added.current[0]
      if (first) draft.select(first)
      router.back()
      return
    }
    router.replace('/edit')
  }, [append])

  const close = useCallback(() => {
    if (added.current.length === 0) {
      router.back()
      return
    }
    Alert.alert('Discard captured pages?', `${added.current.length} ${added.current.length === 1 ? 'page' : 'pages'} will be removed.`, [
      { text: 'Keep scanning', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          const { removePage } = useDraft.getState()
          added.current.forEach((id) => removePage(id))
          added.current = []
          router.back()
        },
      },
    ])
  }, [])

  useFocusEffect(
    useCallback(() => {
      onScreen.current = true
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        close()
        return true
      })
      return () => {
        onScreen.current = false
        sub.remove()
      }
    }, [close]),
  )

  const capture = async () => {
    if (busy || !cameraRef.current) return
    if (room() <= 0) {
      Alert.alert('Page limit reached', `A scan can have up to ${MAX_PAGES} pages.`)
      return
    }
    tap()
    busyRef.current = true
    setBusy(true)
    try {
      await shot.current
      const photo = await cameraRef.current.takePictureAsync({ quality: 1, exif: false })
      const crop = mode === 'id' ? cropFor(photo.width, photo.height, width, previewHeight, guide) : null
      const page = await pageFromPhoto(photo.uri, useDraft.getState().sessionId, crop, mode === 'auto')
      register([page])
      if (mode === 'manual') router.push({ pathname: '/crop', params: { id: page.id, manual: '1' } })
      success()
    } catch (e) {
      warn()
      Alert.alert('Could not capture', e instanceof Error && e.message.length > 0 ? e.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const addPhotos = async () => {
    if (busy) return
    const available = room()
    if (available <= 0) {
      Alert.alert('Page limit reached', `A scan can have up to ${MAX_PAGES} pages.`)
      return
    }
    tap()
    setBusy(true)
    try {
      register(await importFromGallery(useDraft.getState().sessionId, available))
    } catch (e) {
      Alert.alert('Could not add photos', e instanceof Error && e.message.length > 0 ? e.message : 'Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const pick = (next: Mode) => {
    if (next === mode) return
    tap()
    setMode(next)
  }

  if (!permission) return <View style={styles.root} />

  if (!permission.granted) {
    return (
      <View style={[styles.root, styles.center, dynamic.top]}>
        <StatusBar style="light" />
        <Feather name="camera-off" size={40} color={WHITE} />
        <Text style={styles.permissionText}>
          {permission.canAskAgain ? 'Allow camera access to scan documents.' : 'Camera access is off. Turn it on for InterNyay Scan in your phone settings.'}
        </Text>
        <View style={styles.permissionActions}>
          {permission.canAskAgain ? <Button label="Allow camera" icon="camera" onPress={() => void requestPermission()} /> : null}
          <Button label="Add photos" icon="image" variant="secondary" onPress={() => void addPhotos()} loading={busy} />
          <Button label={added.current.length > 0 ? 'Done' : 'Close'} variant="ghost" onPress={added.current.length > 0 ? finish : close} />
        </View>
      </View>
    )
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <View style={[styles.topBar, dynamic.top]}>
        <Pressable onPress={close} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Close camera">
          <Feather name="x" size={26} color={WHITE} />
        </Pressable>
        <Pressable
          onPress={() => {
            tap()
            setTorch((t) => !t)
          }}
          style={[styles.iconBtn, torch && styles.iconBtnOn]}
          accessibilityRole="button"
          accessibilityLabel={torch ? 'Turn light off' : 'Turn light on'}
          accessibilityState={{ selected: torch }}
        >
          <Feather name="zap" size={22} color={torch ? INK : WHITE} />
        </Pressable>
      </View>

      <View style={[styles.preview, dynamic.preview]}>
        <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" enableTorch={torch} autofocus="on" ratio="4:3" animateShutter={mode !== 'auto'} onCameraReady={() => setReady(true)} />
        {mode === 'id' ? (
          <>
            <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
              {[
                [guide.x, guide.y],
                [guide.x + guide.w, guide.y],
                [guide.x + guide.w, guide.y + guide.h],
                [guide.x, guide.y + guide.h],
              ].map(([x, y], i) => (
                <Group key={i}>
                  <Circle cx={x} cy={y} r={POINT_RING} color="rgba(0,0,0,0.35)" />
                  <Circle cx={x} cy={y} r={POINT_RING} color={GOLD} style="stroke" strokeWidth={2.5} />
                  <Circle cx={x} cy={y} r={POINT_DOT} color={GOLD} />
                </Group>
              ))}
            </Canvas>
            <View style={[styles.guideLabel, dynamic.guideLabel]}>
              <Text style={styles.guideText}>ID card</Text>
            </View>
          </>
        ) : null}
        {mode === 'auto' ? (
          <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
            <Group opacity={fade}>
              {pointXs.map((cx, i) => (
                <Group key={i}>
                  <Circle cx={cx} cy={pointYs[i]} r={POINT_RING} color="rgba(0,0,0,0.35)" />
                  <Circle cx={cx} cy={pointYs[i]} r={POINT_RING} color={ringColor} style="stroke" strokeWidth={2.5} />
                  <Circle cx={cx} cy={pointYs[i]} r={POINT_DOT} color={ringColor} />
                </Group>
              ))}
            </Group>
          </Canvas>
        ) : null}
        {mode !== 'id' ? (
          <View style={styles.hint}>
            <Text style={styles.guideText}>{mode === 'auto' ? (found ? (steady ? 'Page found. Tap to capture' : 'Hold steady…') : HINTS.auto) : HINTS[mode]}</Text>
          </View>
        ) : null}
        {busy ? (
          <View style={styles.busy}>
            <ActivityIndicator color={WHITE} size="large" />
          </View>
        ) : null}
      </View>

      <View style={[styles.controls, dynamic.controls]}>
        <View style={styles.modes}>
          {MODES.map((m) => (
            <Pressable
              key={m.id}
              onPress={() => pick(m.id)}
              style={[styles.mode, mode === m.id && styles.modeOn]}
              accessibilityRole="button"
              accessibilityLabel={m.label}
              accessibilityState={{ selected: mode === m.id }}
            >
              <Text style={[styles.modeText, mode === m.id && styles.modeTextOn]}>{m.label}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.row}>
          <Pressable onPress={() => void addPhotos()} disabled={busy} style={styles.side} accessibilityRole="button" accessibilityLabel="Add photos from gallery">
            <View style={styles.sideIcon}>
              <Feather name="image" size={22} color={WHITE} />
            </View>
            <Text style={styles.sideText}>Add photo</Text>
          </Pressable>

          <Pressable
            onPress={() => void capture()}
            disabled={busy}
            style={({ pressed }) => [styles.shutter, pressed && styles.shutterPressed]}
            accessibilityRole="button"
            accessibilityLabel="Take picture"
          >
            <View style={styles.shutterInner} />
          </Pressable>

          <Pressable onPress={finish} disabled={busy || pageCount === 0} style={[styles.side, pageCount === 0 && styles.disabled]} accessibilityRole="button" accessibilityLabel="Done">
            <View style={[styles.sideIcon, styles.doneIcon]}>
              <Feather name="check" size={22} color={INK} />
              {count > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{count}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.sideText}>Done</Text>
          </Pressable>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  center: { alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg },
  permissionText: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 22, color: WHITE, textAlign: 'center' },
  permissionActions: { alignSelf: 'stretch', gap: space.md },
  topBar: { minHeight: TOP_BAR, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: SHADE },
  iconBtnOn: { backgroundColor: GOLD },
  preview: { overflow: 'hidden', backgroundColor: '#000000' },
  guideLabel: { position: 'absolute', pointerEvents: 'none', left: 0, right: 0, alignItems: 'center' },
  guideText: { fontFamily: fonts.sansSemi, fontSize: 14, color: WHITE, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: space.md, paddingVertical: space.xs + 2, borderRadius: radius.pill, overflow: 'hidden' },
  hint: { position: 'absolute', pointerEvents: 'none', left: 0, right: 0, bottom: space.md, alignItems: 'center' },
  busy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  controls: { flex: 1, justifyContent: 'space-evenly', paddingTop: space.sm },
  modes: { alignSelf: 'center', flexDirection: 'row', backgroundColor: SHADE, borderRadius: radius.pill, padding: 3 },
  mode: { minHeight: 36, paddingHorizontal: space.lg, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  modeOn: { backgroundColor: GOLD },
  modeText: { fontFamily: fonts.sansMedium, fontSize: 14, color: WHITE },
  modeTextOn: { color: INK },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xl },
  side: { width: 72, alignItems: 'center', gap: 6 },
  sideIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: SHADE },
  doneIcon: { backgroundColor: GOLD },
  sideText: { fontFamily: fonts.sansMedium, fontSize: 12, color: WHITE },
  disabled: { opacity: 0.4 },
  badge: { position: 'absolute', top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, backgroundColor: INK, borderWidth: 1.5, borderColor: GOLD, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { fontFamily: fonts.sansSemi, fontSize: 11, color: WHITE },
  shutter: { width: 74, height: 74, borderRadius: 37, borderWidth: 4, borderColor: WHITE, alignItems: 'center', justifyContent: 'center' },
  shutterPressed: { opacity: 0.7 },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: WHITE },
})
