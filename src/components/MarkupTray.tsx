import { Feather } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { Canvas, Circle, DashPathEffect, Group, LinearGradient, Path, RoundedRect, SweepGradient, vec } from '@shopify/react-native-skia'
import { type ComponentProps, type ReactNode, memo } from 'react'
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PressScale } from '@/components/PressScale'
import { MARKUP_COLORS, type ShapeId } from '@/imaging/marks'
import { fonts } from '@/theme'
import { tap } from '@/utils/haptics'

// The Markup tray: a row of drawn tools (pen, pencil, highlighter, fountain pen, eraser, lasso and
// shapes) with a colour circle at its left, and a bar with Cancel, the title and Done underneath.
// It is dark in both app themes, the way the phone's own Markup is. The tools are drawn small so the
// tray stays a slim strip at the bottom of the screen.
//
// As a drawer (`drawer`), the same tray has a grab handle: tapping it folds the tools away so only the
// slim bar is left, and the page gets the room back.

export type ToolId = 'pen' | 'pencil' | 'highlight' | 'fountain' | 'eraser' | 'lasso' | 'shape'

export const TRAY = {
  bg: '#1C1C1E',
  tool: '#2C2C2E',
  text: '#FFFFFF',
  sub: '#9A9AA1',
  blue: '#5E9BF5',
  line: 'rgba(255,255,255,0.12)',
  stage: '#2B2B2E',
  screen: '#0B0B0C',
}

// The tools are drawn on a 60 x 118 board and scaled to fit the row (see `fit`).
const BOARD_W = 60
const BOARD_H = 118
const BODY = ['#5B6066', '#7A7F86', '#4A4E54']
const SILVER = ['#F4F5F6', '#A4AAB0']

function Body({ x, y, w, h, r }: { x: number; y: number; w: number; h: number; r: number }) {
  return (
    <RoundedRect x={x} y={y} width={w} height={h} r={r}>
      <LinearGradient start={vec(x, 0)} end={vec(x + w, 0)} colors={BODY} />
    </RoundedRect>
  )
}

function Silver({ path }: { path: string }) {
  return (
    <Path path={path}>
      <LinearGradient start={vec(14, 0)} end={vec(46, 0)} colors={SILVER} />
    </Path>
  )
}

export function ToolArt({ tool, color, w }: { tool: ToolId; color: string; w: number }) {
  const k = w / BOARD_W
  return (
    <Canvas style={{ width: w, height: Math.round(BOARD_H * k) }} pointerEvents="none">
      <Group transform={[{ scale: k }]}>
      {tool === 'pen' ? (
        <>
          <Silver path="M30 4 L37 36 L23 36 Z" />
          <Body x={14} y={34} w={32} h={96} r={10} />
          <RoundedRect x={26.5} y={56} width={7} height={28} r={3.5} color={color} />
        </>
      ) : null}
      {tool === 'pencil' ? (
        <>
          <Path path="M30 6 L45 46 L15 46 Z" color="#E8C08F" />
          <Path path="M30 6 L34.4 17.8 L25.6 17.8 Z" color="#16171A" />
          <Body x={15} y={46} w={30} h={90} r={2} />
          <Path path="M22.5 46 L22.5 124 M30 46 L30 124 M37.5 46 L37.5 124" style="stroke" strokeWidth={1} color="rgba(0,0,0,0.28)" />
        </>
      ) : null}
      {tool === 'highlight' ? (
        <>
          <Path path="M17 14 L41 6 L45 30 L17 30 Z" color={color} />
          <Body x={13} y={30} w={34} h={26} r={3} />
          <Path path="M10 54 L50 54 L55 130 L5 130 Z">
            <LinearGradient start={vec(5, 0)} end={vec(55, 0)} colors={BODY} />
          </Path>
        </>
      ) : null}
      {tool === 'fountain' ? (
        <>
          <Silver path="M30 4 C37 18 44 28 43 46 L17 46 C16 28 23 18 30 4 Z" />
          <Circle cx={30} cy={26} r={2.4} color="#111214" />
          <Path path="M30 28 L30 46" style="stroke" strokeWidth={1} color="#111214" />
          <Body x={15} y={44} w={30} h={90} r={8} />
          <RoundedRect x={28} y={64} width={4} height={34} r={2} color="#0B0B0C" />
        </>
      ) : null}
      {tool === 'eraser' ? (
        <>
          <Body x={8} y={50} w={44} h={90} r={3} />
          <RoundedRect x={8} y={6} width={44} height={50} r={7} color="#CFCBBD" />
        </>
      ) : null}
      {tool === 'lasso' ? (
        <>
          <Path path="M30 8 L38 38 L22 38 Z">
            <LinearGradient start={vec(22, 0)} end={vec(38, 0)} colors={['#7B848F', '#454C55']} />
          </Path>
          <Body x={16} y={36} w={28} h={96} r={9} />
          <Path path="M6 34 a24 8 0 1 0 48 0 a24 8 0 1 0 -48 0" style="stroke" strokeWidth={1.8} color="#A8AEB6">
            <DashPathEffect intervals={[4, 4]} />
          </Path>
        </>
      ) : null}
      {tool === 'shape' ? (
        <>
          <RoundedRect x={4} y={4} width={52} height={140} r={7} color="#4B4F55" />
          <Path path="M21 32 L39 14" style="stroke" strokeWidth={3} strokeCap="round" color="#FF3B30" />
          <RoundedRect x={21} y={40} width={18} height={18} r={4} style="stroke" strokeWidth={3} color="#FF3B30" />
          <Circle cx={30} cy={78} r={9} style="stroke" strokeWidth={3} color="#FF3B30" />
          <Path path="M22 110 L38 94 M27 94 L38 94 L38 105" style="stroke" strokeWidth={3} strokeCap="round" strokeJoin="round" color="#FF3B30" />
        </>
      ) : null}
      </Group>
    </Canvas>
  )
}

export const DOT = 34
const RING = ['#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE', '#007AFF', '#AF52DE', '#FF2D92', '#FF3B30']

export function ColorDot({ color, top, onPress, size = DOT }: { color: string; top: number; onPress: () => void; size?: number }) {
  const ring = Math.max(2, Math.round(size / 11))
  return (
    <PressScale onPress={onPress} accessibilityRole="button" accessibilityLabel="Colour and thickness" hitSlop={10} style={[styles.dot, { width: size, height: size, marginTop: top }]}>
      <Canvas style={{ width: size, height: size }} pointerEvents="none">
        <Circle cx={size / 2} cy={size / 2} r={size / 2 - ring / 2} style="stroke" strokeWidth={ring}>
          <SweepGradient c={vec(size / 2, size / 2)} colors={RING} />
        </Circle>
        <Circle cx={size / 2} cy={size / 2} r={size / 2 - ring - 3} color={color} />
        <Circle cx={size / 2} cy={size / 2} r={size / 2 - ring - 3} style="stroke" strokeWidth={1} color="rgba(255,255,255,0.18)" />
      </Canvas>
    </PressScale>
  )
}

const Tool = memo(function Tool({ tool, label, selected, color, w, onPress }: { tool: ToolId; label: string; selected: boolean; color: string; w: number; onPress: (t: ToolId) => void }) {
  return (
    <PressScale
      onPress={() => {
        tap()
        onPress(tool)
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={{ width: w, marginTop: selected ? 0 : Math.round(w * 0.2) }}
    >
      <ToolArt tool={tool} color={color} w={w} />
    </PressScale>
  )
})

const SHAPES: { id: ShapeId; icon: ComponentProps<typeof Feather>['name']; label: string }[] = [
  { id: 'line', icon: 'minus', label: 'Line' },
  { id: 'rect', icon: 'square', label: 'Rectangle' },
  { id: 'ellipse', icon: 'circle', label: 'Oval' },
  { id: 'arrow', icon: 'arrow-up-right', label: 'Arrow' },
]

const TOOL_LIST: { id: ToolId; label: string }[] = [
  { id: 'pen', label: 'Pen' },
  { id: 'pencil', label: 'Pencil' },
  { id: 'highlight', label: 'Highlighter' },
  { id: 'fountain', label: 'Fountain pen' },
  { id: 'eraser', label: 'Eraser' },
  { id: 'lasso', label: 'Lasso' },
]

type Props = {
  title: string
  onCancel?: () => void
  onDone: () => void
  // The drawing tools. Leave out for the modes that bring their own panel (children).
  tool?: ToolId
  onTool?: (tool: ToolId) => void
  color?: string
  // What each tool draws with, so the pen shows its ink and the highlighter its own colour.
  inks?: Partial<Record<ToolId, string>>
  onColor?: (color: string) => void
  width?: number
  widthRange?: [number, number]
  onWidth?: (value: number) => void
  shape?: ShapeId
  onShape?: (shape: ShapeId) => void
  options?: boolean
  onToggleOptions?: () => void
  children?: ReactNode
  // Drawer mode: a grab handle folds the tools away. `onCancel` is then optional; `leftAction` takes its place.
  drawer?: boolean
  open?: boolean
  onToggleOpen?: () => void
  leftAction?: ReactNode
  // Which tools to offer (default: all). Shapes is offered when 'shape' is in the list.
  toolset?: ToolId[]
  // The tools are shown faded, e.g. while the page is being scrolled instead of drawn on.
  muted?: boolean
  doneLabel?: string
  doneIcon?: ComponentProps<typeof Feather>['name']
  doneDisabled?: boolean
}

export function MarkupTray({ title, onCancel, onDone, tool, onTool, color = '#FF3B30', inks, onColor, width = 0, widthRange = [0, 1], onWidth, shape, onShape, options, onToggleOptions, children, drawer, open = true, onToggleOpen, leftAction, toolset, muted, doneLabel = 'Done', doneIcon, doneDisabled }: Props) {
  const insets = useSafeAreaInsets()
  const tools = tool !== undefined && onTool !== undefined
  const hasInk = tool !== 'eraser' && tool !== 'lasso'
  const list = toolset ? TOOL_LIST.filter((t) => toolset.includes(t.id)) : TOOL_LIST
  const showShape = !toolset || toolset.includes('shape')
  const showTools = tools && (!drawer || open)
  // The tools share the row evenly, so they always fit the screen whatever its width.
  const { width: screenW } = useWindowDimensions()
  const count = list.length + (showShape ? 1 : 0)
  const GAP = 6
  const room = screenW - 12 - 10 - DOT - 6
  const toolW = Math.max(30, Math.min(54, Math.floor((room - GAP * (count - 1)) / Math.max(1, count))))
  const stripH = Math.round(toolW * 1.5)
  return (
    <View style={[styles.wrap, { paddingBottom: insets.bottom }]}>
      {drawer ? (
        <PressScale
          onPress={() => {
            tap()
            onToggleOpen?.()
          }}
          hitSlop={{ top: 10, bottom: 6, left: 40, right: 40 }}
          accessibilityRole="button"
          accessibilityLabel={open ? 'Hide workspace tools' : 'Show workspace tools'}
          accessibilityState={{ expanded: open }}
          style={styles.handleHit}
        >
          <View style={styles.handle} />
        </PressScale>
      ) : null}
      {showTools && options && tool !== 'eraser' && tool !== 'lasso' ? (
        <View style={styles.pop}>
          {tool === 'shape' ? (
            <View style={styles.shapes}>
              {SHAPES.map((s) => (
                <PressScale
                  key={s.id}
                  onPress={() => {
                    tap()
                    onShape?.(s.id)
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={s.label}
                  accessibilityState={{ selected: shape === s.id }}
                  style={[styles.shapeBtn, shape === s.id && styles.shapeOn]}
                >
                  <Feather name={s.icon} size={19} color={TRAY.text} />
                </PressScale>
              ))}
            </View>
          ) : null}
          {hasInk ? (
            <View style={styles.swatches}>
              {MARKUP_COLORS.map((c) => (
                <PressScale
                  key={c}
                  onPress={() => {
                    tap()
                    onColor?.(c)
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Colour ${c}`}
                  accessibilityState={{ selected: color.toLowerCase() === c.toLowerCase() }}
                  style={[styles.swatch, { backgroundColor: c }, color.toLowerCase() === c.toLowerCase() && styles.swatchOn]}
                />
              ))}
            </View>
          ) : null}
          <View style={styles.sliderRow}>
            <Feather name="minus" size={16} color={TRAY.sub} />
            <Slider
              key={`${tool}:${width}`}
              style={styles.slider}
              minimumValue={widthRange[0]}
              maximumValue={widthRange[1]}
              value={width}
              minimumTrackTintColor={TRAY.blue}
              maximumTrackTintColor="rgba(255,255,255,0.25)"
              thumbTintColor="#FFFFFF"
              onSlidingComplete={(v) => onWidth?.(v)}
              accessibilityLabel="Thickness"
            />
            <Feather name="plus" size={16} color={TRAY.sub} />
          </View>
        </View>
      ) : null}

      {showTools ? (
        <View style={[styles.strip, { height: stripH }, muted && styles.muted]}>
          <ColorDot color={color} top={Math.round((stripH - DOT) / 2)} onPress={() => onToggleOptions?.()} />
          <View style={styles.tools}>
            {list.map((t) => (
              <Tool
                key={t.id}
                tool={t.id}
                label={t.label}
                selected={tool === t.id}
                color={inks?.[t.id] ?? color}
                w={toolW}
                onPress={(next) => (next === tool ? onToggleOptions?.() : onTool(next))}
              />
            ))}
            {showShape ? (
              <Tool
                tool="shape"
                label="Shapes"
                selected={tool === 'shape'}
                color={inks?.shape ?? color}
                w={toolW}
                  onPress={(next) => (next === tool ? onToggleOptions?.() : onTool(next))}
              />
            ) : null}
          </View>
        </View>
      ) : tools ? null : (
        <View style={styles.panel}>{children}</View>
      )}

      <View style={styles.bar}>
        {leftAction ?? (
          <PressScale onPress={onCancel} hitSlop={12} accessibilityRole="button" accessibilityLabel="Cancel" style={styles.side}>
            <Text style={styles.action}>Cancel</Text>
          </PressScale>
        )}
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <PressScale onPress={onDone} disabled={doneDisabled} hitSlop={12} accessibilityRole="button" accessibilityLabel={doneLabel} accessibilityState={{ disabled: !!doneDisabled }} style={[styles.side, styles.sideRight]}>
          <View style={styles.doneRow}>
            {doneIcon ? <Feather name={doneIcon} size={17} color={doneDisabled ? 'rgba(255,255,255,0.28)' : TRAY.blue} /> : null}
            <Text style={[styles.action, styles.done, doneDisabled && styles.doneOff]}>{doneLabel}</Text>
          </View>
        </PressScale>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: TRAY.bg, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 6 },
  handleHit: { height: 14, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)' },
  strip: { flexDirection: 'row', alignItems: 'flex-start', overflow: 'hidden', paddingLeft: 12, paddingRight: 10 },
  muted: { opacity: 0.4 },
  dot: { width: DOT, height: DOT, marginRight: 6 },
  tools: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  panel: { paddingHorizontal: 16, paddingBottom: 6, gap: 8 },
  bar: { height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18 },
  side: { minWidth: 72, height: 40, justifyContent: 'center' },
  sideRight: { alignItems: 'flex-end' },
  action: { fontFamily: fonts.sansMedium, fontSize: 16, color: TRAY.blue },
  done: { fontFamily: fonts.sansSemi },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  doneOff: { color: 'rgba(255,255,255,0.28)' },
  title: { flex: 1, textAlign: 'center', fontFamily: fonts.sansSemi, fontSize: 16, color: TRAY.text },
  pop: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: '100%',
    marginBottom: 8,
    padding: 12,
    gap: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(38,38,41,0.97)',
    borderWidth: 1,
    borderColor: TRAY.line,
  },
  shapes: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  shapeBtn: { flex: 1, height: 38, borderRadius: 10, backgroundColor: TRAY.tool, alignItems: 'center', justifyContent: 'center' },
  shapeOn: { backgroundColor: '#4A4A4F', borderWidth: 2, borderColor: TRAY.blue },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 10 },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  swatchOn: { borderWidth: 3, borderColor: TRAY.blue },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 32 },
})
