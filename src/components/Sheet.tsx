import { Feather } from '@expo/vector-icons'
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { ActivityIndicator, FlatList, Keyboard, Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native'
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  Extrapolation,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { PressScale } from '@/components/PressScale'
import { type Theme, fonts, hit, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'

type IconName = ComponentProps<typeof Feather>['name']

const EASE_SHEET = Easing.bezier(0.32, 0.72, 0, 1)
const ENTER_MS = 300
const EXIT_MS = 240
const FADE_MS = 150

function useKeyboardHeight(active: boolean): number {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    if (!active) {
      setHeight(0)
      return
    }
    const ios = Platform.OS === 'ios'
    const show = Keyboard.addListener(ios ? 'keyboardWillChangeFrame' : 'keyboardDidShow', (e) => setHeight(e.endCoordinates.height))
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [active])
  return height
}

function project(velocity: number, decelerationRate = 0.998) {
  'worklet'
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate)
}

function rubberband(overshoot: number, dimension: number, constant = 0.55) {
  'worklet'
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot))
}

export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const { height: screenHeight } = useWindowDimensions()
  const [mounted, setMounted] = useState(false)
  const keyboard = useKeyboardHeight(mounted)
  const translateY = useSharedValue(screenHeight)
  const fade = useSharedValue(1)
  const sheetHeight = useSharedValue(0)
  const dragFrom = useSharedValue(0)
  const entered = useRef(false)
  const shown = useRef(visible)
  const live = useRef(false)

  const finish = () => {
    if (shown.current) return
    live.current = false
    entered.current = false
    translateY.set(screenHeight)
    setMounted(false)
  }

  const enter = () => {
    cancelAnimation(translateY)
    cancelAnimation(fade)
    if (reduced) {
      translateY.set(0)
      fade.set(0)
      fade.set(withTiming(1, { duration: FADE_MS }))
      return
    }
    fade.set(1)
    translateY.set(withTiming(0, { duration: ENTER_MS, easing: EASE_SHEET }))
  }

  const exit = () => {
    if (!reduced && translateY.get() >= screenHeight - 1) {
      finish()
      return
    }
    if (reduced) {
      fade.set(withTiming(0, { duration: FADE_MS }, (done) => {
        if (done) scheduleOnRN(finish)
      }))
      return
    }
    translateY.set(withTiming(screenHeight, { duration: EXIT_MS, easing: EASE_SHEET }, (done) => {
      if (done) scheduleOnRN(finish)
    }))
  }

  useEffect(() => {
    shown.current = visible
    if (visible) {
      if (live.current) enter()
      else {
        live.current = true
        setMounted(true)
      }
    } else if (live.current) {
      exit()
    }
  }, [visible])

  const onSheetLayout = (e: LayoutChangeEvent) => {
    sheetHeight.set(e.nativeEvent.layout.height)
    if (!entered.current && shown.current) {
      entered.current = true
      enter()
    }
  }

  const pan = usePanGesture({
    activeOffsetY: [-10, 10],
    onActivate: () => {
      'worklet'
      cancelAnimation(translateY)
      dragFrom.set(translateY.get())
    },
    onUpdate: (e) => {
      'worklet'
      const next = dragFrom.get() + e.translationY
      translateY.set(next >= 0 ? next : rubberband(next, Math.max(sheetHeight.get(), 1)))
    },
    onDeactivate: (e) => {
      'worklet'
      const projected = translateY.get() + project(e.velocityY)
      if (projected > sheetHeight.get() * 0.4) {
        translateY.set(
          withSpring(screenHeight, { duration: 300, dampingRatio: 1, velocity: e.velocityY, overshootClamping: true }, (done) => {
            if (done) scheduleOnRN(onClose)
          }),
        )
        return
      }
      if (translateY.get() > 4) scheduleOnRN(tap)
      translateY.set(withSpring(0, { duration: 300, dampingRatio: 0.8, velocity: e.velocityY }))
    },
  })

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: fade.get() * interpolate(translateY.get(), [0, Math.max(sheetHeight.get(), 1)], [1, 0], Extrapolation.CLAMP),
  }))
  const sheetStyle = useAnimatedStyle(() => ({
    opacity: fade.get(),
    transform: [{ translateY: translateY.get() }],
  }))

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.root}>
        <View style={[styles.wrap, { paddingBottom: keyboard }]}>
          <Animated.View pointerEvents="none" style={[styles.scrim, scrimStyle]} />
          <Pressable style={styles.scrimHit} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
          <Animated.View style={[styles.sheet, { paddingBottom: (keyboard > 0 ? 0 : insets.bottom) + space.lg }, sheetStyle]} onLayout={onSheetLayout} accessibilityViewIsModal>
            <GestureDetector gesture={pan}>
              <View>
                <View style={styles.grabZone}>
                  <View style={styles.grabber} />
                </View>
                <View style={styles.titleRow}>
                  <Text style={styles.title} numberOfLines={2} accessibilityRole="header">
                    {title}
                  </Text>
                  <PressScale onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
                    <Feather name="x" size={22} color={colors.inkSoft} />
                  </PressScale>
                </View>
              </View>
            </GestureDetector>
            {children}
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  )
}

export type ActionItem = { id: string; label: string; icon: IconName; danger?: boolean; hidden?: boolean }

export function ActionSheet({
  visible,
  title,
  actions,
  onSelect,
  onClose,
}: {
  visible: boolean
  title: string
  actions: ActionItem[]
  onSelect: (id: string) => void
  onClose: () => void
}) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {actions
        .filter((a) => !a.hidden)
        .map((a) => (
          <PressScale
            key={a.id}
            onPress={() => {
              tap()
              onClose()
              onSelect(a.id)
            }}
            accessibilityRole="button"
            style={styles.action}
          >
            <Feather name={a.icon} size={20} color={a.danger ? colors.seal : colors.barDeep} />
            <Text style={[styles.actionLabel, a.danger && styles.danger]}>{a.label}</Text>
          </PressScale>
        ))}
    </Sheet>
  )
}

export function PickerSheet<T>({
  visible,
  title,
  items,
  keyOf,
  labelOf,
  subtitleOf,
  selectedKey,
  onPick,
  onClose,
  header,
  empty,
  loading,
}: {
  visible: boolean
  title: string
  items: T[]
  keyOf: (item: T) => string
  labelOf: (item: T) => string
  subtitleOf?: (item: T) => string | undefined
  selectedKey?: string | null
  onPick: (item: T) => void
  onClose: () => void
  header?: ReactNode
  empty: string
  loading?: boolean
}) {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      {header}
      <FlatList showsVerticalScrollIndicator={false}
        style={styles.list}
        data={items}
        keyExtractor={keyOf}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          loading ? <ActivityIndicator color={colors.bar} style={styles.loader} /> : <Text style={[type.small, styles.emptyText]}>{empty}</Text>
        }
        renderItem={({ item }) => {
          const selected = selectedKey === keyOf(item)
          const sub = subtitleOf?.(item)
          return (
            <PressScale
              onPress={() => {
                onPick(item)
                onClose()
              }}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={styles.option}
            >
              <View style={styles.optionBody}>
                <Text style={type.body} numberOfLines={1}>
                  {labelOf(item)}
                </Text>
                {sub ? (
                  <Text style={type.small} numberOfLines={1}>
                    {sub}
                  </Text>
                ) : null}
              </View>
              {selected ? <Feather name="check" size={20} color={colors.accent} /> : null}
            </PressScale>
          )
        }}
      />
    </Sheet>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  root: { flex: 1 },
  wrap: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  scrimHit: StyleSheet.absoluteFill,
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    maxHeight: '80%',
  },
  grabZone: { height: space.lg, alignItems: 'center' },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.sm },
  title: { flex: 1, fontFamily: fonts.serif, fontSize: 20, lineHeight: 26, color: colors.ink },
  close: { width: hit, height: hit, alignItems: 'center', justifyContent: 'center', marginRight: -space.sm },
  loader: { paddingVertical: space.xl },
  action: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 54 },
  actionLabel: { fontFamily: fonts.sansMedium, fontSize: 16, color: colors.ink },
  danger: { color: colors.seal },
  list: { marginTop: space.sm },
  option: { flexDirection: 'row', alignItems: 'center', minHeight: 60, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  optionBody: { flex: 1, gap: 2 },
  emptyText: { textAlign: 'center', paddingVertical: space.xl },
})
