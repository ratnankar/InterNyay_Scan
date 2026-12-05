import { Feather } from '@expo/vector-icons'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { router, useFocusEffect } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, BackHandler, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button } from '@/components/ui'
import { MAX_PAGES } from '@/constants'
import { importFromGallery, pageFromPhoto, type CropRect } from '@/pipeline/importPages'
import type { EditPage } from '@/pipeline/types'
import { useDraft } from '@/store/draft'
import { fonts, radius, space } from '@/theme'
import { success, tap, warn } from '@/utils/haptics'

type Mode = 'document' | 'id'
type Side = 'front' | 'back'

const WHITE = '#FFFFFF'
const INK = '#14202E'
const SHADE = 'rgba(255,255,255,0.16)'
const CARD_RATIO = 85.6 / 53.98
const GUIDE_WIDTH = 0.9
const TOP_BAR = 52
const CONTROLS_MIN = 214

const MODES: { id: Mode; label: string }[] = [
  { id: 'document', label: 'Document' },
  { id: 'id', label: 'ID card' },
]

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
  const startedWith = useRef(useDraft.getState().pages.length)
  const added = useRef<string[]>([])
  const [mode, setMode] = useState<Mode>('document')
  const [side, setSide] = useState<Side>('front')
  const [torch, setTorch] = useState(false)
  const [busy, setBusy] = useState(false)
  const [count, setCount] = useState(0)
  const pageCount = useDraft((s) => s.pages.length)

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
        guide: { left: guide.x, top: guide.y, width: guide.w, height: guide.h },
        guideLabel: { top: Math.max(space.sm, guide.y - 40) },
        controls: { paddingBottom: Math.max(insets.bottom, space.md) },
      }),
    [insets.top, insets.bottom, width, previewHeight, guide],
  )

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
    if (startedWith.current > 0) {
      const first = added.current[0]
      if (first) draft.select(first)
      router.back()
      return
    }
    router.replace('/edit')
  }, [])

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
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        close()
        return true
      })
      return () => sub.remove()
    }, [close]),
  )

  const capture = async () => {
    if (busy || !cameraRef.current) return
    if (room() <= 0) {
      Alert.alert('Page limit reached', `A scan can have up to ${MAX_PAGES} pages.`)
      return
    }
    tap()
    setBusy(true)
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 1, exif: false })
      const crop = mode === 'id' ? cropFor(photo.width, photo.height, width, previewHeight, guide) : null
      const page = await pageFromPhoto(photo.uri, useDraft.getState().sessionId, crop)
      register([page])
      if (mode === 'id') setSide((s) => (s === 'front' ? 'back' : 'front'))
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
    setSide('front')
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
        <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" enableTorch={torch} autofocus="on" ratio="4:3" />
        {mode === 'id' ? (
          <>
            <View style={[styles.guide, dynamic.guide]} />
            <View style={[styles.guideLabel, dynamic.guideLabel]}>
              <Text style={styles.guideText}>{side === 'front' ? 'Front of ID card' : 'Back of ID card'}</Text>
            </View>
          </>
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
  iconBtnOn: { backgroundColor: WHITE },
  preview: { overflow: 'hidden', backgroundColor: '#000000' },
  guide: { position: 'absolute', pointerEvents: 'none', borderWidth: 2, borderColor: WHITE, borderRadius: radius.md },
  guideLabel: { position: 'absolute', pointerEvents: 'none', left: 0, right: 0, alignItems: 'center' },
  guideText: { fontFamily: fonts.sansSemi, fontSize: 14, color: WHITE, backgroundColor: 'rgba(0,0,0,0.55)', paddingHorizontal: space.md, paddingVertical: space.xs + 2, borderRadius: radius.pill, overflow: 'hidden' },
  busy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  controls: { flex: 1, justifyContent: 'space-evenly', paddingTop: space.sm },
  modes: { alignSelf: 'center', flexDirection: 'row', backgroundColor: SHADE, borderRadius: radius.pill, padding: 3 },
  mode: { minHeight: 36, paddingHorizontal: space.lg, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  modeOn: { backgroundColor: WHITE },
  modeText: { fontFamily: fonts.sansMedium, fontSize: 14, color: WHITE },
  modeTextOn: { color: INK },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.xl },
  side: { width: 72, alignItems: 'center', gap: 6 },
  sideIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: SHADE },
  doneIcon: { backgroundColor: WHITE },
  sideText: { fontFamily: fonts.sansMedium, fontSize: 12, color: WHITE },
  disabled: { opacity: 0.4 },
  badge: { position: 'absolute', top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, backgroundColor: INK, borderWidth: 1.5, borderColor: WHITE, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { fontFamily: fonts.sansSemi, fontSize: 11, color: WHITE },
  shutter: { width: 74, height: 74, borderRadius: 37, borderWidth: 4, borderColor: WHITE, alignItems: 'center', justifyContent: 'center' },
  shutterPressed: { opacity: 0.7 },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: WHITE },
})
