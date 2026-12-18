import { Canvas, Circle, RadialGradient, SweepGradient, vec } from '@shopify/react-native-skia'
import { memo } from 'react'
import { StyleSheet, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'

const HUES = ['#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF', '#FF0000']

type Props = {
  size: number
  hue: number
  saturation: number
  value: number
  color: string
  onChange: (hue: number, saturation: number) => void
}

export const ColorWheel = memo(function ColorWheel({ size, hue, saturation, value, color, onChange }: Props) {
  const half = size / 2
  const radius = half - 4
  const pick = (x: number, y: number) => {
    const dx = x - half
    const dy = y - half
    const dist = Math.hypot(dx, dy)
    const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360
    onChange(Math.round(h), Math.round(Math.min(1, dist / radius) * 100))
  }
  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    onBegin: (e) => pick(e.x, e.y),
    onUpdate: (e) => pick(e.x, e.y),
  })
  const angle = (hue * Math.PI) / 180
  const tx = half + Math.cos(angle) * (saturation / 100) * radius
  const ty = half + Math.sin(angle) * (saturation / 100) * radius
  return (
    <GestureDetector gesture={pan}>
      <View style={[styles.wrap, { width: size, height: size }]} accessibilityRole="adjustable" accessibilityLabel="Colour wheel. Drag to choose a colour.">
        <Canvas style={styles.canvas} pointerEvents="none">
          <Circle cx={half} cy={half} r={radius + 3} color="rgba(255,255,255,0.18)" />
          <Circle cx={half} cy={half} r={radius}>
            <SweepGradient c={vec(half, half)} colors={HUES} />
          </Circle>
          <Circle cx={half} cy={half} r={radius}>
            <RadialGradient c={vec(half, half)} r={radius} colors={['#FFFFFFFF', '#FFFFFF00']} />
          </Circle>
          <Circle cx={half} cy={half} r={radius} color="#000000" opacity={1 - value / 100} />
          <Circle cx={tx} cy={ty} r={13} color="rgba(0,0,0,0.35)" />
          <Circle cx={tx} cy={ty} r={11} color="#FFFFFF" />
          <Circle cx={tx} cy={ty} r={8} color={color} />
        </Canvas>
      </View>
    </GestureDetector>
  )
})

const styles = StyleSheet.create({
  wrap: { alignSelf: 'center' },
  canvas: { flex: 1 },
})
