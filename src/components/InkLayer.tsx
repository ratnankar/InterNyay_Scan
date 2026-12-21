import { BlendMode, PaintStyle, Picture, Skia, StrokeCap, StrokeJoin } from '@shopify/react-native-skia'
import { useLayoutEffect } from 'react'
import { type SharedValue, useDerivedValue, useSharedValue } from 'react-native-reanimated'
import { scheduleOnUI } from 'react-native-worklets'
import { liveStyle, smoothPath } from '@/components/StrokeEl'
import type { Stroke } from '@/imaging/marks'

// The finished strokes of a page, drawn from a shared value. When a finger lifts, settle() moves the
// stroke from the live ink into this layer in a single step on the drawing thread, so there is never a
// frame with the stroke missing or drawn twice (that was the flash).

type Item = { points: number[]; width: number; color: string; opacity: number; multiply: boolean; n: number }
export type Inbox = { page: number; items: Item[] }
export const EMPTY_INBOX: Inbox = { page: -1, items: [] }
type Area = { x: number; y: number; w: number; h: number }

function toItem(s: Stroke, n: number): Item {
  const style = liveStyle(s.kind, s.color)
  return { points: s.points, width: s.width, color: style.color, opacity: style.opacity, multiply: style.blend === 'multiply', n }
}

// `total` is how many strokes the page has once `added` are in it.
export function settle(inbox: SharedValue<Inbox>, page: number, added: Stroke[], total: number, live: SharedValue<number[]>, liveShape: SharedValue<number[][]>) {
  const items = added.map((s) => toItem(s, total))
  scheduleOnUI(() => {
    'worklet'
    const cur = inbox.get()
    inbox.set({ page, items: cur.page === page ? [...cur.items, ...items] : items })
    live.set([])
    liveShape.set([])
  })
}

function record(done: Item[], fresh: Item[], area: Area, mark: string) {
  'worklet'
  const recorder = Skia.PictureRecorder()
  const canvas = recorder.beginRecording(Skia.XYWHRect(-4000, -4000, 16000, 16000))
  const short = Math.min(area.w, area.h)
  const all = done.concat(fresh)
  for (let i = 0; i < all.length; i++) {
    const item = all[i]
    const px = item.points.map((v, j) => (j % 2 === 0 ? area.x + v * area.w : area.y + v * area.h))
    const marked = mark !== '' && item.n < 0
    const size = Math.max(1, item.width * short) + (marked ? 6 : 0)
    const color = Skia.Color(marked ? mark : item.color)
    const paint = Skia.Paint()
    paint.setAntiAlias(true)
    paint.setColor(color)
    paint.setAlphaf(color[3] * (marked ? 1 : item.opacity))
    if (item.multiply && !marked) paint.setBlendMode(BlendMode.Multiply)
    if (px.length < 4) {
      canvas.drawCircle(px[0], px[1], size / 2, paint)
      continue
    }
    paint.setStyle(PaintStyle.Stroke)
    paint.setStrokeWidth(size)
    paint.setStrokeCap(StrokeCap.Round)
    paint.setStrokeJoin(StrokeJoin.Round)
    canvas.drawPath(smoothPath(px), paint)
  }
  return recorder.finishRecordingAsPicture()
}

type Props = { strokes: Stroke[]; area: Area; inbox: SharedValue<Inbox>; page?: number; erasing?: number[]; eraseColor?: string }

export function InkLayer({ strokes, area, inbox, page = 0, erasing, eraseColor = '' }: Props) {
  // Strokes under the eraser are drawn again on top, marked with n = -1.
  const items = () => [
    ...strokes.map((s) => toItem(s, 0)),
    ...(erasing ?? []).flatMap((i) => (strokes[i] ? [toItem(strokes[i], -1)] : [])),
  ]
  const done = useSharedValue<Item[]>(items())
  const { x, y, w, h } = area

  useLayoutEffect(() => {
    const next = items()
    const total = strokes.length
    scheduleOnUI(() => {
      'worklet'
      done.set(next)
      const cur = inbox.get()
      if (cur.page === page && cur.items.some((item) => item.n <= total)) inbox.set({ page, items: cur.items.filter((item) => item.n > total) })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, erasing, page])

  const picture = useDerivedValue(() => {
    const cur = inbox.get()
    return record(done.get(), cur.page === page ? cur.items : [], { x, y, w, h }, eraseColor)
  }, [x, y, w, h, page, eraseColor])

  return <Picture picture={picture} />
}
