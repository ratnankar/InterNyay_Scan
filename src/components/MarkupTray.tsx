import { Feather } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { Canvas, Circle, DashPathEffect, LinearGradient, Path, RoundedRect, SweepGradient, vec } from '@shopify/react-native-skia'
import { type ComponentProps, type ReactNode, memo } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MARKUP_COLORS, type ShapeId } from '@/imaging/marks'
import { fonts } from '@/theme'
import { tap } from '@/utils/haptics'

// The Markup tray: a row of drawn tools (pen, pencil, highlighter, fountain pen, eraser, lasso and
// shapes) with a colour circle at its left, and a bar with Cancel, the title and Done underneath.
// It is dark in both app themes, the way the phone's own Markup is.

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

const W = 60
const H = 118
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

function ToolArt({ tool, color }: { tool: ToolId; color: string }) {
  return (
    <Canvas style={{ width: W, height: H }} pointerEvents="none">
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
    </Canvas>
  )
}

const RING = ['#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE', '#007AFF', '#AF52DE', '#FF2D92', '#FF3B30']

function ColorDot({ color, onPress }: { color: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Colour and thickness" hitSlop={8} style={styles.dot}>
      <Canvas style={{ width: 52, height: 52 }} pointerEvents="none">
        <Circle cx={26} cy={26} r={23.5} style="stroke" strokeWidth={4}>
          <SweepGradient c={vec(26, 26)} colors={RING} />
        </Circle>
        <Circle cx={26} cy={26} r={17} color={color} />
        <Circle cx={26} cy={26} r={17} style="stroke" strokeWidth={1} color="rgba(255,255,255,0.18)" />
      </Canvas>
    </Pressable>
  )
}

const Tool = memo(function Tool({ tool, label, selected, color, onPress }: { tool: ToolId; label: string; selected: boolean; color: string; onPress: (t: ToolId) => void }) {
  return (
    <Pressable
      onPress={() => {
        tap()
        onPress(tool)
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={[styles.tool, { marginTop: selected ? 0 : 18 }]}
    >
      <ToolArt tool={tool} color={color} />
    </Pressable>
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
  onCancel: () => void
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
}

export function MarkupTray({ title, onCancel, onDone, tool, onTool, color = '#FF3B30', inks, onColor, width = 0, widthRange = [0, 1], onWidth, shape, onShape, options, onToggleOptions, children }: Props) {
  const insets = useSafeAreaInsets()
  const tools = tool !== undefined && onTool !== undefined
  const hasInk = tool !== 'eraser' && tool !== 'lasso'
  return (
    <View style={[styles.wrap, { paddingBottom: insets.bottom }]}>
      {tools && options && tool !== 'eraser' && tool !== 'lasso' ? (
        <View style={styles.pop}>
          {tool === 'shape' ? (
            <View style={styles.shapes}>
              {SHAPES.map((s) => (
                <Pressable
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
                  <Feather name={s.icon} size={22} color={TRAY.text} />
                </Pressable>
              ))}
            </View>
          ) : null}
          {hasInk ? (
            <View style={styles.swatches}>
              {MARKUP_COLORS.map((c) => (
                <Pressable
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

      {tools ? (
        <View style={styles.strip}>
          <ColorDot color={color} onPress={() => onToggleOptions?.()} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tools} style={styles.scroll}>
            {TOOL_LIST.map((t) => (
              <Tool
                key={t.id}
                tool={t.id}
                label={t.label}
                selected={tool === t.id}
                color={inks?.[t.id] ?? color}
                onPress={(next) => (next === tool ? onToggleOptions?.() : onTool(next))}
              />
            ))}
          </ScrollView>
          <Tool
            tool="shape"
            label="Shapes"
            selected={tool === 'shape'}
            color={inks?.shape ?? color}
            onPress={(next) => (next === tool ? onToggleOptions?.() : onTool(next))}
          />
        </View>
      ) : (
        <View style={styles.panel}>{children}</View>
      )}

      <View style={styles.bar}>
        <Pressable onPress={onCancel} hitSlop={12} accessibilityRole="button" accessibilityLabel="Cancel" style={styles.side}>
          <Text style={styles.action}>Cancel</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <Pressable onPress={onDone} hitSlop={12} accessibilityRole="button" accessibilityLabel="Done" style={[styles.side, styles.sideRight]}>
          <Text style={[styles.action, styles.done]}>Done</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: TRAY.bg, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 10 },
  strip: { height: 96, flexDirection: 'row', alignItems: 'flex-start', overflow: 'hidden', paddingLeft: 14 },
  dot: { width: 52, height: 52, marginTop: 22, marginRight: 6 },
  scroll: { flex: 1 },
  tools: { paddingHorizontal: 4, gap: 10 },
  tool: { width: W },
  panel: { paddingHorizontal: 16, paddingBottom: 8, gap: 10 },
  bar: { height: 64, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22 },
  side: { minWidth: 76, height: 48, justifyContent: 'center' },
  sideRight: { alignItems: 'flex-end' },
  action: { fontFamily: fonts.sansMedium, fontSize: 21, color: TRAY.blue },
  done: { fontFamily: fonts.sansSemi },
  title: { flex: 1, textAlign: 'center', fontFamily: fonts.sansSemi, fontSize: 22, color: TRAY.text },
  pop: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: '100%',
    marginBottom: 8,
    padding: 14,
    gap: 14,
    borderRadius: 18,
    backgroundColor: 'rgba(38,38,41,0.97)',
    borderWidth: 1,
    borderColor: TRAY.line,
  },
  shapes: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  shapeBtn: { flex: 1, height: 44, borderRadius: 12, backgroundColor: TRAY.tool, alignItems: 'center', justifyContent: 'center' },
  shapeOn: { backgroundColor: '#4A4A4F', borderWidth: 2, borderColor: TRAY.blue },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 12 },
  swatch: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  swatchOn: { borderWidth: 3, borderColor: TRAY.blue },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 36 },
})
