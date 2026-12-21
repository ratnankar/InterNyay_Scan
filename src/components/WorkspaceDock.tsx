import { Feather, MaterialCommunityIcons } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { type ComponentProps, type ReactNode, useState } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Reanimated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ColorPopup } from '@/components/ColorPopup'
import { ColorDot, ToolArt, type ToolId } from '@/components/MarkupTray'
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

const BAR = '#3B5069'
const BAR_LINE = 'rgba(255,255,255,0.14)'
const INK = '#FFFFFF'
const INK_DIM = 'rgba(255,255,255,0.32)'
const ACCENT = '#8CC8FF'
const WIDE = 700
const PEN_SWATCHES = ['#1F5BFF', '#F02B2B', '#1FA83C', '#FFD60A', '#111111']
const MARK_SWATCHES = ['#FFE14A', '#7CF29A', '#FF9EC4', '#8FD3FF', '#FFB26B']

const remembered = { open: true }

type Glyph = (tint: string) => ReactNode
const mc =
  (name: McIcon, size = 22): Glyph =>
  (tint) => <MaterialCommunityIcons name={name} size={size} color={tint} />
const ft =
  (name: FeatherIcon, size = 20): Glyph =>
  (tint) => <Feather name={name} size={size} color={tint} />

function Action({ label, caption, glyph, active, disabled, onPress, hint }: { label: string; caption?: string; glyph: Glyph; active?: boolean; disabled?: boolean; onPress: () => void; hint?: string }) {
  const tint = disabled ? INK_DIM : active ? ACCENT : INK
  return (
    <PressScale
      onPress={onPress}
      disabled={disabled}
      style={[styles.action, caption ? styles.actionCaptioned : null, active && styles.actionOn]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
    >
      {glyph(tint)}
      {caption ? <Text style={[styles.caption, { color: tint }]}>{caption}</Text> : null}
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
  const wide = screenW >= WIDE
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
  const popW = Math.min(screenW - 24, 380)
  const toolW = wide ? 34 : 30
  const rowH = wide ? 54 : 48
  const swatchD = wide ? 26 : 23
  const above = trayH + 8
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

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
        <Feather name="edit-3" size={18} color="#FFFFFF" />
        <View style={[styles.fabDot, { backgroundColor: color }]} />
      </PressScale>
    )
  }

  const selectTile = onSelect ? (
    <PressScale
      onPress={() => {
        closePops()
        onSelect()
      }}
      style={[styles.tile, selecting && styles.tileOn]}
      accessibilityRole="button"
      accessibilityLabel="Text select"
      accessibilityHint="Drag over text or a picture in the document to collect it"
      accessibilityState={{ selected: !!selecting }}
    >
      <MaterialCommunityIcons name="cursor-text" size={18} color={selecting ? '#23364D' : INK} />
      <Text style={[styles.tileText, selecting && { color: '#23364D' }]}>Text{'\n'}Select</Text>
    </PressScale>
  ) : null

  const toolRow = (
    <View style={styles.tools}>
      {TOOLS.map((t) => {
        const on = !selecting && pen === t.id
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
            style={{ width: toolW, marginTop: on ? 3 : Math.round(toolW * 0.42) }}
          >
            <ToolArt tool={t.tool} color={color} w={toolW} />
          </PressScale>
        )
      })}
    </View>
  )

  const colorRow = (
    <View style={styles.colors}>
      {eraser
        ? null
        : swatches.map((c) => {
            const on = same(color, c)
            return (
              <PressScale
                key={c}
                onPress={() => {
                  tap()
                  closePops()
                  onColor(c)
                }}
                hitSlop={4}
                style={[styles.swatch, { width: swatchD, height: swatchD, borderRadius: swatchD / 2, backgroundColor: c }, on && styles.swatchOn]}
                accessibilityRole="button"
                accessibilityLabel={`Colour ${c}`}
                accessibilityState={{ selected: on }}
              />
            )
          })}
      <ColorDot
        color={eraser ? '#6B7A8E' : color}
        size={swatchD + 2}
        top={0}
        onPress={() => {
          tap()
          setOptions(false)
          setWheel((v) => !v)
        }}
      />
      <PressScale
        onPress={() => {
          tap()
          setWheel(false)
          setOptions((v) => !v)
        }}
        hitSlop={6}
        style={[styles.thickness, options && styles.actionOn]}
        accessibilityRole="button"
        accessibilityLabel="Thickness"
      >
        <View style={[styles.bar3, { backgroundColor: eraser ? INK : color, height: 2 }]} />
        <View style={[styles.bar3, { backgroundColor: eraser ? INK : color, height: 4 }]} />
        <View style={[styles.bar3, { backgroundColor: eraser ? INK : color, height: 6 }]} />
      </PressScale>
    </View>
  )

  const actions = (
    <View style={styles.actions}>
      {onStrip ? <Action label="Files" caption={wide ? 'Files' : undefined} glyph={ft('sidebar')} active={stripOpen} onPress={() => { tap(); closePops(); onStrip() }} hint="Show or hide the documents on the left" /> : null}
      <Action label="InkBox" caption={wide ? 'New InkBox' : undefined} glyph={mc('note-plus-outline')} onPress={() => { tap(); closePops(); onNote() }} />
      <Action label="Undo" caption={wide ? 'Undo' : undefined} glyph={mc('undo')} disabled={!canUndo} onPress={() => { tap(); onUndo() }} />
      <Action label="Redo" caption={wide ? 'Redo' : undefined} glyph={mc('redo')} disabled={!canRedo} onPress={() => { tap(); onRedo() }} />
      <Action label="Fit" caption={wide ? 'Fit' : undefined} glyph={ft('maximize')} onPress={() => { tap(); closePops(); onFit() }} />
      <Action label="Hide the tool bar" glyph={ft('x', 22)} onPress={() => { tap(); closePops(); setOpen(false) }} />
    </View>
  )

  return (
    <>
      {options || wheel ? <Pressable style={StyleSheet.absoluteFill} onPress={closePops} accessibilityLabel="Close" /> : null}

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
                <View style={styles.preview}>
                  <View style={[styles.previewLine, { height: previewH, backgroundColor: color, opacity: highlighter ? 0.6 : 1 }]} />
                </View>
              </View>
            )}
          </Reanimated.View>
        </View>
      ) : null}

      <View style={[styles.tray, { paddingBottom: insets.bottom }]} onLayout={(e) => setTrayH(e.nativeEvent.layout.height)}>
        {wide ? (
          <View style={[styles.row, { height: rowH }]}>
            <View style={styles.left}>
              {selectTile}
              {toolRow}
            </View>
            {colorRow}
            <View style={styles.spacer} />
            {actions}
          </View>
        ) : (
          <>
            <View style={[styles.row, { height: rowH }]}>
              <View style={styles.left}>
                {selectTile}
                {toolRow}
              </View>
              {colorRow}
            </View>
            <View style={styles.rowActions}>{actions}</View>
          </>
        )}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  tray: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: BAR, borderTopLeftRadius: 14, borderTopRightRadius: 14, borderTopWidth: 1, borderColor: BAR_LINE, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: -3 }, elevation: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 10, overflow: 'hidden' },
  rowActions: { height: 40, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: BAR_LINE, justifyContent: 'center' },
  left: { flexDirection: 'row', alignItems: 'flex-start', alignSelf: 'stretch', gap: 8, paddingTop: 5 },
  tools: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, overflow: 'hidden', alignSelf: 'stretch' },
  tile: { width: 50, height: 40, borderRadius: 7, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 3, paddingHorizontal: 2, marginTop: 3 },
  tileOn: { backgroundColor: '#F2F5FA' },
  tileText: { fontFamily: fonts.sansMedium, fontSize: 9, lineHeight: 10, color: INK },
  colors: { flexDirection: 'row', alignItems: 'center', gap: 9, marginLeft: 12, alignSelf: 'stretch', paddingBottom: 2 },
  swatch: { borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.35)' },
  swatchOn: { borderWidth: 2.5, borderColor: '#FFFFFF' },
  thickness: { width: 30, height: 30, borderRadius: 8, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 2.5 },
  bar3: { width: 4, borderRadius: 2 },
  spacer: { flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: 6, alignSelf: 'stretch' },
  action: { minWidth: 40, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  actionCaptioned: { height: 44, minWidth: 52, gap: 1 },
  actionOn: { backgroundColor: 'rgba(140,200,255,0.2)' },
  caption: { fontFamily: fonts.sansMedium, fontSize: 10 },
  popWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pop: { padding: 12, gap: 12, borderRadius: 14, backgroundColor: 'rgba(40,58,80,0.98)', borderWidth: 1, borderColor: BAR_LINE },
  hint: { fontFamily: fonts.sansMedium, fontSize: 13, lineHeight: 18, color: 'rgba(255,255,255,0.75)' },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 32 },
  preview: { width: 44, height: 20, justifyContent: 'center' },
  previewLine: { width: '100%', borderRadius: 10 },
  fabDot: { position: 'absolute', right: 9, bottom: 9, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: BAR },
  fab: { position: 'absolute', right: 12, bottom: 14, width: 44, height: 44, borderRadius: 22, backgroundColor: BAR, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center', elevation: 10, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
})
