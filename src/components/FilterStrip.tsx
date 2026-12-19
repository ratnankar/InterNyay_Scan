import { useEffect, useState } from 'react'
import { Image, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { PressScale } from '@/components/PressScale'
import { FILTERS, type FilterId } from '@/imaging/filters'
import { renderPage } from '@/imaging/render'
import type { EditPage } from '@/pipeline/types'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'

const THUMB_EDGE = 180
const MEMO_LIMIT = 80
const memo = new Map<string, string>()

// Small previews depend on the page's picture, crop and turn, not on the filter, brightness or marks.
function pageKey(page: EditPage) {
  return `${page.sourceUri}|${JSON.stringify(page.quad)}|${page.rotation}`
}

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

export function FilterStrip({
  page,
  onPick,
  applyAll,
  onApplyAll,
  count,
}: {
  page: EditPage
  onPick: (filter: FilterId) => void
  applyAll: boolean
  onApplyAll: (value: boolean) => void
  count: number
}) {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const key = pageKey(page)
  const [thumbs, setThumbs] = useState<Record<string, string>>(() => {
    const first: Record<string, string> = {}
    for (const f of FILTERS) {
      const hit = memo.get(`${key}|${f.id}`)
      if (hit) first[f.id] = hit
    }
    return first
  })

  useEffect(() => {
    let alive = true
    const have: Record<string, string> = {}
    for (const f of FILTERS) {
      const hit = memo.get(`${key}|${f.id}`)
      if (hit) have[f.id] = hit
    }
    setThumbs(have)
    void (async () => {
      for (const f of FILTERS) {
        if (!alive) return
        if (have[f.id]) continue
        await wait()
        try {
          const rendered = await renderPage(
            { ...page, filter: f.id, brightness: 0, contrast: 0, strokes: [], texts: [], pageSize: 'auto', photoScale: 1, photoX: 0, photoY: 0 },
            THUMB_EDGE,
            60,
          )
          const data = `data:image/jpeg;base64,${rendered.base64}`
          memo.set(`${key}|${f.id}`, data)
          while (memo.size > MEMO_LIMIT) {
            const oldest = memo.keys().next().value
            if (oldest === undefined) break
            memo.delete(oldest)
          }
          if (alive) setThumbs((t) => ({ ...t, [f.id]: data }))
        } catch {
          // A preview that fails stays as a plain tile.
        }
      }
    })()
    return () => {
      alive = false
    }
    // Only the picture, crop and turn change what the previews show.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return (
    <View>
      <ScrollView showsVerticalScrollIndicator={false} horizontal showsHorizontalScrollIndicator={false} style={styles.scroll} contentContainerStyle={styles.row}>
        {FILTERS.map((f) => {
          const on = page.filter === f.id
          return (
            <PressScale
              key={f.id}
              onPress={() => onPick(f.id)}
              accessibilityRole="button"
              accessibilityLabel={f.label}
              accessibilityState={{ selected: on }}
              style={styles.item}
            >
              <View style={[styles.thumb, on && styles.thumbOn]}>
                {thumbs[f.id] ? <Image source={{ uri: thumbs[f.id] }} style={styles.thumbImage} resizeMode="cover" /> : null}
              </View>
              <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1}>
                {f.label}
              </Text>
            </PressScale>
          )
        })}
      </ScrollView>
      <View style={styles.applyAll}>
        <Text style={[type.small, styles.applyText]}>{count > 1 ? `Apply to all ${count} pages` : 'Apply to all pages'}</Text>
        <Switch value={applyAll} onValueChange={onApplyAll} trackColor={{ true: colors.bar }} accessibilityLabel="Apply to all pages" />
      </View>
    </View>
  )
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    scroll: { flexGrow: 0, flexShrink: 0 },
    row: { gap: space.md, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm },
    item: { width: 72, alignItems: 'center', gap: 6 },
    thumb: { width: 72, height: 92, borderRadius: radius.sm, backgroundColor: colors.stage, borderWidth: 2, borderColor: 'transparent', overflow: 'hidden' },
    thumbOn: { borderColor: colors.gold },
    thumbImage: { width: '100%', height: '100%' },
    label: { fontFamily: fonts.sansMedium, fontSize: 12, color: colors.inkSoft, textAlign: 'center' },
    labelOn: { color: colors.goldDeep, fontFamily: fonts.sansSemi },
    applyAll: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingBottom: space.xs },
    applyText: { flex: 1 },
  })
