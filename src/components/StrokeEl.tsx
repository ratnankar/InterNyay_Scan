import { Canvas, Circle, Path, Skia } from '@shopify/react-native-skia'
import { type SharedValue, useDerivedValue } from 'react-native-reanimated'
import { curveOps, type StrokeKind } from '@/imaging/marks'

export { Canvas }

// Live drawing on top of a page picture: the stroke being drawn, and strokes that are not yet in the
// picture because it is still being redrawn. Shared by the full-screen page editor and the document markup.

export function livePath(points: number[]) {
  const b = Skia.PathBuilder.Make()
  for (const { op, v } of curveOps(points)) {
    if (op === 'M') b.moveTo(v[0], v[1])
    else if (op === 'L') b.lineTo(v[0], v[1])
    else b.quadTo(v[0], v[1], v[2], v[3])
  }
  return b.build()
}

export function liveStyle(kind: StrokeKind, color: string): { color: string; opacity: number; blend?: 'multiply' } {
  if (kind === 'highlight') return { color, opacity: 0.45, blend: 'multiply' }
  if (kind === 'pencil') return { color, opacity: 0.78 }
  if (kind === 'magic') return { color: '#16386F', opacity: 0.35 }
  if (kind === 'clean') return { color: '#8A96A3', opacity: 0.45 }
  return { color, opacity: 1 }
}

export function StrokeEl({ px, size, color, opacity, blend }: { px: number[]; size: number; color: string; opacity: number; blend?: 'multiply' }) {
  if (px.length < 4) return <Circle cx={px[0]} cy={px[1]} r={size / 2} color={color} opacity={opacity} />
  return <Path path={livePath(px)} color={color} style="stroke" strokeWidth={size} strokeCap="round" strokeJoin="round" opacity={opacity} blendMode={blend} />
}

export function smoothPath(px: number[]) {
  'worklet'
  const n = Math.floor(px.length / 2)
  const b = Skia.PathBuilder.Make()
  if (n === 0) return b.build()
  b.moveTo(px[0], px[1])
  if (n === 1) {
    b.lineTo(px[0], px[1])
    return b.build()
  }
  for (let i = 1; i < n - 1; i++) {
    const cx = px[2 * i]
    const cy = px[2 * i + 1]
    b.quadTo(cx, cy, (cx + px[2 * i + 2]) / 2, (cy + px[2 * i + 3]) / 2)
  }
  b.lineTo(px[2 * n - 2], px[2 * n - 1])
  return b.build()
}

export function LiveInk({ points, size, color, opacity, blend }: { points: SharedValue<number[]>; size: number; color: string; opacity: number; blend?: 'multiply' }) {
  const path = useDerivedValue(() => smoothPath(points.get()))
  return <Path path={path} color={color} style="stroke" strokeWidth={size} strokeCap="round" strokeJoin="round" opacity={opacity} blendMode={blend} />
}

type ShapeProps = { shapes: SharedValue<number[][]>; size: number; color: string; opacity: number; blend?: 'multiply' }

function ShapeSlot({ shapes, at, ...rest }: ShapeProps & { at: number }) {
  const points = useDerivedValue(() => shapes.get()[at] ?? [])
  return <LiveInk points={points} {...rest} />
}

export function LiveShapes(props: ShapeProps) {
  return (
    <>
      <ShapeSlot at={0} {...props} />
      <ShapeSlot at={1} {...props} />
    </>
  )
}
