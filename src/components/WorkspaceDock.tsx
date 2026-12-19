import { Feather, MaterialCommunityIcons } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { type ComponentProps, type ReactNode, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Reanimated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { ColorPopup } from '@/components/ColorPopup'
import { PressScale } from '@/components/PressScale'
import { fonts } from '@/theme'
import { tap } from '@/utils/haptics'

export type DockPen = 'pen' | 'highlight' | 'eraser'

type McIcon = ComponentProps<typeof MaterialCommunityIcons>['name']
type FeatherIcon = ComponentProps<typeof Feather>['name']

type Props = {
  stripOpen?: boolean
  onStrip?: () => void
  selecting?: boolean
  onSelect?: () => void
  pen: DockPen | null
  onPen: (id: DockPen) => void
  color: string
  onColor: (hex: string) => void
  size: number
  sizeRange: [number, number]
  onSize: (value: number) => void
  onNote: () => void
  onHeading: () => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onFit: () => void
  onZoom: (factor: number) => void
}

const ACCENT = '#2F80ED'
const INK = '#0F1420'
const BAR = '#141A26'
const PEN_SWATCHES = ['#FF3B30', '#2F80ED', '#34C759', '#111111', '#FF9500', '#AF52DE']
const MARK_SWATCHES = ['#FFCC00', '#7CF29A', '#FF9EC4', '#8FD3FF', '#FFB26B', '#D9C2FF']

// The bar opens as a short row of the tools used most; the arrow opens the rest above it. Both
// choices are kept while the screen is open, so changing document does not fold it up again.
const remembered = { open: true, expanded: false }

type Glyph = (tint: string) => ReactNode
const mc =
  (name: McIcon, size = 22): Glyph =>
  (tint) => <MaterialCommunityIcons name={name} size={size} color={tint} />
const ft =
  (name: FeatherIcon, size = 20): Glyph =>
  (tint) => <Feather name={name} size={size} color={tint} />

type ButtonProps = {
  label: string
  accent: string
  glyph: Glyph
  active?: boolean
  disabled?: boolean
  stripe?: string
  onPress: () => void
  onLongPress?: () => void
  hint?: string
}

// Icon only: the short row on the bar.
function BarButton({ label, accent, glyph, active, disabled, stripe, onPress, onLongPress, hint }: ButtonProps) {
  const tint = active ? INK : disabled ? 'rgba(255,255,255,0.3)' : accent
  return (
    <PressScale
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      style={styles.barBtn}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
    >
      <View style={[styles.barTile, { backgroundColor: active ? accent : 'transparent' }, active && { shadowColor: accent }, active && styles.glow]}>
        {glyph(tint)}
        {stripe ? <View style={[styles.stripe, { backgroundColor: stripe }]} /> : null}
      </View>
    </PressScale>
  )
}

// Icon and name: the grid in the opened panel.
function GridButton({ label, accent, glyph, active, disabled, onPress, onLongPress, hint }: ButtonProps) {
  const tint = active ? INK : disabled ? 'rgba(255,255,255,0.3)' : accent
  return (
    <PressScale
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      style={[styles.gridBtn, disabled && styles.off]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
    >
      <View style={[styles.gridTile, { backgroundColor: active ? accent : `${accent}26` }, active && { shadowColor: accent }, active && styles.glow]}>{glyph(tint)}</View>
      <Text style={[styles.gridText, active && styles.gridTextOn]} numberOfLines={1}>
        {label}
      </Text>
    </PressScale>
  )
}

export function WorkspaceDock({ stripOpen, onStrip, selecting, onSelect, pen, onPen, color, onColor, size, sizeRange, onSize, onNote, onHeading, canUndo, canRedo, onUndo, onRedo, onFit, onZoom }: Props) {
  const { width: screenW } = useWindowDimensions()
  const [open, setOpenState] = useState(remembered.open)
  const [expanded, setExpandedState] = useState(remembered.expanded)
  const [wheel, setWheel] = useState(false)
  const [stackH, setStackH] = useState(0)
  const eraser = pen === 'eraser'
  const highlighter = pen === 'highlight'
  const setOpen = (v: boolean) => {
    remembered.open = v
    setOpenState(v)
  }
  const setExpanded = (v: boolean) => {
    remembered.expanded = v
    setExpandedState(v)
    if (!v) setWheel(false)
  }
  const pick = (id: DockPen) => {
    setWheel(false)
    onPen(id)
  }
  const swatches = highlighter ? MARK_SWATCHES : PEN_SWATCHES
  const span = Math.max(0.0001, sizeRange[1] - sizeRange[0])
  const previewH = 2 + ((Math.min(Math.max(size, sizeRange[0]), sizeRange[1]) - sizeRange[0]) / span) * 16
  const panelW = Math.min(screenW - 16, 420)
  const narrow = screenW < 380

  if (!open) {
    return (
      <PressScale
        onPress={() => {
          tap()
          setOpen(true)
        }}
        style={styles.fab}
        accessibilityRole="button"
        accessibilityLabel="Show the tool bar"
      >
        <Feather name="edit-3" size={20} color="#FFFFFF" />
      </PressScale>
    )
  }

  return (
    <>
      {wheel ? <Pressable style={StyleSheet.absoluteFill} onPress={() => setWheel(false)} accessibilityLabel="Close" /> : null}
      {wheel ? (
        <View style={[styles.wheelWrap, { bottom: stackH + 14 }]} pointerEvents="box-none">
          <ColorPopup value={color} onPick={onColor} onClose={() => setWheel(false)} title={highlighter ? 'Highlighter colour' : 'Pen colour'} />
        </View>
      ) : null}

      <View style={styles.stack} pointerEvents="box-none" onLayout={(e) => setStackH(e.nativeEvent.layout.height)}>
        {expanded ? (
          <Reanimated.View entering={FadeInDown.duration(170)} exiting={FadeOutDown.duration(120)} style={[styles.panel, { width: panelW }]}>
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{highlighter ? 'Highlighter' : eraser ? 'Eraser' : 'Pen'}</Text>
              <View style={[styles.swatchRow, eraser && styles.off]} pointerEvents={eraser ? 'none' : 'auto'}>
                {swatches.map((c) => (
                  <PressScale
                    key={c}
                    onPress={() => {
                      tap()
                      onColor(c)
                    }}
                    style={[styles.swatch, color.toLowerCase() === c.toLowerCase() && styles.swatchOn]}
                    accessibilityRole="button"
                    accessibilityLabel={`Colour ${c}`}
                    accessibilityState={{ selected: color.toLowerCase() === c.toLowerCase() }}
                  >
                    <View style={[styles.swatchDot, { backgroundColor: c }]} />
                  </PressScale>
                ))}
                <PressScale
                  onPress={() => {
                    tap()
                    setWheel((v) => !v)
                  }}
                  style={[styles.swatch, wheel && styles.swatchOn]}
                  accessibilityRole="button"
                  accessibilityLabel="More colours"
                  accessibilityState={{ expanded: wheel }}
                >
                  <View style={[styles.swatchDot, styles.more]}>
                    <Feather name="plus" size={14} color="#FFFFFF" />
                  </View>
                </PressScale>
              </View>
              <View style={[styles.sizeRow, eraser && styles.off]} pointerEvents={eraser ? 'none' : 'auto'}>
                <Feather name="minus" size={15} color="rgba(255,255,255,0.6)" />
                <Slider
                  style={styles.slider}
                  minimumValue={sizeRange[0]}
                  maximumValue={sizeRange[1]}
                  value={size}
                  onValueChange={onSize}
                  minimumTrackTintColor={ACCENT}
                  maximumTrackTintColor="rgba(255,255,255,0.22)"
                  thumbTintColor="#FFFFFF"
                  accessibilityLabel="Thickness"
                />
                <Feather name="plus" size={15} color="rgba(255,255,255,0.6)" />
                <View style={styles.preview}>
                  <View style={[styles.previewLine, { height: previewH, backgroundColor: color, opacity: highlighter ? 0.6 : 1 }]} />
                </View>
              </View>
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Workspace</Text>
              <View style={styles.grid}>
                <GridButton label="InkBox" accent="#FFD54A" glyph={mc('note-plus-outline')} onPress={() => { tap(); setWheel(false); onNote() }} onLongPress={() => { tap(); onHeading() }} hint="Press and hold for a heading" />
                <GridButton label="Heading" accent="#FF9F5A" glyph={mc('format-title')} onPress={() => { tap(); setWheel(false); onHeading() }} />
                <GridButton label="Undo" accent="#C5CEDB" glyph={mc('undo')} disabled={!canUndo} onPress={() => { tap(); onUndo() }} />
                <GridButton label="Redo" accent="#C5CEDB" glyph={mc('redo')} disabled={!canRedo} onPress={() => { tap(); onRedo() }} />
                <GridButton label="Fit" accent="#8FD3FF" glyph={ft('maximize')} onPress={() => { tap(); onFit() }} />
                <GridButton label="Zoom out" accent="#8FD3FF" glyph={ft('zoom-out')} onPress={() => onZoom(1 / 1.25)} />
                <GridButton label="Zoom in" accent="#8FD3FF" glyph={ft('zoom-in')} onPress={() => onZoom(1.25)} />
                {onStrip ? <GridButton label="Files" accent="#7FB4FF" glyph={ft('sidebar')} active={stripOpen} onPress={() => { tap(); onStrip() }} /> : null}
              </View>
            </View>
          </Reanimated.View>
        ) : null}

        <View style={styles.bar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.row}>
            {onSelect ? <BarButton label="Select" accent="#4DA3FF" glyph={mc('cursor-text')} active={selecting} onPress={() => { setWheel(false); onSelect() }} hint="Drag over text or a picture in the document to collect it" /> : null}
            {narrow ? null : <View style={styles.divider} />}
            <BarButton label="Pen" accent="#9FA8FF" glyph={mc('pen')} active={pen === 'pen'} stripe={pen === 'pen' ? color : undefined} onPress={() => pick('pen')} />
            <BarButton label="Marker" accent="#FFE066" glyph={mc('marker')} active={highlighter} stripe={highlighter ? color : undefined} onPress={() => pick('highlight')} />
            <BarButton label="Eraser" accent="#FF7A9A" glyph={mc('eraser')} active={eraser} onPress={() => pick('eraser')} />
            <PressScale
              onPress={() => {
                tap()
                setExpanded(true)
                setWheel((v) => !v)
              }}
              disabled={eraser}
              style={[styles.barBtn, eraser && styles.off]}
              accessibilityRole="button"
              accessibilityLabel="Colour"
              accessibilityState={{ expanded: wheel, disabled: eraser }}
            >
              <View style={styles.colorTile}>
                <View style={[styles.colorDot, { backgroundColor: color }]} />
              </View>
            </PressScale>
            {narrow ? null : <View style={styles.divider} />}
            <BarButton label="InkBox" accent="#FFD54A" glyph={mc('note-plus-outline')} onPress={() => { tap(); setWheel(false); onNote() }} onLongPress={() => { tap(); onHeading() }} hint="Press and hold for a heading" />
            <BarButton
              label={expanded ? 'Fewer tools' : 'More tools'}
              accent="#C5CEDB"
              glyph={ft(expanded ? 'chevron-down' : 'chevron-up')}
              active={expanded}
              onPress={() => {
                tap()
                setExpanded(!expanded)
              }}
            />
            <BarButton label="Hide the tool bar" accent="#9AA6B8" glyph={ft('x')} onPress={() => { tap(); setWheel(false); setOpen(false) }} />
          </ScrollView>
        </View>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  stack: { position: 'absolute', left: 0, right: 0, bottom: 10, alignItems: 'center', gap: 8 },
  bar: { maxWidth: '96%', borderRadius: 28, backgroundColor: BAR, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderTopColor: 'rgba(255,255,255,0.26)', shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 12 },
  row: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, paddingVertical: 7 },
  barBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  barTile: { width: 36, height: 36, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  glow: { shadowOpacity: 0.65, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 5 },
  stripe: { position: 'absolute', bottom: 4, width: 18, height: 4, borderRadius: 2, borderWidth: 0.5, borderColor: 'rgba(0,0,0,0.35)' },
  divider: { width: 1, height: 22, marginHorizontal: 3, backgroundColor: 'rgba(255,255,255,0.16)' },
  colorTile: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.3)' },
  colorDot: { width: 20, height: 20, borderRadius: 10, borderWidth: 2.5, borderColor: '#FFFFFF' },
  off: { opacity: 0.45 },
  panel: { borderRadius: 24, padding: 14, gap: 14, backgroundColor: BAR, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderTopColor: 'rgba(255,255,255,0.26)', shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 14 },
  section: { gap: 8 },
  sectionTitle: { fontFamily: fonts.sansSemi, fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', color: 'rgba(255,255,255,0.5)' },
  swatchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  swatch: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  swatchOn: { borderColor: '#FFFFFF' },
  swatchDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  more: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 32 },
  preview: { width: 44, height: 20, justifyContent: 'center' },
  previewLine: { width: '100%', borderRadius: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  gridBtn: { width: '25%', alignItems: 'center', gap: 4 },
  gridTile: { width: 48, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  gridText: { fontFamily: fonts.sansMedium, fontSize: 11, lineHeight: 14, color: 'rgba(255,255,255,0.75)' },
  gridTextOn: { color: '#FFFFFF', fontFamily: fonts.sansSemi },
  wheelWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  fab: { position: 'absolute', right: 12, bottom: 12, width: 52, height: 52, borderRadius: 26, backgroundColor: BAR, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center', elevation: 10, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
})
