import { Feather } from '@expo/vector-icons'
import Slider from '@react-native-community/slider'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import { ColorWheel } from '@/components/ColorWheel'
import { PressScale } from '@/components/PressScale'
import { kvGet, kvSet } from '@/db'
import { fonts } from '@/theme'
import { tap } from '@/utils/haptics'
import { hexToHsv, hsvToHex, isHexColor, normalizeHex, readableOn } from '@/workspace/logic'

export const PRESET_COLORS = [
  '#000000', '#4A4A4A', '#8E8E93', '#C7C7CC', '#FFFFFF', '#7A3E00', '#FF3B30', '#FF6B35',
  '#FF9500', '#FFCC00', '#FFE066', '#A3E635', '#34C759', '#00A86B', '#00C7BE', '#32ADE6',
  '#0A84FF', '#0040DD', '#5E5CE6', '#AF52DE', '#FF2D92', '#FF8FAB', '#1B5E20', '#16386F',
]

const OWN_KEY = 'ws_own_colors'
const MAX_OWN = 18

async function loadOwn(): Promise<string[]> {
  try {
    const v = JSON.parse((await kvGet(OWN_KEY)) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter(isHexColor).map((c) => c.toUpperCase()).slice(0, MAX_OWN) : []
  } catch {
    return []
  }
}

type Props = {
  value: string
  onPick: (hex: string) => void
  onClose?: () => void
  title?: string
}

export function ColorPopup({ value, onPick, onClose, title = 'Colour' }: Props) {
  const { width: screenW, height: screenH } = useWindowDimensions()
  const [own, setOwn] = useState<string[]>([])
  const [making, setMaking] = useState(false)
  const start = useMemo(() => hexToHsv(isHexColor(value) ? value : '#FF3B30'), [value])
  const [h, setH] = useState(start.h)
  const [s, setS] = useState(start.s)
  const [v, setV] = useState(start.v === 0 ? 100 : start.v)
  const [hexText, setHexText] = useState('')
  const made = hsvToHex(h, s, v)
  const current = value.toUpperCase()
  const panelW = Math.min(328, screenW - 24)
  const wheelSize = Math.min(224, panelW - 48)

  useEffect(() => {
    let alive = true
    void loadOwn().then((c) => alive && setOwn(c))
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    setHexText(made)
  }, [made])

  const store = useCallback((next: string[]) => {
    setOwn(next)
    void kvSet(OWN_KEY, JSON.stringify(next))
  }, [])

  const keep = () => {
    tap()
    store([made, ...own.filter((c) => c !== made)].slice(0, MAX_OWN))
    onPick(made)
  }

  const useOnce = () => {
    tap()
    onPick(made)
  }

  const forget = (c: string) => {
    tap()
    store(own.filter((x) => x !== c))
  }

  const openMaker = () => {
    tap()
    if (!making && isHexColor(value)) {
      const hsv = hexToHsv(value)
      setH(hsv.h)
      setS(hsv.s)
      setV(hsv.v === 0 ? 100 : hsv.v)
    }
    setMaking((m) => !m)
  }

  const typed = (text: string) => {
    setHexText(text)
    const hex = normalizeHex(text)
    if (!hex) return
    const hsv = hexToHsv(hex)
    setH(hsv.h)
    setS(hsv.s)
    setV(hsv.v)
  }

  const swatch = (c: string, removable = false) => (
    <PressScale
      key={c}
      onPress={() => {
        tap()
        onPick(c)
      }}
      onLongPress={removable ? () => forget(c) : undefined}
      style={styles.hit}
      accessibilityRole="button"
      accessibilityLabel={`Colour ${c}`}
      accessibilityHint={removable ? 'Press and hold to remove this colour' : undefined}
      accessibilityState={{ selected: current === c.toUpperCase() }}
    >
      <View style={[styles.swatch, { backgroundColor: c }, current === c.toUpperCase() && styles.on]}>
        {current === c.toUpperCase() ? <Feather name="check" size={14} color={readableOn(c)} /> : null}
      </View>
    </PressScale>
  )

  return (
    <View style={[styles.panel, { width: panelW }]}>
      <View style={styles.head}>
        <View style={[styles.now, { backgroundColor: value }]} />
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.hexNow}>{current}</Text>
        {onClose ? (
          <PressScale onPress={onClose} style={styles.close} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close the colours">
            <Feather name="x" size={18} color="#FFFFFF" />
          </PressScale>
        ) : null}
      </View>
      <ScrollView style={{ maxHeight: Math.max(220, screenH * 0.62) }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>Ready colours</Text>
        <View style={styles.grid}>{PRESET_COLORS.map((c) => swatch(c))}</View>
        <Text style={styles.label}>My colours</Text>
        <View style={styles.grid}>
          {own.map((c) => swatch(c, true))}
          <PressScale onPress={openMaker} style={styles.hit} accessibilityRole="button" accessibilityLabel={making ? 'Close the colour wheel' : 'Make a new colour'} accessibilityState={{ expanded: making }}>
            <View style={[styles.swatch, styles.plus]}>
              <Feather name={making ? 'chevron-up' : 'plus'} size={16} color="#FFFFFF" />
            </View>
          </PressScale>
        </View>
        {own.length === 0 && !making ? <Text style={styles.empty}>Tap + to mix a colour of your own on the colour wheel.</Text> : null}
        {making ? (
          <View style={styles.maker}>
            <ColorWheel size={wheelSize} hue={h} saturation={s} value={v} color={made} onChange={(nh, ns) => { setH(nh); setS(ns) }} />
            <View style={styles.sliderRow}>
              <Feather name="moon" size={15} color="rgba(255,255,255,0.7)" />
              <Slider
                style={styles.slider}
                minimumValue={0}
                maximumValue={100}
                step={1}
                value={v}
                onValueChange={setV}
                minimumTrackTintColor={hsvToHex(h, s, 100)}
                maximumTrackTintColor="rgba(255,255,255,0.25)"
                thumbTintColor="#FFFFFF"
                accessibilityLabel="Brightness"
              />
              <Feather name="sun" size={15} color="rgba(255,255,255,0.7)" />
            </View>
            <View style={styles.makeRow}>
              <View style={[styles.preview, { backgroundColor: made }]} />
              <TextInput
                value={hexText}
                onChangeText={typed}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={7}
                style={styles.hexInput}
                placeholder="#RRGGBB"
                placeholderTextColor="rgba(255,255,255,0.4)"
                accessibilityLabel="Colour code"
              />
            </View>
            <View style={styles.makeRow}>
              <PressScale onPress={useOnce} style={[styles.btn, styles.btnGhost]} accessibilityRole="button" accessibilityLabel="Use this colour">
                <Text style={styles.btnText}>Use</Text>
              </PressScale>
              <PressScale onPress={keep} style={[styles.btn, styles.btnMain]} accessibilityRole="button" accessibilityLabel="Use and save this colour">
                <Feather name="bookmark" size={15} color="#FFFFFF" />
                <Text style={styles.btnText}>Use and save</Text>
              </PressScale>
            </View>
          </View>
        ) : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  panel: { padding: 12, borderRadius: 20, backgroundColor: '#2A2F38', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  now: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: '#FFFFFF' },
  title: { fontFamily: fonts.sansSemi, fontSize: 15, color: '#FFFFFF' },
  hexNow: { flex: 1, fontFamily: fonts.sans, fontSize: 12, color: 'rgba(255,255,255,0.6)' },
  close: { width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  hit: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', alignItems: 'center', justifyContent: 'center' },
  on: { borderWidth: 2.5, borderColor: '#FFFFFF' },
  plus: { backgroundColor: '#4A5260', borderStyle: 'dashed' },
  label: { fontFamily: fonts.sansMedium, fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)', marginTop: 8, marginBottom: 2 },
  empty: { fontFamily: fonts.sans, fontSize: 12, color: 'rgba(255,255,255,0.5)', marginTop: 2 },
  maker: { marginTop: 10, gap: 10 },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 32 },
  makeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  preview: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: '#FFFFFF' },
  hexInput: { flex: 1, height: 40, borderRadius: 12, paddingHorizontal: 12, backgroundColor: 'rgba(255,255,255,0.1)', color: '#FFFFFF', fontFamily: fonts.sansMedium, fontSize: 15 },
  btn: { flex: 1, height: 40, borderRadius: 20, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: 'rgba(255,255,255,0.14)' },
  btnMain: { backgroundColor: '#2F80ED' },
  btnText: { fontFamily: fonts.sansSemi, fontSize: 14, color: '#FFFFFF' },
})
