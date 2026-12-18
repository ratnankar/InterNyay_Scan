import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import { Canvas, Circle, Group, Path } from '@shopify/react-native-skia'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useFrameCallback, useDerivedValue, useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Camera as VisionCamera, CommonResolutions, useCameraDevice, useCameraPermission, useFrameOutput, usePhotoOutput, type CameraRef, type Frame } from 'react-native-vision-camera'
import { scheduleOnRN } from 'react-native-worklets'
import { Button } from '@/components/ui'
import { MAX_PAGES } from '@/constants'
import { type Quad, shareUnderBox } from '@/imaging/geometry'
import { type LumaLook, colorFor, fineFactor, fineLuma, flatToQuad, lookAtLuma, nativeLuma, readChroma } from '@/imaging/frames'
import { quadToView } from '@/imaging/live'
import { createLiveTracker } from '@/imaging/liveTracker'
import { type MlDetector, loadDocModel } from '@/imaging/mlDetect'
import { lookNative, nativeAvailable } from '@/imaging/nativeDetect'
import { importFromGallery, pageFromPhoto } from '@/pipeline/importPages'
import { idSheetPage } from '@/pipeline/idSheet'
import { CARDS_PER_SHEET } from '@/imaging/idSheet'
import type { EditPage } from '@/pipeline/types'
import { useDraft } from '@/store/draft'
import { fonts, radius, space, useTheme } from '@/theme'
import { success, tap, warn } from '@/utils/haptics'

type Mode = 'auto' | 'manual' | 'id'

const WHITE = '#FFFFFF'
const INK = '#0A1628'
const GOLD = '#D8B856'
const SHADE = 'rgba(255,255,255,0.16)'
// The same box as on the Crop screen: tinted area, outline and round corner handles.
const BOX_FILL = 'rgba(22,56,111,0.14)'
const STEADY_GAP = 260
const BOX_STROKE = 2.5
const HANDLE_RADIUS = 9.5
const HANDLE_BORDER = 3
const CARD_RATIO = 85.6 / 53.98
const GUIDE_WIDTH = 0.9
const TOP_BAR = 52
const CONTROLS_MIN = 214
const ASSIST_FRAMES = 3
const SEEN_MS = 900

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

export function InAppCamera() {
  const { colors } = useTheme()
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission()
  const device = useCameraDevice('back')
  const cameraRef = useRef<CameraRef>(null)
  const { append, retake, mode: requested } = useLocalSearchParams<{ append?: string; retake?: string; mode?: string }>()
  const added = useRef<string[]>([])
  // ID card mode puts the front and the back of a card on one sheet: the first shot opens a sheet, the second
  // shot goes on the same sheet, and a third one starts a new sheet.
  const sheet = useRef<{ id: string; cards: EditPage[] } | null>(null)
  const [mode, setMode] = useState<Mode>(requested === 'id' ? 'id' : 'auto')
  const [torch, setTorch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [count, setCount] = useState(0)
  const pageCount = useDraft((s) => s.pages.length)
  const [ready, setReady] = useState(false)
  const [found, setFound] = useState(false)
  const [steady, setSteady] = useState(false)
  const [active, setActive] = useState(true)
  const detecting = useSharedValue(false)
  const searching = useSharedValue(true)
  const assist = useSharedValue(0)
  const inflight = useSharedValue(false)
  const native = useMemo(() => nativeAvailable(), [])
  // The page-finding model (see imaging/docModel.ts). Once it has loaded it does the searching; OpenCV and the
  // JavaScript search are the fallback while it has not, or when no model is set up.
  const ml = useRef<MlDetector | null>(null)
  const mlReady = useSharedValue(false)
  // Once the page outline is steady the camera looks less often: the outline holds, and the phone cools down
  const steadyNow = useSharedValue(false)
  const lastRun = useSharedValue(0)
  const lastLook = useRef(0)
  // The latest page outline the camera showed (0..1 of the frame), kept for the shutter.
  const seen = useRef<{ quad: Quad; ratio: number; at: number } | null>(null)
  const tracker = useMemo(() => createLiveTracker(width), [width])
  const photoOutput = usePhotoOutput({ targetResolution: CommonResolutions.UHD_4_3, quality: 0.95 })

  const previewHeight = Math.min(Math.round((width * 4) / 3), height - insets.top - insets.bottom - TOP_BAR - CONTROLS_MIN)

  const guide = useMemo(() => {
    const w = width * GUIDE_WIDTH
    const h = w / CARD_RATIO
    return { x: (width - w) / 2, y: (previewHeight - h) / 2, w, h }
  }, [width, previewHeight])

  const guidePath = `M ${guide.x} ${guide.y} h ${guide.w} v ${guide.h} h ${-guide.w} Z`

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

  // Auto mode: small stills of the view are searched for the page again and again. It is drawn
  // as a box with corner handles. Each new result is just a target; the points are eased towards it on
  // the UI thread every frame, so they glide instead of jumping from result to result.
  const target = useSharedValue<number[]>([0, 0, 0, 0, 0, 0, 0, 0])
  const current = useSharedValue<number[]>([0, 0, 0, 0, 0, 0, 0, 0])
  const wanted = useSharedValue(0)
  const fade = useSharedValue(0)
  const glide = useSharedValue(85)

  useFrameCallback((info) => {
    'worklet'
    const dt = Math.min(64, info.timeSincePreviousFrame ?? 16)
    const k = 1 - Math.exp(-dt / glide.value)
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

  const outline = useDerivedValue(() => {
    const q = current.value
    return `M ${q[0]} ${q[1]} L ${q[2]} ${q[3]} L ${q[4]} ${q[5]} L ${q[6]} ${q[7]} Z`
  })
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

  const aim = useCallback(
    (q: Quad | null, jump: boolean) => {
      if (!q) {
        wanted.value = 0
        return
      }
      const flat = [q[0].x, q[0].y, q[1].x, q[1].y, q[2].x, q[2].y, q[3].x, q[3].y]
      target.value = flat
      if (jump || fade.value < 0.05) current.value = flat
      wanted.value = 1
    },
    [target, current, fade, wanted],
  )

  const deliver = useCallback(
    (look: LumaLook) => {
      // A look that was still being worked out when auto mode ended must not bring the outline back.
      if (!detecting.value) return
      const view = look.quad ? quadToView(flatToQuad(look.quad), look.width, look.height, width, previewHeight) : null
      const now = Date.now()
      const out = tracker.look(view, look.score, now)
      searching.value = !out.found
      steadyNow.value = out.steady
      if (lastLook.current > 0) glide.value = Math.min(140, Math.max(55, (now - lastLook.current) * 0.3))
      lastLook.current = now
      if (out.clear) {
        seen.current = null
        aim(null, false)
        setSteady(false)
        steadyNow.value = false
        setFound(false)
        return
      }
      if (out.aim) aim(out.aim, out.jump)
      if (out.found && look.quad) seen.current = { quad: flatToQuad(look.quad), ratio: look.width / look.height, at: now }
      setSteady(out.steady)
      setFound(out.found)
    },
    [tracker, aim, glide, searching, steadyNow, detecting, width, previewHeight],
  )

  const deliverNative = useCallback(
    async (data: Uint8Array, w: number, h: number, rgb: Uint8Array | null) => {
      try {
        const model = ml.current
        let look: LumaLook | null = null
        if (model) {
          try {
            look = await model.look(data, w, h, rgb)
          } catch {
            // A model that fails is switched off for this session; the other searches take over.
            ml.current = null
            mlReady.value = false
            look = null
          }
        }
        if (!look && native) look = lookNative(data, w, h)
        if (!look || !detecting.value) return
        // The JavaScript search only helps when OpenCV is doing the searching; the model needs no helper.
        assist.value = look.quad || model ? 0 : ASSIST_FRAMES
        deliver(look)
      } finally {
        inflight.value = false
      }
    },
    [assist, inflight, detecting, deliver, native, mlReady],
  )

  // The JavaScript search is the one that finds a page OpenCV misses (white paper on a white desk, a cluttered
  // table). While it keeps finding the page it stays in charge; OpenCV is tried again once it stops.
  const deliverJs = useCallback(
    (look: LumaLook) => {
      if (look.quad && detecting.value) assist.value = ASSIST_FRAMES
      deliver(look)
    },
    [assist, detecting, deliver],
  )

  const onFrame = useCallback(
    (frame: Frame) => {
      'worklet'
      try {
        const now = Date.now()
        if (!detecting.value || now - lastRun.value < (steadyNow.value ? STEADY_GAP : 70)) return
        const viaNative = (native || mlReady.value) && assist.value === 0
        if (viaNative && inflight.value && now - lastRun.value < 350) return
        lastRun.value = now
        const planes = frame.getPlanes()
        const plane = planes[0]
        const luma = new Uint8Array(plane.getPixelBuffer())
        if (viaNative) {
          // The model only needs about 320 px; OpenCV is given the larger frame.
          const small = mlReady.value ? fineLuma(luma, plane.bytesPerRow, plane.width, plane.height) : nativeLuma(luma, plane.bytesPerRow, plane.width, plane.height)
          // The model was trained on colour pictures, so it is given the colour planes when the frame has them
          const chroma = mlReady.value ? readChroma(planes) : null
          const rgb = chroma ? colorFor(small, fineFactor(plane.width, plane.height), chroma) : null
          inflight.value = true
          scheduleOnRN(deliverNative, small.data, small.width, small.height, rgb)
          return
        }
        if (assist.value > 0) assist.value -= 1
        const look = lookAtLuma(luma, plane.bytesPerRow, plane.width, plane.height, searching.value)
        scheduleOnRN(deliverJs, look)
      } finally {
        frame.dispose()
      }
    },
    [detecting, lastRun, searching, assist, inflight, native, mlReady, steadyNow, deliverJs, deliverNative],
  )

  const frameOutput = useFrameOutput({ targetResolution: CommonResolutions.VGA_4_3, pixelFormat: 'yuv', enablePhysicalBufferRotation: true, onFrame })
  const outputs = useMemo(() => [photoOutput, frameOutput], [photoOutput, frameOutput])

  useEffect(() => {
    let alive = true
    void loadDocModel().then((detector) => {
      if (!alive || !detector) return
      ml.current = detector
      mlReady.value = true
    })
    return () => {
      alive = false
    }
  }, [mlReady])

  useEffect(() => {
    const on = mode === 'auto' && ready && hasPermission && active && !busy
    detecting.value = on
    if (!on) {
      searching.value = true
      assist.value = 0
      inflight.value = false
      tracker.reset()
      lastLook.current = 0
      seen.current = null
    }
    if (mode !== 'auto' || !hasPermission) {
      aim(null, false)
      setFound(false)
      setSteady(false)
    }
  }, [mode, ready, hasPermission, active, busy, detecting, searching, assist, inflight, tracker, aim])

  const register = useCallback((pages: EditPage[]) => {
    if (pages.length === 0) return
    useDraft.getState().addPages(pages)
    added.current.push(...pages.map((p) => p.id))
    setCount(added.current.length)
  }, [])

  const room = () => (retake ? 1 : MAX_PAGES - useDraft.getState().pages.length)

  // The sheet that still has a free side, if the draft still has it.
  const openSheet = () => {
    const open = sheet.current
    if (!open || open.cards.length >= CARDS_PER_SHEET) return null
    return useDraft.getState().pages.some((p) => p.id === open.id) ? open : null
  }

  // Puts an ID card shot on a sheet: on the open one when there is one, otherwise on a new page.
  const placeCard = async (card: EditPage) => {
    const draft = useDraft.getState()
    const open = openSheet()
    if (open) {
      const cards = [...open.cards, card]
      const page = await idSheetPage(cards, draft.sessionId)
      draft.replacePage(open.id, page)
      added.current = added.current.map((id) => (id === open.id ? page.id : id))
      sheet.current = { id: page.id, cards }
      return
    }
    const page = await idSheetPage([card], draft.sessionId)
    register([page])
    sheet.current = { id: page.id, cards: [card] }
  }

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
      setActive(true)
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        close()
        return true
      })
      return () => {
        setActive(false)
        sub.remove()
      }
    }, [close]),
  )

  const capture = async () => {
    if (busy) return
    // The back of a card goes on the sheet that is already there, so it needs no room for a new page.
    if (room() <= 0 && !(mode === 'id' && openSheet())) {
      Alert.alert('Page limit reached', `A scan can have up to ${MAX_PAGES} pages.`)
      return
    }
    tap()
    setBusy(true)
    try {
      const photo = await photoOutput.capturePhotoToFile({ flashMode: 'off' }, {})
      const sideways = photo.orientation === 'left' || photo.orientation === 'right'
      const photoW = sideways ? photo.height : photo.width
      const photoH = sideways ? photo.width : photo.height
      const crop = mode === 'id' ? shareUnderBox(photoW, photoH, width, previewHeight, guide) : null
      // Only an outline from the last moment, on a picture of the same shape as the photo, is trusted.
      const live = seen.current
      const hint = mode === 'auto' && live && Date.now() - live.at < SEEN_MS && Math.abs(live.ratio / (photoW / photoH) - 1) < 0.03 ? live.quad : null
      const page = await pageFromPhoto(`file://${photo.filePath}`, useDraft.getState().sessionId, crop, mode === 'auto', hint)
      if (mode === 'id') {
        if (retake) {
          useDraft.getState().replacePage(retake, await idSheetPage([page], useDraft.getState().sessionId))
          router.back()
        } else {
          await placeCard(page)
        }
        success()
        return
      }
      if (retake) {
        useDraft.getState().replacePage(retake, page)
        if (mode === 'manual') router.replace({ pathname: '/crop', params: { id: page.id, manual: '1' } })
        else router.back()
        success()
        return
      }
      register([page])
      if (mode === 'manual') router.push({ pathname: '/crop', params: { id: page.id, manual: '1' } })
      success()
    } catch (e) {
      warn()
      Alert.alert('Could not capture', userMessage(e, 'Please try again.'))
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
      const imported = await importFromGallery(useDraft.getState().sessionId, available)
      if (retake) {
        if (imported[0]) {
          useDraft.getState().replacePage(retake, imported[0])
          router.back()
        }
      } else {
        register(imported)
      }
    } catch (e) {
      Alert.alert('Could not add photos', userMessage(e, 'Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  const pick = (next: Mode) => {
    if (next === mode) return
    tap()
    sheet.current = null
    setMode(next)
  }

  if (!hasPermission) {
    return (
      <View style={[styles.root, styles.center, dynamic.top]}>
        <StatusBar style="light" />
        <Feather name="camera-off" size={40} color={WHITE} />
        <Text style={styles.permissionText}>
          {canRequestPermission ? 'Allow camera access to scan documents.' : 'Camera access is off. Turn it on for InterNyay Scan in your phone settings.'}
        </Text>
        <View style={styles.permissionActions}>
          {canRequestPermission ? <Button label="Allow camera" icon="camera" onPress={() => void requestPermission()} /> : null}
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
        {device ? (
          <VisionCamera
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            device={device}
            isActive={active}
            outputs={outputs}
            resizeMode="cover"
            orientationSource="interface"
            torchMode={torch ? 'on' : 'off'}
            enableNativeTapToFocusGesture
            onStarted={() => setReady(true)}
            onStopped={() => setReady(false)}
          />
        ) : null}
        {mode === 'id' ? (
          <>
            <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
              <Path path={guidePath} color={BOX_FILL} style="fill" />
              <Path path={guidePath} color={colors.bar} style="stroke" strokeWidth={BOX_STROKE} />
              {[
                [guide.x, guide.y],
                [guide.x + guide.w, guide.y],
                [guide.x + guide.w, guide.y + guide.h],
                [guide.x, guide.y + guide.h],
              ].map(([x, y], i) => (
                <Group key={i}>
                  <Circle cx={x} cy={y} r={HANDLE_RADIUS} color={WHITE} />
                  <Circle cx={x} cy={y} r={HANDLE_RADIUS} color={colors.bar} style="stroke" strokeWidth={HANDLE_BORDER} />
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
              <Path path={outline} color={BOX_FILL} style="fill" />
              <Path path={outline} color={colors.bar} style="stroke" strokeWidth={BOX_STROKE} />
              {pointXs.map((cx, i) => (
                <Group key={i}>
                  <Circle cx={cx} cy={pointYs[i]} r={HANDLE_RADIUS} color={WHITE} />
                  <Circle cx={cx} cy={pointYs[i]} r={HANDLE_RADIUS} color={colors.bar} style="stroke" strokeWidth={HANDLE_BORDER} />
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

          <Pressable onPress={finish} disabled={busy || pageCount === 0 || !!retake} style={[styles.side, pageCount === 0 && styles.disabled, !!retake && styles.hidden]} accessibilityRole="button" accessibilityLabel="Done">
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
  hidden: { opacity: 0 },
  badge: { position: 'absolute', top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, backgroundColor: INK, borderWidth: 1.5, borderColor: GOLD, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { fontFamily: fonts.sansSemi, fontSize: 11, color: WHITE },
  shutter: { width: 74, height: 74, borderRadius: 37, borderWidth: 4, borderColor: WHITE, alignItems: 'center', justifyContent: 'center' },
  shutterPressed: { opacity: 0.7 },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: WHITE },
})
