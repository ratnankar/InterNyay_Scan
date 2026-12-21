import { create } from 'zustand'
import type { ShapeId } from '@/imaging/marks'

// The colour and thickness chosen for each drawing tool. Every screen that draws shares them, so a
// choice is still there on the next screen, until the app is closed.
export type WidthKey = 'pen' | 'pencil' | 'fountain' | 'highlight' | 'shape' | 'eraser'

type Tools = {
  inks: Record<WidthKey, string>
  widths: Record<WidthKey, number>
  shape: ShapeId
  setInk: (key: WidthKey, color: string) => void
  setWidth: (key: WidthKey, width: number) => void
  setShape: (shape: ShapeId) => void
}

export const useTools = create<Tools>((set) => ({
  inks: { pen: '#FF3B30', pencil: '#3A3A3C', fountain: '#1F4FBF', highlight: '#FFCC00', shape: '#FF3B30', eraser: '#FFFFFF' },
  widths: { pen: 0.004, pencil: 0.005, fountain: 0.009, highlight: 0.035, shape: 0.004, eraser: 14 },
  shape: 'rect',
  setInk: (key, color) => set((s) => ({ inks: { ...s.inks, [key]: color } })),
  setWidth: (key, width) => set((s) => ({ widths: { ...s.widths, [key]: width } })),
  setShape: (shape) => set({ shape }),
}))
