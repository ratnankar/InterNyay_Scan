import { Feather, MaterialCommunityIcons } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { type ComponentProps, type ReactNode, useState } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Reanimated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ColorPopup } from '@/components/ColorPopup'
import { ColorDot, DOT, TRAY, ToolArt, type ToolId } from '@/components/MarkupTray'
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
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onFit: () => void
}

const PEN_SWATCHES = ['#FF3B30', '#2F80ED', '#34C759', '#111111', '#FF9500', '#AF52DE']
const MARK_SWATCHES = ['#FFCC00', '#7CF29A', '#FF9EC4', '#8FD3FF', '#FFB26B', '#D9C2FF']

// The tool bar looks and behaves like the Markup tray: a colour circle and the drawn tools in a strip,
// with the workspace actions on a slim bar underneath. The colour circle opens the colours and
// thickness just above the tray, and the colour wheel opens in the room above that, fully in view.
// Whether the bar is open is kept while the screen is open, so changing document does not fold it up.
const remembered = { open: true }

type Glyph = (tint: string) => ReactNode
const mc =
  (name: McIcon, size = 22): Glyph =>
  (tint) => <MaterialCommunityIcons name={name} size={size} color={tint} />
const ft =
  (name: FeatherIcon, size = 21): Glyph =>
  (tint) => <Feather name={name} size={size} color={tint} />

function Action({ label, glyph, active, disabled, onPress, hint }: { label: string; glyph: Glyph; active?: boolean; disabled?: boolean; onPress: () => void; hint?: string }) {
  const tint = disabled ? 'rgba(255,255,255,0.28)' : active ? TRAY.blue : TRAY.text
  return (
    <PressScale
      onPress={onPress}
      disabled={disabled}
      style={[styles.action, active && styles.actionOn]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
    >
      {glyph(tint)}
    </PressScale>
  )
}

const TOOLS: { id: DockPen; tool: ToolId; label: string }[] = [
  { id: 'pen', tool: 'pen', label: 'Pen' },
  { id: 'highlight', tool: 'highlight', label: 'Marker' },
  { id: 'eraser', tool: 'eraser', label: 'Eraser' },
]

export function WorkspaceDock({ stripOpen, onStrip, selecting, onSelect, pen, onPen, color, onColor, size, sizeRange, onSize, onNote, canUndo, canRedo, onUndo, onRedo, onFit }: Props) {
  const { width: screenW, height: screenH } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const [open, setOpenState] = useState(remembered.open)
  const [options, setOptions] = useState(false)
  const [wheel, setWheel] = useState(false)
  const [trayH, setTrayH] = useState(0)
  const eraser = pen === 'eraser'
  const highlighter = pen === 'highlight'
  const setOpen = (v: boolean) => {
    remembered.open = v
    setOpenState(v)
  }
  const closePops = () => {
    setOptions(false)
    setWheel(false)
  }
  const pick = (id: DockPen) => {
    closePops()
    onPen(id)
  }
  const swatches = highlighter ? MARK_SWATCHES : PEN_SWATCHES
  const span = Math.max(0.0001, sizeRange[1] - sizeRange[0])
  const previewH = 2 + ((Math.min(Math.max(size, sizeRange[0]), sizeRange[1]) - sizeRange[0]) / span) * 16
  const popW = Math.min(screenW - 24, 420)
  const toolW = Math.max(30, Math.min(54, Math.floor((screenW - 12 - 10 - DOT - 6 - 24) / 3)))
  const stripH = Math.round(toolW * 1.5)
  const above = trayH + 8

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
        <View style={[styles.fabDot, { backgroundColor: color }]} />
      </PressScale>
    )
  }

  return (
    <>
      {options || wheel ? <Pressable style={StyleSheet.absoluteFill} onPress={() => (wheel ? setWheel(false) : setOptions(false))} accessibilityLabel="Close" /> : null}

      {wheel ? (
        <View style={[styles.popWrap, { bottom: above }]} pointerEvents="box-none">
          <ColorPopup maxH={Math.max(240, screenH - above - insets.top - 24)} value={color} onPick={onColor} onClose={() => setWheel(false)} title={highlighter ? 'Highlighter colour' : 'Pen colour'} />
        </View>
      ) : null}

      {options && !wheel ? (
        <View style={[styles.popWrap, { bottom: above }]} pointerEvents="box-none">
          <Reanimated.View entering={FadeInDown.duration(150)} exiting={FadeOutDown.duration(110)} style={[styles.pop, { width: popW }]}>
            {eraser ? (
              <Text style={styles.hint}>Rub over your pen or marker strokes to remove them. Text and the document itself are never erased.</Text>
            ) : (
              <>
                <View style={styles.swatches}>
                  {swatches.map((c) => (
                    <PressScale
                      key={c}
                      onPress={() => {
                        tap()
                        onColor(c)
                      }}
                      style={[styles.swatch, { backgroundColor: c }, color.toLowerCase() === c.toLowerCase() && styles.swatchOn]}
                      accessibilityRole="button"
                      accessibilityLabel={`Colour ${c}`}
                      accessibilityState={{ selected: color.toLowerCase() === c.toLowerCase() }}
                    />
                  ))}
                  <PressScale
                    onPress={() => {
                      tap()
                      setWheel(true)
                    }}
                    style={[styles.swatch, styles.more]}
                    accessibilityRole="button"
                    accessibilityLabel="More colours"
                  >
                    <Feather name="plus" size={16} color="#FFFFFF" />
                  </PressScale>
                </View>
                <View style={styles.sizeRow}>
                  <Feather name="minus" size={16} color={TRAY.sub} />
                  <Slider
                    style={styles.slider}
                    minimumValue={sizeRange[0]}
                    maximumValue={sizeRange[1]}
                    value={size}
                    onValueChange={onSize}
                    minimumTrackTintColor={TRAY.blue}
                    maximumTrackTintColor="rgba(255,255,255,0.25)"
                    thumbTintColor="#FFFFFF"
                    accessibilityLabel="Thickness"
                  />
                  <Feather name="plus" size={16} color={TRAY.sub} />
                  <View style={styles.preview}>
                    <View style={[styles.previewLine, { height: previewH, backgroundColor: color, opacity: highlighter ? 0.6 : 1 }]} />
                  </View>
                </View>
              </>
            )}
          </Reanimated.View>
        </View>
      ) : null}

      <View style={[styles.tray, { paddingBottom: insets.bottom }]} onLayout={(e) => setTrayH(e.nativeEvent.layout.height)}>
        <View style={[styles.strip, { height: stripH }]}>
          <ColorDot
            color={eraser ? '#3A4254' : color}
            top={Math.round((stripH - DOT) / 2)}
            onPress={() => {
              tap()
              setWheel(false)
              setOptions((v) => !v)
            }}
          />
          <View style={styles.tools}>
            {TOOLS.map((t) => {
              const on = pen === t.id
              return (
                <PressScale
                  key={t.id}
                  onPress={() => {
                    tap()
                    pick(t.id)
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t.label}
                  accessibilityState={{ selected: on }}
                  style={{ width: toolW, marginTop: on ? 0 : Math.round(toolW * 0.2) }}
                >
                  <ToolArt tool={t.tool} color={color} w={toolW} />
                </PressScale>
              )
            })}
          </View>
        </View>

        <View style={styles.bar}>
          {onStrip ? <Action label="Files" glyph={ft('sidebar')} active={stripOpen} onPress={() => { tap(); closePops(); onStrip() }} hint="Show or hide the documents on the left" /> : null}
          {onSelect ? <Action label="Select" glyph={mc('cursor-text')} active={selecting} onPress={() => { closePops(); onSelect() }} hint="Drag over text or a picture in the document to collect it" /> : null}
          <Action label="InkBox" glyph={mc('note-plus-outline')} onPress={() => { tap(); closePops(); onNote() }} />
          <Action label="Undo" glyph={mc('undo')} disabled={!canUndo} onPress={() => { tap(); onUndo() }} />
          <Action label="Redo" glyph={mc('redo')} disabled={!canRedo} onPress={() => { tap(); onRedo() }} />
          <Action label="Fit" glyph={ft('maximize')} onPress={() => { tap(); closePops(); onFit() }} />
          <Action label="Hide the tool bar" glyph={ft('x')} onPress={() => { tap(); closePops(); setOpen(false) }} />
        </View>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  tray: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: TRAY.bg, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 8, borderTopWidth: 1, borderColor: TRAY.line, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: -4 }, elevation: 14 },
  strip: { flexDirection: 'row', alignItems: 'flex-start', overflow: 'hidden', paddingLeft: 12, paddingRight: 10 },
  tools: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-evenly' },
  bar: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: TRAY.line },
  action: { width: 44, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  actionOn: { backgroundColor: 'rgba(94,155,245,0.18)' },
  popWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pop: { padding: 12, gap: 12, borderRadius: 16, backgroundColor: 'rgba(38,38,41,0.98)', borderWidth: 1, borderColor: TRAY.line },
  hint: { fontFamily: fonts.sansMedium, fontSize: 13, lineHeight: 18, color: 'rgba(255,255,255,0.7)' },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 10 },
  swatch: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  swatchOn: { borderWidth: 3, borderColor: TRAY.blue },
  more: { backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 32 },
  preview: { width: 44, height: 20, justifyContent: 'center' },
  previewLine: { width: '100%', borderRadius: 10 },
  fabDot: { position: 'absolute', right: 9, bottom: 9, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: TRAY.bg },
  fab: { position: 'absolute', right: 12, bottom: 14, width: 52, height: 52, borderRadius: 26, backgroundColor: TRAY.bg, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center', elevation: 10, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
})
