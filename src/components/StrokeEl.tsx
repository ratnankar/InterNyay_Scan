import { Canvas, Circle, Path, Skia } from '@shopify/react-native-skia'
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
