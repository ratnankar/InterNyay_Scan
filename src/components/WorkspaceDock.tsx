import { Feather, MaterialCommunityIcons } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { type ComponentProps, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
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

type ToolProps = {
  label: string
  iconOnly?: boolean
  active?: boolean
  disabled?: boolean
  onPress: () => void
  onLongPress?: () => void
  hint?: string
  children: React.ReactNode
}

function Tool({ label, iconOnly, active, disabled, onPress, onLongPress, hint, children }: ToolProps) {
  return (
    <PressScale
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      style={[styles.tool, iconOnly && styles.toolIcon, active && styles.toolOn, disabled && styles.toolOff]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
    >
      <View style={styles.glyph}>{children}</View>
      {iconOnly ? null : (
        <Text style={[styles.toolText, active && styles.toolTextOn]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </PressScale>
  )
}

const mc = (name: McIcon, on?: boolean, off?: boolean) => <MaterialCommunityIcons name={name} size={21} color={on ? '#FFFFFF' : off ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.92)'} />
const ft = (name: FeatherIcon, on?: boolean, off?: boolean) => <Feather name={name} size={20} color={on ? '#FFFFFF' : off ? 'rgba(255,255,255,0.3)' : 'rgba(255,255,255,0.92)'} />

export function WorkspaceDock({ stripOpen, onStrip, selecting, onSelect, pen, onPen, color, onColor, size, sizeRange, onSize, onNote, onHeading, canUndo, canRedo, onUndo, onRedo, onFit, onZoom }: Props) {
  const [open, setOpen] = useState(true)
  const [popup, setPopup] = useState<'color' | 'size' | null>(null)
  const eraser = pen === 'eraser'
  const closePopup = () => setPopup(null)
  const toggle = (next: 'color' | 'size') => {
    tap()
    setPopup((cur) => (cur === next ? null : next))
  }
  const pick = (id: DockPen) => {
    closePopup()
    onPen(id)
  }
  const span = Math.max(0.0001, sizeRange[1] - sizeRange[0])
  const previewH = 2 + ((Math.min(Math.max(size, sizeRange[0]), sizeRange[1]) - sizeRange[0]) / span) * 16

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
      {popup ? <Pressable style={StyleSheet.absoluteFill} onPress={closePopup} accessibilityLabel="Close" /> : null}
      {popup === 'color' ? (
        <View style={styles.popWrap} pointerEvents="box-none">
          <ColorPopup value={color} onPick={onColor} onClose={closePopup} title={pen === 'highlight' ? 'Highlighter colour' : 'Pen colour'} />
        </View>
      ) : null}
      {popup === 'size' ? (
        <View style={styles.popWrap} pointerEvents="box-none">
          <View style={styles.sizePanel}>
            <Text style={styles.sizeTitle}>{pen === 'highlight' ? 'Highlighter thickness' : 'Pen thickness'}</Text>
            <View style={styles.sizeRow}>
              <Feather name="minus" size={16} color="rgba(255,255,255,0.7)" />
              <Slider
                style={styles.slider}
                minimumValue={sizeRange[0]}
                maximumValue={sizeRange[1]}
                value={size}
                onValueChange={onSize}
                minimumTrackTintColor={ACCENT}
                maximumTrackTintColor="rgba(255,255,255,0.25)"
                thumbTintColor="#FFFFFF"
                accessibilityLabel="Thickness"
              />
              <Feather name="plus" size={16} color="rgba(255,255,255,0.7)" />
            </View>
            <View style={styles.previewBox}>
              <View style={[styles.previewLine, { height: previewH, backgroundColor: color, opacity: pen === 'highlight' ? 0.55 : 1 }]} />
            </View>
          </View>
        </View>
      ) : null}
      <View style={styles.bar}>
        <ScrollView horizontal style={styles.scrollView} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {onStrip ? (
            <>
              <Tool label="Files" active={stripOpen} onPress={() => { tap(); onStrip() }}>
                {ft('sidebar', stripOpen)}
              </Tool>
              <View style={styles.sep} />
            </>
          ) : null}
          {onSelect ? (
            <Tool label="Select" active={selecting} onPress={() => { closePopup(); onSelect() }} hint="Drag over text or a picture in the document to collect it">
              {mc('cursor-text', selecting)}
            </Tool>
          ) : null}
          <Tool label="InkBox" onPress={() => { tap(); closePopup(); onNote() }} onLongPress={() => { tap(); closePopup(); onHeading() }} hint="Press and hold for a heading">
            {mc('note-plus-outline')}
          </Tool>
          <Tool label="Heading" onPress={() => { tap(); closePopup(); onHeading() }}>
            {mc('format-title')}
          </Tool>
          <View style={styles.sep} />
          <Tool label="Pen" active={pen === 'pen'} onPress={() => pick('pen')}>
            {mc('pen', pen === 'pen')}
          </Tool>
          <Tool label="Marker" active={pen === 'highlight'} onPress={() => pick('highlight')}>
            {mc('marker', pen === 'highlight')}
          </Tool>
          <Tool label="Eraser" active={pen === 'eraser'} onPress={() => pick('eraser')}>
            {mc('eraser', pen === 'eraser')}
          </Tool>
          <Tool label="Colour" active={popup === 'color'} onPress={() => toggle('color')}>
            <View style={[styles.colorDot, { backgroundColor: color }]} />
          </Tool>
          <Tool label="Size" active={popup === 'size'} disabled={eraser} onPress={() => toggle('size')}>
            {mc('format-line-weight', popup === 'size', eraser)}
          </Tool>
          <View style={styles.sep} />
          <Tool label="Undo" disabled={!canUndo} onPress={() => { tap(); onUndo() }}>
            {mc('undo', false, !canUndo)}
          </Tool>
          <Tool label="Redo" disabled={!canRedo} onPress={() => { tap(); onRedo() }}>
            {mc('redo', false, !canRedo)}
          </Tool>
          <View style={styles.sep} />
          <Tool label="Fit" onPress={() => { tap(); onFit() }}>
            {ft('maximize')}
          </Tool>
          <Tool label="Out" onPress={() => onZoom(1 / 1.25)}>
            {ft('zoom-out')}
          </Tool>
          <Tool label="In" onPress={() => onZoom(1.25)}>
            {ft('zoom-in')}
          </Tool>
        </ScrollView>
        <View style={styles.sep} />
        <Tool label="Hide the tool bar" iconOnly onPress={() => { tap(); closePopup(); setOpen(false) }}>
          {ft('chevron-down')}
        </Tool>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  bar: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', height: 62, flexGrow: 0, flexShrink: 0, maxWidth: '100%', paddingRight: 8, marginHorizontal: 6, marginVertical: 6, borderRadius: 28, backgroundColor: '#1F2530', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
  scrollView: { flexGrow: 0, flexShrink: 1, height: 56 },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  tool: { minWidth: 44, height: 46, paddingHorizontal: 4, marginHorizontal: 1, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  toolIcon: { minWidth: 40, width: 40, height: 40, borderRadius: 20, paddingHorizontal: 0 },
  toolOn: { backgroundColor: ACCENT },
  toolOff: { opacity: 0.55 },
  glyph: { height: 24, alignItems: 'center', justifyContent: 'center' },
  toolText: { fontFamily: fonts.sansMedium, fontSize: 9.5, lineHeight: 12, color: 'rgba(255,255,255,0.7)' },
  toolTextOn: { color: '#FFFFFF' },
  sep: { width: 1, height: 26, marginHorizontal: 5, backgroundColor: 'rgba(255,255,255,0.16)' },
  colorDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2.5, borderColor: '#FFFFFF' },
  fab: { position: 'absolute', right: 12, bottom: 12, width: 48, height: 48, borderRadius: 24, backgroundColor: '#1F2530', alignItems: 'center', justifyContent: 'center', elevation: 8, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  popWrap: { position: 'absolute', left: 0, right: 0, bottom: 78, alignItems: 'center' },
  sizePanel: { width: 280, padding: 14, gap: 10, borderRadius: 20, backgroundColor: '#2A2F38', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', elevation: 12, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  sizeTitle: { fontFamily: fonts.sansSemi, fontSize: 14, color: '#FFFFFF' },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 32 },
  previewBox: { height: 24, justifyContent: 'center' },
  previewLine: { borderRadius: 10, width: '100%' },
})
