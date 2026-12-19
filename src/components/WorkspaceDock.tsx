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
  accent: string
  active?: boolean
  disabled?: boolean
  stripe?: string
  onPress: () => void
  onLongPress?: () => void
  hint?: string
  children: (tint: string) => React.ReactNode
}

function Tool({ label, accent, active, disabled, stripe, onPress, onLongPress, hint, children }: ToolProps) {
  const tint = active ? '#0F1420' : disabled ? 'rgba(255,255,255,0.3)' : accent
  return (
    <PressScale
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      style={[styles.tool, disabled && styles.toolOff]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
    >
      <View style={[styles.tile, { backgroundColor: active ? accent : `${accent}2E` }, active && { shadowColor: accent }, active && styles.tileOn]}>
        {children(tint)}
        {stripe ? <View style={[styles.stripe, { backgroundColor: stripe }]} /> : null}
      </View>
      <Text style={[styles.toolText, active && styles.toolTextOn]} numberOfLines={1}>
        {label}
      </Text>
    </PressScale>
  )
}

const mc = (name: McIcon) => (tint: string) => <MaterialCommunityIcons name={name} size={22} color={tint} />
const ft = (name: FeatherIcon) => (tint: string) => <Feather name={name} size={20} color={tint} />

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
        <ScrollView horizontal showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {onStrip ? (
            <View style={styles.group}>
              <Tool label="Files" accent="#7FB4FF" active={stripOpen} onPress={() => { tap(); onStrip() }}>
                {ft('sidebar')}
              </Tool>
            </View>
          ) : null}
          <View style={styles.group}>
            {onSelect ? (
              <Tool label="Select" accent="#4DA3FF" active={selecting} onPress={() => { closePopup(); onSelect() }} hint="Drag over text or a picture in the document to collect it">
                {mc('cursor-text')}
              </Tool>
            ) : null}
            <Tool label="InkBox" accent="#FFD54A" onPress={() => { tap(); closePopup(); onNote() }} onLongPress={() => { tap(); closePopup(); onHeading() }} hint="Press and hold for a heading">
              {mc('note-plus-outline')}
            </Tool>
            <Tool label="Heading" accent="#FF9F5A" onPress={() => { tap(); closePopup(); onHeading() }}>
              {mc('format-title')}
            </Tool>
          </View>
          <View style={styles.group}>
            <Tool label="Pen" accent="#9FA8FF" active={pen === 'pen'} stripe={pen === 'pen' ? color : undefined} onPress={() => pick('pen')}>
              {mc('pen')}
            </Tool>
            <Tool label="Marker" accent="#FFE066" active={pen === 'highlight'} stripe={pen === 'highlight' ? color : undefined} onPress={() => pick('highlight')}>
              {mc('marker')}
            </Tool>
            <Tool label="Eraser" accent="#FF7A9A" active={pen === 'eraser'} onPress={() => pick('eraser')}>
              {mc('eraser')}
            </Tool>
            <PressScale onPress={() => toggle('color')} style={styles.tool} accessibilityRole="button" accessibilityLabel="Colour" accessibilityState={{ expanded: popup === 'color' }}>
              <View style={[styles.tile, styles.colorTile, popup === 'color' && styles.colorTileOn]}>
                <View style={[styles.colorDot, { backgroundColor: color }]} />
              </View>
              <Text style={[styles.toolText, popup === 'color' && styles.toolTextOn]}>Colour</Text>
            </PressScale>
            <Tool label="Size" accent="#4DD6C1" active={popup === 'size'} disabled={eraser} onPress={() => toggle('size')}>
              {mc('format-line-weight')}
            </Tool>
          </View>
          <View style={styles.group}>
            <Tool label="Undo" accent="#C5CEDB" disabled={!canUndo} onPress={() => { tap(); onUndo() }}>
              {mc('undo')}
            </Tool>
            <Tool label="Redo" accent="#C5CEDB" disabled={!canRedo} onPress={() => { tap(); onRedo() }}>
              {mc('redo')}
            </Tool>
          </View>
          <View style={styles.group}>
            <Tool label="Fit" accent="#8FD3FF" onPress={() => { tap(); onFit() }}>
              {ft('maximize')}
            </Tool>
            <Tool label="Out" accent="#8FD3FF" onPress={() => onZoom(1 / 1.25)}>
              {ft('zoom-out')}
            </Tool>
            <Tool label="In" accent="#8FD3FF" onPress={() => onZoom(1.25)}>
              {ft('zoom-in')}
            </Tool>
          </View>
          <View style={styles.group}>
            <Tool label="Hide" accent="#9AA6B8" onPress={() => { tap(); closePopup(); setOpen(false) }}>
              {ft('chevron-down')}
            </Tool>
          </View>
        </ScrollView>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  bar: { alignSelf: 'center', maxWidth: '100%', marginHorizontal: 6, marginVertical: 6, borderRadius: 30, backgroundColor: '#141A26', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', borderTopColor: 'rgba(255,255,255,0.28)', shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 10 },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, paddingVertical: 6, gap: 6 },
  group: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3, paddingVertical: 3, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.07)' },
  tool: { minWidth: 46, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'center', gap: 2 },
  toolOff: { opacity: 0.5 },
  tile: { width: 40, height: 36, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  tileOn: { shadowOpacity: 0.7, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  stripe: { position: 'absolute', bottom: 3, width: 20, height: 4, borderRadius: 2, borderWidth: 0.5, borderColor: 'rgba(0,0,0,0.35)' },
  toolText: { fontFamily: fonts.sansMedium, fontSize: 9.5, lineHeight: 12, color: 'rgba(255,255,255,0.72)' },
  toolTextOn: { color: '#FFFFFF', fontFamily: fonts.sansSemi },
  colorTile: { backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.25)' },
  colorTileOn: { borderColor: '#FFFFFF' },
  colorDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2.5, borderColor: '#FFFFFF' },
  fab: { position: 'absolute', right: 12, bottom: 12, width: 48, height: 48, borderRadius: 24, backgroundColor: '#141A26', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center', elevation: 8, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  popWrap: { position: 'absolute', left: 0, right: 0, bottom: 70, alignItems: 'center' },
  sizePanel: { width: 280, padding: 14, gap: 10, borderRadius: 20, backgroundColor: '#2A2F38', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', elevation: 12, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
  sizeTitle: { fontFamily: fonts.sansSemi, fontSize: 14, color: '#FFFFFF' },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 32 },
  previewBox: { height: 24, justifyContent: 'center' },
  previewLine: { borderRadius: 10, width: '100%' },
})
