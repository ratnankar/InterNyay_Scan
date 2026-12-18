import { Feather } from '@expo/vector-icons'
import { useState, type ComponentProps, type ReactNode, type Ref } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import { SafeAreaView } from 'react-native-safe-area-context'
import { PressScale } from '@/components/PressScale'
import { type Palette, type Theme, fonts, hit, radius, space, useStyles, useTheme } from '@/theme'
import { select, tap } from '@/utils/haptics'
import type { InputInstance } from '@/utils/refs'

type IconName = ComponentProps<typeof Feather>['name']

const SEGMENT_INSET = 3

export function Screen({ children, edges = ['top'], style }: { children: ReactNode; edges?: ('top' | 'bottom')[]; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles)
  return (
    <SafeAreaView edges={edges} style={[styles.screen, style]}>
      {children}
    </SafeAreaView>
  )
}

export function Header({
  title,
  onBack,
  right,
  sideWidth,
  leftTitle,
}: {
  title: string
  onBack?: () => void
  right?: ReactNode
  sideWidth?: number
  leftTitle?: boolean
}) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.header}>
      <View style={[styles.headerSide, (leftTitle || !right) && styles.headerNarrow, sideWidth ? { width: sideWidth } : null]}>
        {onBack ? (
          <PressScale onPress={onBack} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
            <Feather name="chevron-left" size={26} color={colors.ink} />
          </PressScale>
        ) : null}
      </View>
      <Text style={[styles.headerTitle, leftTitle && styles.headerTitleLeft]} numberOfLines={1} accessibilityRole="header">
        {title}
      </Text>
      <View style={[styles.headerSide, styles.headerRight, !right && styles.headerNarrow, leftTitle && styles.headerFit, sideWidth ? { width: sideWidth } : null]}>{right}</View>
    </View>
  )
}

export function Button({
  label,
  onPress,
  icon,
  variant = 'primary',
  loading,
  disabled,
  style,
}: {
  label: string
  onPress: () => void
  icon?: IconName
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  loading?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  const off = disabled || loading
  const fill = buttonVariants(colors)[variant]
  const ink = buttonText(colors)[variant]
  return (
    <PressScale
      onPress={() => {
        if (variant === 'primary' || variant === 'danger') tap()
        onPress()
      }}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      style={[styles.button, fill, off && styles.buttonOff, style]}
    >
      {loading ? (
        <ActivityIndicator color={ink} />
      ) : (
        <>
          {icon ? <Feather name={icon} size={18} color={ink} /> : null}
          <Text style={[styles.buttonLabel, { color: ink }]}>{label}</Text>
        </>
      )}
    </PressScale>
  )
}

const buttonVariants = (c: Palette) => ({
  primary: { backgroundColor: c.goldBtn },
  secondary: { backgroundColor: c.barTint },
  danger: { backgroundColor: c.seal },
  ghost: { backgroundColor: 'transparent' },
})

const buttonText = (c: Palette) => ({
  primary: c.onGold,
  secondary: c.barDeep,
  danger: c.onSeal,
  ghost: c.accent,
})

export function Chip({
  label,
  active,
  onPress,
  icon,
  onClear,
}: {
  label: string
  active?: boolean
  onPress: () => void
  icon?: IconName
  onClear?: () => void
}) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <PressScale
      onPress={onPress}
      hitSlop={{ top: 5, bottom: 5 }}
      style={[styles.chip, active && styles.chipActive]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
    >
      {icon ? <Feather name={icon} size={14} color={active ? colors.goldDeep : colors.inkSoft} /> : null}
      <Text style={[styles.chipLabel, active && styles.chipLabelActive]} numberOfLines={1}>
        {label}
      </Text>
      {active && onClear ? (
        <PressScale onPress={onClear} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Clear ${label} filter`}>
          <Feather name="x" size={14} color={colors.goldDeep} />
        </PressScale>
      ) : null}
    </PressScale>
  )
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles)
  return <View style={[styles.card, style]}>{children}</View>
}

export function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const { type } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.sectionRow}>
      <Text style={type.heading}>{title}</Text>
      {action && onAction ? (
        <PressScale onPress={onAction} hitSlop={12} accessibilityRole="button" accessibilityLabel={`${action} ${title}`}>
          <Text style={styles.sectionAction}>{action}</Text>
        </PressScale>
      ) : null}
    </View>
  )
}

export function Pill({ label, tone }: { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'mute' }) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  const t = pillTones(colors)[tone]
  return (
    <View style={[styles.pill, { backgroundColor: t.bg }]}>
      <Text style={[styles.pillLabel, { color: t.fg }]}>{label}</Text>
    </View>
  )
}

const pillTones = (c: Palette) => ({
  ok: { bg: c.okTint, fg: c.ok },
  warn: { bg: c.ochreTint, fg: c.ochre },
  bad: { bg: c.sealTint, fg: c.seal },
  info: { bg: c.barTint, fg: c.barDeep },
  mute: { bg: c.paper, fg: c.inkSoft },
})

export function ProgressBar({ fraction }: { fraction: number }) {
  const styles = useStyles(makeStyles)
  const pct = Math.max(0, Math.min(1, fraction)) * 100
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${pct}%` }]} />
    </View>
  )
}

export function EmptyState({
  icon,
  title,
  message,
  action,
  onAction,
}: {
  icon: IconName
  title: string
  message?: string
  action?: string
  onAction?: () => void
}) {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Feather name={icon} size={26} color={colors.barDeep} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {message ? <Text style={[type.small, styles.emptyMessage]}>{message}</Text> : null}
      {action && onAction ? <Button label={action} variant="secondary" onPress={onAction} style={styles.emptyAction} /> : null}
    </View>
  )
}

export function ListLabel({ title, shown, total }: { title: string; shown: number; total: number }) {
  const { type } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.listLabel}>
      <Text style={type.heading}>{title}</Text>
      <Text style={type.caption}>{shown < total ? `Showing ${shown} of ${total}` : `${total} total`}</Text>
    </View>
  )
}

// Reanimated CSS-animation keys are not valid RN-Web style props, so keep them out of StyleSheet.create.
const skeletonPulse = {
  animationName: { from: { opacity: 0.55 }, to: { opacity: 1 } },
  animationDuration: '800ms',
  animationIterationCount: 'infinite',
  animationDirection: 'alternate',
  animationTimingFunction: 'ease-in-out',
} as unknown as ViewStyle

function Skeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles)
  const reduced = useReducedMotion()
  return <Animated.View style={[styles.skeleton, !reduced && skeletonPulse, style]} />
}

export function SkeletonRows({ count = 4 }: { count?: number }) {
  const styles = useStyles(makeStyles)
  return (
    <View accessibilityLabel="Loading" accessibilityRole="progressbar">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={styles.skeletonRow}>
          <Skeleton style={styles.skeletonIcon} />
          <View style={styles.skeletonLines}>
            <Skeleton style={styles.skeletonLineA} />
            <Skeleton style={styles.skeletonLineB} />
          </View>
        </View>
      ))}
    </View>
  )
}

export function Banner({
  tone = 'bad',
  message,
  action,
  onAction,
}: {
  tone?: 'bad' | 'warn' | 'info'
  message: string
  action?: string
  onAction?: () => void
}) {
  const styles = useStyles(makeStyles)
  const { colors } = useTheme()
  const t = bannerTones(colors)[tone]
  return (
    <View style={[styles.banner, { backgroundColor: t.bg }]} accessibilityRole="alert">
      <Feather name={tone === 'info' ? 'info' : 'alert-circle'} size={18} color={t.fg} style={styles.bannerIcon} />
      <Text style={[styles.bannerText, { color: t.fg }]}>{message}</Text>
      {action && onAction ? (
        <PressScale onPress={onAction} hitSlop={10} accessibilityRole="button">
          <Text style={[styles.bannerAction, { color: t.fg }]}>{action}</Text>
        </PressScale>
      ) : null}
    </View>
  )
}

const bannerTones = (c: Palette) => ({
  bad: { bg: c.sealTint, fg: c.seal },
  warn: { bg: c.ochreTint, fg: c.ochre },
  info: { bg: c.barTint, fg: c.barDeep },
})

export function Avatar({ label, size = 56 }: { label: string; size?: number }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={[styles.avatarText, { fontSize: size * 0.36 }]}>{label}</Text>
    </View>
  )
}

export function Field({
  label,
  error,
  hint,
  right,
  inputRef,
  ...props
}: TextInputProps & { label: string; error?: string | null; hint?: string; right?: ReactNode; inputRef?: Ref<InputInstance> }) {
  const { colors, dark, type } = useTheme()
  const styles = useStyles(makeStyles)
  const [focused, setFocused] = useState(false)
  return (
    <View style={styles.field}>
      <Text style={type.label}>{label}</Text>
      <View style={[styles.inputWrap, focused && styles.inputFocused, error ? styles.inputError : null, props.multiline && styles.inputMulti]}>
        <TextInput
          ref={inputRef}
          placeholderTextColor={colors.inkFaint}
          keyboardAppearance={dark ? 'dark' : 'light'}
          accessibilityLabel={label}
          {...props}
          onFocus={(e) => {
            setFocused(true)
            props.onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocused(false)
            props.onBlur?.(e)
          }}
          style={[styles.input, props.multiline && styles.inputTextMulti]}
        />
        {right}
      </View>
      {error ? (
        <Text style={styles.errorText} accessibilityRole="alert">
          {error}
        </Text>
      ) : hint ? (
        <Text style={type.caption}>{hint}</Text>
      ) : null}
    </View>
  )
}

export function SearchBar({
  value,
  onChangeText,
  placeholder,
  autoFocus,
}: {
  value: string
  onChangeText: (v: string) => void
  placeholder: string
  autoFocus?: boolean
}) {
  const { colors, dark } = useTheme()
  const styles = useStyles(makeStyles)
  const [focused, setFocused] = useState(false)
  return (
    <View style={[styles.search, focused && styles.inputFocused]}>
      <Feather name="search" size={18} color={focused ? colors.accent : colors.inkFaint} />
      <TextInput
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        autoFocus={autoFocus}
        placeholderTextColor={colors.inkFaint}
          keyboardAppearance={dark ? 'dark' : 'light'}
        style={styles.searchInput}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {value.length > 0 ? (
        <PressScale onPress={() => onChangeText('')} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear search">
          <Feather name="x-circle" size={18} color={colors.inkFaint} />
        </PressScale>
      ) : null}
    </View>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { id: T; label: string }[]
  onChange: (v: T) => void
}) {
  const styles = useStyles(makeStyles)
  const reduced = useReducedMotion()
  const [inner, setInner] = useState(0)
  const index = Math.max(0, options.findIndex((o) => o.id === value))
  const segment = options.length > 0 ? inner / options.length : 0
  return (
    <View style={styles.segmented} accessibilityRole="radiogroup" onLayout={(e: LayoutChangeEvent) => setInner(e.nativeEvent.layout.width - SEGMENT_INSET * 2)}>
      {segment > 0 ? (
        <Animated.View pointerEvents="none" style={[styles.segmentPill, !reduced && styles.segmentPillSlide, { width: segment, transform: [{ translateX: index * segment }] }]} />
      ) : null}
      {options.map((o) => (
        <Pressable
          key={o.id}
          onPress={() => {
            if (o.id !== value) select()
            onChange(o.id)
          }}
          accessibilityRole="radio"
          accessibilityLabel={o.label}
          accessibilityState={{ checked: value === o.id }}
          style={styles.segment}
        >
          <Text style={[styles.segmentLabel, value === o.id && styles.segmentLabelActive]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  )
}

export function Row({
  icon,
  title,
  subtitle,
  right,
  onPress,
}: {
  icon?: IconName
  title: string
  subtitle?: string
  right?: ReactNode
  onPress?: () => void
}) {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <PressScale
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      style={styles.listRow}
    >
      {icon ? (
        <View style={styles.rowIcon}>
          <Feather name={icon} size={18} color={colors.barDeep} />
        </View>
      ) : null}
      <View style={styles.rowBody}>
        <Text style={type.body} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={type.small} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </PressScale>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, height: 56 },
  headerSide: { width: 108, justifyContent: 'center' },
  back: { width: hit, height: hit, alignItems: 'center', justifyContent: 'center' },
  headerRight: { alignItems: 'flex-end' },
  // Without buttons on the right, both sides stay narrow so the title has room and is still centred.
  headerNarrow: { width: hit },
  headerFit: { width: 'auto' },
  headerTitleLeft: { textAlign: 'left', paddingHorizontal: space.xs },
  headerTitle: { flex: 1, textAlign: 'center', fontFamily: fonts.serif, fontSize: 18, color: colors.ink },
  button: {
    minHeight: 48,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  buttonOff: { opacity: 0.5 },
  buttonLabel: { fontFamily: fonts.sansSemi, fontSize: 15 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  chipActive: { backgroundColor: colors.goldSoft, borderColor: colors.gold },
  chipLabel: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft, maxWidth: 160 },
  chipLabelActive: { color: colors.goldDeep, fontFamily: fonts.sansSemi },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.lg, borderWidth: 1, borderColor: colors.line },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.xl, marginBottom: space.sm },
  sectionAction: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.accent },
  pill: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' },
  pillLabel: { fontFamily: fonts.sansMedium, fontSize: 12 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: colors.goldBtn },
  empty: { alignItems: 'center', paddingVertical: space.xxl, paddingHorizontal: space.xl, gap: space.sm },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.barTint, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },
  emptyTitle: { fontFamily: fonts.sansSemi, fontSize: 16, color: colors.ink, textAlign: 'center' },
  emptyAction: { marginTop: space.md, alignSelf: 'center' },
  listLabel: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  skeleton: { backgroundColor: colors.line, borderRadius: radius.sm },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, marginBottom: space.sm },
  skeletonIcon: { width: 42, height: 42, borderRadius: radius.md },
  skeletonLines: { flex: 1, gap: space.sm },
  skeletonLineA: { height: 14, width: '70%' },
  skeletonLineB: { height: 11, width: '45%' },
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, padding: space.md, borderRadius: radius.md, marginBottom: space.md },
  bannerIcon: { marginTop: 1 },
  bannerText: { flex: 1, fontFamily: fonts.sansMedium, fontSize: 13, lineHeight: 18 },
  bannerAction: { fontFamily: fonts.sansSemi, fontSize: 13, textDecorationLine: 'underline' },
  avatar: { backgroundColor: colors.bar, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: fonts.serifBold, color: colors.gold },
  emptyMessage: { textAlign: 'center' },
  field: { gap: 6, marginBottom: space.lg },
  inputWrap: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingRight: space.sm,
  },
  input: { flex: 1, minHeight: 46, paddingHorizontal: space.md, fontFamily: fonts.sans, fontSize: 16, color: colors.ink },
  inputFocused: { borderColor: colors.gold, borderWidth: 1.5 },
  inputError: { borderColor: colors.seal },
  inputMulti: { minHeight: 240, alignItems: 'stretch' },
  inputTextMulti: { paddingTop: space.md, textAlignVertical: 'top', lineHeight: 24 },
  errorText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.seal },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: space.md,
  },
  searchInput: { flex: 1, fontFamily: fonts.sans, fontSize: 15, color: colors.ink, paddingVertical: 0 },
  segmented: { flexDirection: 'row', backgroundColor: colors.barTint, borderRadius: radius.md, padding: SEGMENT_INSET },
  segment: { flex: 1, height: hit, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  segmentPill: {
    position: 'absolute',
    top: SEGMENT_INSET,
    bottom: SEGMENT_INSET,
    left: SEGMENT_INSET,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  segmentPillSlide: {
    transitionProperty: 'transform',
    transitionDuration: '250ms',
    transitionTimingFunction: 'ease-in-out',
  },
  segmentLabel: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  segmentLabelActive: { color: colors.ink, fontFamily: fonts.sansSemi },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, minHeight: 64 },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: colors.barTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: { flex: 1, gap: 2 },
})
