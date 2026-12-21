import { Feather, MaterialCommunityIcons } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { Canvas, Circle, LinearGradient, Path, RoundedRect, SweepGradient, vec } from '@shopify/react-native-skia'
import { type ComponentProps, type ReactNode, useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Reanimated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ColorPopup } from '@/components/ColorPopup'
import { PressScale } from '@/components/PressScale'
import { fonts } from '@/theme'
import { tap } from '@/utils/haptics'

type DockPen = 'pen' | 'highlight' | 'eraser'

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
  onReserve?: (height: number) => void
}

const BAR = '#595B5F'
const BAR_LINE = 'rgba(255,255,255,0.12)'
const INK = '#FFFFFF'
const INK_DIM = 'rgba(255,255,255,0.32)'
const BLUE_INK = '#B9D4FF'
const BLUE_FILL = 'rgba(92,146,222,0.46)'
const BLUE_EDGE = 'rgba(150,192,255,0.6)'
const SELECT_INK = '#22344B'
const WIDE = 760
const WHEEL = ['#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE', '#007AFF', '#AF52DE', '#FF2D92', '#FF3B30']
const PEN_SWATCHES = ['#1F55E8', '#EE3B3B', '#17A86B', '#FDB827', '#0B1426']
const MARK_SWATCHES = ['#FFE14A', '#7CF29A', '#FF9EC4', '#8FD3FF', '#FFB26B']

const remembered = { open: true }

type Glyph = (tint: string) => ReactNode
const mc =
  (name: McIcon, size = 18): Glyph =>
  (tint) => <MaterialCommunityIcons name={name} size={size} color={tint} />
const ft =
  (name: FeatherIcon, size = 18): Glyph =>
  (tint) => <Feather name={name} size={size} color={tint} />

type Sizes = { u: number }

function Action({ label, caption, glyph, disabled, onPress, u }: { label: string; caption: string; glyph: Glyph; disabled?: boolean; onPress: () => void } & Sizes) {
  const tint = disabled ? INK_DIM : INK
  return (
    <PressScale onPress={onPress} disabled={disabled} style={[styles.action, { minWidth: Math.round(42 * u), height: Math.round(47 * u) }]} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}>
      {glyph(tint)}
      <Text style={[styles.caption, { color: tint }]}>{caption}</Text>
    </PressScale>
  )
}

function Tile({ label, glyph, tone, onPress, hint, u, small }: { label: string; glyph: Glyph; tone: 'idle' | 'blue' | 'white'; onPress: () => void; hint?: string; small?: boolean } & Sizes) {
  const tint = tone === 'white' ? SELECT_INK : tone === 'blue' ? BLUE_INK : INK
  return (
    <PressScale
      onPress={onPress}
      style={[styles.tile, { width: Math.round(53 * u), height: Math.round(47 * u) }, tone === 'blue' && styles.tileBlue, tone === 'white' && styles.tileWhite]}
      accessibilityRole="button"
      accessibilityLabel={label.replace('\n', ' ')}
      accessibilityHint={hint}
      accessibilityState={{ selected: tone !== 'idle' }}
    >
      {glyph(tint)}
      <Text style={[small ? styles.tileSmall : styles.tileText, { color: tint }]}>{label}</Text>
    </PressScale>
  )
}

function Divider({ u }: Sizes) {
  return <View style={[styles.divider, { height: Math.round(32 * u), marginHorizontal: Math.round(9 * u) }]} />
}

function Wheel({ color, size, onPress }: { color: string; size: number; onPress: () => void }) {
  const c = size / 2
  return (
    <PressScale onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel="More colours" style={{ width: size, height: size }}>
      <Canvas style={{ width: size, height: size }} pointerEvents="none">
        <Circle cx={c} cy={c} r={c}>
          <SweepGradient c={vec(c, c)} colors={WHEEL} />
        </Circle>
        <Circle cx={c} cy={c} r={size * 0.25} color={color} />
      </Canvas>
    </PressScale>
  )
}

const SLOT_W = 34

function ToolArt({ tool, h }: { tool: DockPen; h: number }) {
  return (
    <Canvas style={{ width: SLOT_W, height: h }} pointerEvents="none">
      {tool === 'pen' ? (
        <>
          <Path path="M17 0 L23 22 L11 22 Z">
            <LinearGradient start={vec(11, 0)} end={vec(23, 0)} colors={['#F4F6F8', '#B7BCC4', '#7B808A', '#5D626B']} positions={[0, 0.35, 0.75, 1]} />
          </Path>
          <Path path="M17 0 L18.3 4.6 L15.7 4.6 Z" color="#2A2B2F" />
          <RoundedRect x={9.5} y={20} width={15} height={5} r={1.5}>
            <LinearGradient start={vec(9.5, 0)} end={vec(24.5, 0)} colors={['#E9ECF0', '#9EA3AB', '#6A6F78']} />
          </RoundedRect>
          <RoundedRect x={9.5} y={24} width={15} height={h} r={6}>
            <LinearGradient start={vec(9.5, 0)} end={vec(24.5, 0)} colors={['#74767E', '#3A3B41', '#1B1C20', '#101114']} positions={[0, 0.35, 0.75, 1]} />
          </RoundedRect>
          <RoundedRect x={12} y={28} width={2} height={44} r={1} color="rgba(255,255,255,0.22)" />
          <RoundedRect x={14.2} y={38} width={5.6} height={17} r={2.8}>
            <LinearGradient start={vec(14.2, 0)} end={vec(19.8, 0)} colors={['#FF6A60', '#E63A33', '#B82223']} />
          </RoundedRect>
          <RoundedRect x={15.2} y={40} width={1.2} height={9} r={0.6} color="rgba(255,255,255,0.4)" />
        </>
      ) : null}
      {tool === 'highlight' ? (
        <>
          <Path path="M9 15 L9 9 L19 0 L25 3 L25 15 Z">
            <LinearGradient start={vec(0, 0)} end={vec(0, 15)} colors={['#FF9084', '#EB4A40']} />
          </Path>
          <Path path="M19 0 L25 3 L25 6.5 L19 3.5 Z" color="rgba(255,255,255,0.3)" />
          <RoundedRect x={8.5} y={14} width={17} height={10} r={2}>
            <LinearGradient start={vec(8.5, 0)} end={vec(25.5, 0)} colors={['#34353B', '#18191C', '#101114']} />
          </RoundedRect>
          <Path path="M9.5 15.5 L24.5 15.5" style="stroke" strokeWidth={0.8} color="rgba(255,255,255,0.22)" />
          <Path path="M8.5 24 L25.5 24 L28 120 L6 120 Z">
            <LinearGradient start={vec(6, 0)} end={vec(28, 0)} colors={['#6A6C73', '#46484E', '#2E2F34', '#232428']} positions={[0, 0.3, 0.75, 1]} />
          </Path>
          <RoundedRect x={12.5} y={36} width={9} height={24} r={3} color="rgba(255,255,255,0.12)" />
          <Path path="M11.5 26 L13 26 L13.6 120 L10.6 120 Z" color="rgba(255,255,255,0.14)" />
        </>
      ) : null}
      {tool === 'eraser' ? (
        <>
          <RoundedRect x={6} y={21} width={22} height={h} r={3}>
            <LinearGradient start={vec(6, 0)} end={vec(28, 0)} colors={['#5A5C63', '#3A3B41', '#26272B']} />
          </RoundedRect>
          <RoundedRect x={6} y={21} width={22} height={3.5} r={1} color="#16171A" />
          <RoundedRect x={9} y={30} width={2.2} height={50} r={1.1} color="rgba(255,255,255,0.14)" />
          <RoundedRect x={6} y={0} width={22} height={25} r={5.5}>
            <LinearGradient start={vec(0, 0)} end={vec(0, 25)} colors={['#FBF8EE', '#E7E0CC']} />
          </RoundedRect>
          <RoundedRect x={8.5} y={3} width={3} height={16} r={1.5} color="rgba(255,255,255,0.7)" />
          <RoundedRect x={6} y={20.5} width={22} height={4.5} r={2} color="rgba(120,108,80,0.18)" />
        </>
      ) : null}
    </Canvas>
  )
}

const TOOLS: { id: DockPen; label: string }[] = [
  { id: 'pen', label: 'Pen' },
  { id: 'highlight', label: 'Marker' },
  { id: 'eraser', label: 'Eraser' },
]

export function WorkspaceDock({ stripOpen, onStrip, selecting, onSelect, pen, onPen, color, onColor, size, sizeRange, onSize, onNote, canUndo, canRedo, onUndo, onRedo, onFit, onReserve }: Props) {
  const { width: screenW, height: screenH } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const [open, setOpenState] = useState(remembered.open)
  const [options, setOptions] = useState(false)
  const [wheel, setWheel] = useState(false)
  const [trayH, setTrayH] = useState(0)
  const wide = screenW >= WIDE
  const u = wide ? 1 : 0.84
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
  const span = Math.max(0.0001, sizeRange[1] - sizeRange[0])
  const previewH = 2 + ((Math.min(Math.max(size, sizeRange[0]), sizeRange[1]) - sizeRange[0]) / span) * 16
  const popW = Math.min(screenW - 24, 380)
  const rowH = wide ? 73 : 62
  const slot = Math.round(30 * u)
  const dot = Math.round(22 * u)
  // On a phone the first row (select, pens, colours) has to fit the screen, so the number of colour swatches follows
  // from the room left after everything else in the row.
  const swatchCount = (() => {
    if (wide) return 5
    const room = screenW - 16 - 2 - 26
    const fixed =
      (onSelect ? Math.round(53 * u) : 0) +
      (onSelect ? 2 : 1) * (Math.round(18 * u) + 1) +
      TOOLS.length * Math.round(SLOT_W * u) +
      Math.round(1 * u) +
      dot +
      19 +
      Math.round(17 * u)
    const each = slot + 5
    return Math.max(2, Math.min(5, Math.floor((room - fixed - 2 * 5) / each)))
  })()
  const swatches = (highlighter ? MARK_SWATCHES : PEN_SWATCHES).slice(0, swatchCount)
  const lift = Math.max(insets.bottom, 8) + 10
  const above = trayH + lift + 8
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

  useEffect(() => {
    onReserve?.(open ? trayH + lift : 44 + lift)
  }, [open, trayH, lift, onReserve])

  if (!open) {
    return (
      <PressScale
        onPress={() => {
          tap()
          setOpen(true)
        }}
        style={[styles.fab, { bottom: lift }]}
        accessibilityRole="button"
        accessibilityLabel="Show the tool bar"
      >
        <Feather name="edit-3" size={18} color="#FFFFFF" />
        <View style={[styles.fabDot, { backgroundColor: color }]} />
      </PressScale>
    )
  }

  const filesTile = onStrip ? (
    <Tile
      label="Files"
      glyph={ft('sidebar', 19)}
      tone={stripOpen ? 'blue' : 'idle'}
      u={u}
      hint="Show or hide the documents on the left"
      onPress={() => {
        tap()
        closePops()
        onStrip()
      }}
    />
  ) : null

  const selectTile = onSelect ? (
    <Tile
      label={'Text\nSelect'}
      small
      glyph={mc('cursor-text', 19)}
      tone={selecting ? 'white' : 'idle'}
      u={u}
      hint="Drag over text or a picture in the document to collect it"
      onPress={() => {
        closePops()
        onSelect()
      }}
    />
  ) : null

  const toolRow = (
    <View style={[styles.tools, { height: rowH }]}>
      {TOOLS.map((t) => {
        const on = !selecting && pen === t.id
        const top = on ? 14 : 22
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
            style={{ width: Math.round(SLOT_W * u), marginTop: Math.round(top * u) }}
          >
            <View style={{ transform: [{ scale: u }], transformOrigin: 'top center' }}>
              <ToolArt tool={t.id} h={rowH} />
            </View>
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
                hitSlop={3}
                style={[styles.ring, { width: slot, height: slot, borderRadius: slot / 2 }, on && styles.ringOn]}
                accessibilityRole="button"
                accessibilityLabel={`Colour ${c}`}
                accessibilityState={{ selected: on }}
              >
                <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: c }} />
              </PressScale>
            )
          })}
      <View style={{ width: Math.round(1 * u) }} />
      <Wheel
        color={eraser ? '#6B7A8E' : color}
        size={dot}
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
        hitSlop={8}
        style={[styles.thickness, { marginLeft: Math.round(17 * u) }]}
        accessibilityRole="button"
        accessibilityLabel="Thickness"
      >
        <View style={[styles.bar3, { height: 3 }]} />
        <View style={[styles.bar3, { height: 4.5 }]} />
        <View style={[styles.bar3, { height: 6 }]} />
      </PressScale>
    </View>
  )

  const actions = (
    <>
      <Action u={u} label="InkBox" caption={'New\nInkBox'} glyph={mc('note-plus-outline', 19)} onPress={() => { tap(); closePops(); onNote() }} />
      <Divider u={u} />
      <Action u={u} label="Undo" caption="Undo" glyph={mc('undo', 19)} disabled={!canUndo} onPress={() => { tap(); onUndo() }} />
      <Action u={u} label="Redo" caption="Redo" glyph={mc('redo', 19)} disabled={!canRedo} onPress={() => { tap(); onRedo() }} />
      <Action u={u} label="Fit" caption="Fit" glyph={ft('maximize', 18)} onPress={() => { tap(); closePops(); onFit() }} />
      <Divider u={u} />
      <PressScale onPress={() => { tap(); closePops(); setOpen(false) }} style={styles.close} accessibilityRole="button" accessibilityLabel="Hide the tool bar">
        <Feather name="x" size={17} color={INK} />
      </PressScale>
    </>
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
                  minimumTrackTintColor={BLUE_INK}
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

      <View style={[styles.floatWrap, { bottom: lift }]} pointerEvents="box-none">
        <View style={[styles.pill, wide ? null : styles.pillNarrow, { maxWidth: screenW - 16 }]} onLayout={(e) => setTrayH(e.nativeEvent.layout.height)}>
          {wide ? (
            <View style={[styles.row, { height: rowH }]}>
              {filesTile}
              <View style={{ width: 10 }} />
              {selectTile}
              <Divider u={u} />
              {toolRow}
              <Divider u={u} />
              {colorRow}
              <Divider u={u} />
              {actions}
            </View>
          ) : (
            <>
              <View style={[styles.row, { height: rowH }]}>
                {selectTile}
                <Divider u={u} />
                {toolRow}
                <Divider u={u} />
                {colorRow}
              </View>
              <View style={styles.rowActions}>
                {filesTile}
                <View style={styles.actionsFill}>{actions}</View>
              </View>
            </>
          )}
        </View>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  floatWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: { backgroundColor: BAR, borderRadius: 22, borderWidth: 1, borderColor: BAR_LINE, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.32, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 16 },
  pillNarrow: { alignSelf: 'stretch', marginHorizontal: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13 },
  rowActions: { height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: BAR_LINE },
  actionsFill: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around' },
  divider: { width: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.22)' },
  tile: { borderRadius: 9, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'rgba(255,255,255,0.07)', alignItems: 'center', justifyContent: 'center', gap: 1 },
  tileBlue: { backgroundColor: BLUE_FILL, borderColor: BLUE_EDGE },
  tileWhite: { backgroundColor: '#F2F6FB', borderColor: '#F2F6FB' },
  tileText: { fontFamily: fonts.sansMedium, fontSize: 10.5, lineHeight: 13, textAlign: 'center' },
  tileSmall: { fontFamily: fonts.sansMedium, fontSize: 9, lineHeight: 10.5, textAlign: 'center' },
  // The pen drawings are taller than the row; whatever runs past it is cut off, as the bar's edge does on a tablet.
  tools: { flexDirection: 'row', alignItems: 'flex-start', overflow: 'hidden' },
  colors: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  ring: { alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  ringOn: { borderColor: '#FFFFFF' },
  thickness: { width: 19, height: 30, alignItems: 'center', justifyContent: 'center', gap: 3 },
  bar3: { width: 19, borderRadius: 3, backgroundColor: INK },
  action: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2, gap: 2 },
  caption: { fontFamily: fonts.sansMedium, fontSize: 10.5, lineHeight: 12.5, textAlign: 'center' },
  close: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#707277', alignItems: 'center', justifyContent: 'center' },
  popWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pop: { padding: 12, gap: 12, borderRadius: 16, backgroundColor: 'rgba(78,80,86,0.98)', borderWidth: 1, borderColor: BAR_LINE },
  hint: { fontFamily: fonts.sansMedium, fontSize: 13, lineHeight: 18, color: 'rgba(255,255,255,0.8)' },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 32 },
  preview: { width: 44, height: 20, justifyContent: 'center' },
  previewLine: { width: '100%', borderRadius: 10 },
  fabDot: { position: 'absolute', right: 9, bottom: 9, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: BAR },
  fab: { position: 'absolute', right: 12, width: 44, height: 44, borderRadius: 22, backgroundColor: BAR, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center', elevation: 10, shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
})
