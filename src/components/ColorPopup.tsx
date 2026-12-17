import Slider from '@react-native-community/slider'
import { Feather } from '@expo/vector-icons'
import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { PressScale } from '@/components/PressScale'
import { kvGet, kvSet } from '@/db'
import { fonts } from '@/theme'
import { tap } from '@/utils/haptics'
import { hexToHsl, hslToHex } from '@/workspace/logic'

// The colour palette of the Workspace: ready colours, the person's own colours, and a maker for a new one.

const PRESETS = [
  '#000000', '#4A4A4A', '#8E8E93', '#C7C7CC', '#FFFFFF', '#7A3E00', '#FF3B30', '#FF6B35',
  '#FF9500', '#FFCC00', '#FFE066', '#A3E635', '#34C759', '#00A86B', '#00C7BE', '#32ADE6',
  '#0A84FF', '#0040DD', '#5E5CE6', '#AF52DE', '#FF2D92', '#FF8FAB', '#1B5E20', '#16386F',
]
const OWN_KEY = 'ws_own_colors'
const MAX_OWN = 12

async function loadOwn(): Promise<string[]> {
  try {
    const v = JSON.parse((await kvGet(OWN_KEY)) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string' && /^#[0-9A-F]{6}$/i.test(c)).slice(0, MAX_OWN) : []
  } catch {
    return []
  }
}

export function ColorPopup({ value, onPick }: { value: string; onPick: (hex: string) => void }) {
  const [own, setOwn] = useState<string[]>([])
  const [making, setMaking] = useState(false)
  const start = hexToHsl(value)
  const [h, setH] = useState(start.h)
  const [s, setS] = useState(start.s || 80)
  const [l, setL] = useState(start.l || 50)
  const made = hslToHex(h, s, l)

  useEffect(() => {
    let alive = true
    void loadOwn().then((c) => alive && setOwn(c))
    return () => {
      alive = false
    }
  }, [])

  const keep = () => {
    tap()
    const next = [made, ...own.filter((c) => c !== made)].slice(0, MAX_OWN)
    setOwn(next)
    void kvSet(OWN_KEY, JSON.stringify(next))
    onPick(made)
    setMaking(false)
  }

  const swatch = (c: string) => (
    <PressScale key={c} onPress={() => onPick(c)} style={styles.hit} accessibilityRole="button" accessibilityLabel={`Colour ${c}`} accessibilityState={{ selected: value.toUpperCase() === c.toUpperCase() }}>
      <View style={[styles.swatch, { backgroundColor: c }, value.toUpperCase() === c.toUpperCase() && styles.on]} />
    </PressScale>
  )

  return (
    <View style={styles.panel}>
      <View style={styles.grid}>{PRESETS.map(swatch)}</View>
      <Text style={styles.label}>My colours</Text>
      <View style={styles.grid}>
        {own.map(swatch)}
        <PressScale onPress={() => { tap(); setMaking((v) => !v) }} style={styles.hit} accessibilityRole="button" accessibilityLabel="Make a new colour">
          <View style={[styles.swatch, styles.plus]}>
            <Feather name={making ? 'chevron-up' : 'plus'} size={16} color="#FFFFFF" />
          </View>
        </PressScale>
      </View>
      {making ? (
        <View style={styles.maker}>
          <Text style={styles.label}>Hue</Text>
          <Slider minimumValue={0} maximumValue={360} step={1} value={h} onValueChange={setH} minimumTrackTintColor={hslToHex(h, 100, 50)} maximumTrackTintColor="#5A606A" thumbTintColor={hslToHex(h, 100, 50)} />
          <Text style={styles.label}>Strength</Text>
          <Slider minimumValue={0} maximumValue={100} step={1} value={s} onValueChange={setS} minimumTrackTintColor={hslToHex(h, 100, 50)} maximumTrackTintColor="#5A606A" thumbTintColor="#FFFFFF" />
          <Text style={styles.label}>Light</Text>
          <Slider minimumValue={5} maximumValue={95} step={1} value={l} onValueChange={setL} minimumTrackTintColor="#C7C7CC" maximumTrackTintColor="#5A606A" thumbTintColor="#FFFFFF" />
          <View style={styles.makeRow}>
            <View style={[styles.preview, { backgroundColor: made }]} />
            <Text style={styles.hex}>{made}</Text>
            <PressScale onPress={keep} style={styles.use} accessibilityRole="button" accessibilityLabel="Use and keep this colour">
              <Text style={styles.useText}>Use</Text>
            </PressScale>
          </View>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  panel: { padding: 10, borderRadius: 16, backgroundColor: '#3A3F47', width: 292, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 10, elevation: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  hit: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)' },
  on: { borderWidth: 3, borderColor: '#FFFFFF' },
  plus: { backgroundColor: '#5A606A', alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: fonts.sansMedium, fontSize: 11, color: 'rgba(255,255,255,0.7)', marginTop: 6 },
  maker: { marginTop: 2 },
  makeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  preview: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: '#FFFFFF' },
  hex: { flex: 1, fontFamily: fonts.sansMedium, fontSize: 14, color: '#FFFFFF' },
  use: { height: 36, paddingHorizontal: 18, borderRadius: 18, backgroundColor: '#2F80ED', alignItems: 'center', justifyContent: 'center' },
  useText: { fontFamily: fonts.sansSemi, fontSize: 14, color: '#FFFFFF' },
})
