import { Feather } from '@expo/vector-icons'
import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { PressScale } from '@/components/PressScale'
import type { ShapeId, StrokeKind } from '@/imaging/marks'
import { useTools, type WidthKey } from '@/store/tools'
import { tap } from '@/utils/haptics'
import type { ToolId } from './MarkupTray'

// The pen the person has picked in the Markup drawer: tool, colour and thickness for each tool.
// Shared by the screens that draw on a document.

export type { WidthKey }
export type Pen = { tool: ToolId; shape: ShapeId; brush: { kind: StrokeKind; color: string; width: number } }

const TOOLSET: ToolId[] = ['pen', 'pencil', 'highlight', 'fountain', 'eraser', 'shape']
const RANGES: Record<WidthKey, [number, number]> = {
  pen: [0.002, 0.02],
  pencil: [0.002, 0.02],
  fountain: [0.004, 0.03],
  highlight: [0.015, 0.07],
  shape: [0.002, 0.02],
  eraser: [6, 40],
}

export function usePen() {
  const [tool, setTool] = useState<ToolId>('pen')
  const [options, setOptions] = useState(false)
  const { inks, widths, shape, setInk, setWidth, setShape } = useTools()
  const key: WidthKey = tool === 'pen' || tool === 'pencil' || tool === 'fountain' || tool === 'highlight' || tool === 'shape' || tool === 'eraser' ? tool : 'pen'
  const pen: Pen = useMemo(
    () => ({
      tool,
      shape,
      brush: { kind: tool === 'highlight' ? 'highlight' : tool === 'pencil' ? 'pencil' : 'pen', color: inks[key], width: widths[key] },
    }),
    [tool, shape, inks, widths, key],
  )
  const tray = {
    toolset: TOOLSET,
    tool,
    onTool: (next: ToolId) => {
      setTool(next)
      setOptions(false)
    },
    color: inks[key],
    inks,
    onColor: (color: string) => setInk(key, color),
    width: widths[key],
    widthRange: RANGES[key],
    onWidth: (v: number) => setWidth(key, v),
    shape,
    onShape: setShape,
    options,
    onToggleOptions: () => setOptions((o) => !o),
  }
  return { pen, tray, closeOptions: () => setOptions(false) }
}

export function UndoRedo({ canUndo, canRedo, onUndo, onRedo }: { canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void }) {
  return (
    <View style={styles.row}>
      <PressScale
        onPress={() => {
          tap()
          onUndo()
        }}
        disabled={!canUndo}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel="Undo"
        style={styles.btn}
      >
        <Feather name="corner-up-left" size={20} color={canUndo ? '#FFFFFF' : 'rgba(255,255,255,0.28)'} />
      </PressScale>
      <PressScale
        onPress={() => {
          tap()
          onRedo()
        }}
        disabled={!canRedo}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel="Redo"
        style={styles.btn}
      >
        <Feather name="corner-up-right" size={20} color={canRedo ? '#FFFFFF' : 'rgba(255,255,255,0.28)'} />
      </PressScale>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { minWidth: 72, flexDirection: 'row', alignItems: 'center', gap: 2 },
  btn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
})
