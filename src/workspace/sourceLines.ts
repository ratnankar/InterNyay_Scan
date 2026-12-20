import { kvGet, kvSet } from '@/db'
import type { Rect } from './types'

const cache = new Map<string, Rect[] | null>()
const key = (id: string) => `ws_lines2_${id}`

function valid(v: unknown): v is Rect[] {
  return Array.isArray(v) && v.length > 0 && v.length <= 400 && v.every((r) => r && ['x', 'y', 'w', 'h'].every((k) => typeof (r as Record<string, unknown>)[k] === 'number' && Number.isFinite((r as Record<string, number>)[k])))
}

export async function saveLines(id: string, rects: Rect[]): Promise<void> {
  const rounded = rects.map((r) => ({ x: Math.round(r.x * 1e4) / 1e4, y: Math.round(r.y * 1e4) / 1e4, w: Math.round(r.w * 1e4) / 1e4, h: Math.round(r.h * 1e4) / 1e4 }))
  cache.set(id, rounded)
  await kvSet(key(id), JSON.stringify(rounded))
}

export async function loadLines(id: string): Promise<Rect[] | null> {
  if (cache.has(id)) return cache.get(id) ?? null
  try {
    const raw = await kvGet(key(id))
    const v = raw ? (JSON.parse(raw) as unknown) : null
    const out = valid(v) ? v : null
    cache.set(id, out)
    return out
  } catch {
    cache.set(id, null)
    return null
  }
}
