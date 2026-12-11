import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import { Directory, File, Paths } from 'expo-file-system'
import { router, useLocalSearchParams } from 'expo-router'
import { memo, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { SwapImage } from '@/components/SwapImage'
import { Banner, Button, Header, Screen } from '@/components/ui'
import { orientedSize } from '@/imaging/marks'
import { renderToFile } from '@/imaging/render'
import { usePreview } from '@/imaging/usePreview'
import { markupShots, openDocument, pickOcrFile } from '@/ocr/fileSource'
import { buildLocalPdf, sharePdf } from '@/pdf/localPdf'
import type { EditPage } from '@/pipeline/types'
import { useMarkup } from '@/store/markup'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { success, tap } from '@/utils/haptics'

// Markup on any document in the app: a saved InterNyay document, the PDF open in the viewer, or a PDF
// or photo from the phone. The pages are private pictures drawn from the file; the file itself, and
// the PDF on the InterNyay web app, are never changed. "Save a copy" makes a new PDF on the phone.
//   ?docId=&name=   a saved document (downloaded, or the copy already on the phone)
//   ?uri=&name=     a PDF that is already on the phone (the viewer's)
//   ?pick=1         any PDF or photo chosen from the phone

type Load = { status: 'loading' | 'ready' | 'error'; message: string }

const PageCard = memo(function PageCard({ page, index, total, width }: { page: EditPage; index: number; total: number; width: number }) {
  const styles = useStyles(makeStyles)
  const { colors } = useTheme()
  const size = orientedSize(page)
  const height = Math.round((width * size.height) / size.width)
  const preview = usePreview(page, 1100, 60, 'markup-list')
  const marks = page.strokes.length + page.texts.length
  return (
    <Pressable
      onPress={() => {
        tap()
        router.push({ pathname: '/annotate', params: { id: page.id, mode: 'markup', src: 'markup' } })
      }}
      accessibilityRole="button"
      accessibilityLabel={`Mark up page ${index + 1} of ${total}`}
      style={styles.card}
    >
      <View style={[styles.sheet, { width, height }]}>
        <SwapImage uri={preview.uri} tag={preview.rev} />
        {preview.busy && !preview.uri ? <ActivityIndicator color={colors.bar} style={StyleSheet.absoluteFill} /> : null}
      </View>
      <View style={styles.cardFoot}>
        <Text style={styles.pageNo}>{`Page ${index + 1} of ${total}`}</Text>
        <View style={[styles.badge, marks > 0 && styles.badgeOn]}>
          <Feather name="edit-3" size={13} color={marks > 0 ? colors.white : colors.inkSoft} />
          <Text style={[styles.badgeText, marks > 0 && styles.badgeTextOn]}>{marks > 0 ? 'Marked' : 'Tap to mark up'}</Text>
        </View>
      </View>
    </Pressable>
  )
})

export default function MarkupDocument() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const { width } = useWindowDimensions()
  const { docId, name: docName, uri: viewUri, pick } = useLocalSearchParams<{ docId?: string; name?: string; uri?: string; pick?: string }>()
  const pages = useMarkup((s) => s.pages)
  const name = useMarkup((s) => s.name)
  const [load, setLoad] = useState<Load>({ status: 'loading', message: 'Opening the file' })
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoad({ status: 'loading', message: docId ? 'Downloading the document' : 'Opening the file' })
    void (async () => {
      try {
        let uri: string
        let isPdf = true
        let label = docName ?? 'Document'
        if (docId) {
          uri = await openDocument({ id: docId, name: label })
        } else if (viewUri) {
          uri = viewUri
        } else {
          const chosen = await pickOcrFile()
          if (!chosen) {
            if (!cancelled) router.back()
            return
          }
          uri = chosen.uri
          isPdf = chosen.pdf
          label = chosen.name.replace(/\.[^.]+$/, '')
        }
        if (!cancelled) setLoad({ status: 'loading', message: 'Preparing the pages' })
        const shots = await markupShots(uri, isPdf)
        if (cancelled) return
        if (shots.length === 0) throw new Error('This file has no pages.')
        useMarkup.getState().start(label.replace(/\.pdf$/i, ''), shots)
        setLoad({ status: 'ready', message: '' })
      } catch (e) {
        if (!cancelled) setLoad({ status: 'error', message: userMessage(e, 'Please try again.') })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [docId, viewUri, pick, docName, attempt])

  // The marked pages are only a working copy; they go when this screen closes.
  useEffect(() => () => useMarkup.getState().reset(), [])

  const marked = pages.filter((p) => p.strokes.length > 0 || p.texts.length > 0).length

  const leave = () => {
    if (marked === 0) {
      router.back()
      return
    }
    Alert.alert('Leave without saving?', 'The marks you added will be lost. The original document is not changed either way.', [
      { text: 'Keep marking up', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => router.back() },
    ])
  }

  // Draws every page with its marks into a new PDF. The original document is never written to.
  const saveCopy = async () => {
    setSaving(true)
    try {
      const dir = new Directory(Paths.cache, 'markup-export')
      if (dir.exists) dir.delete()
      dir.create({ intermediates: true })
      const files: { uri: string; width: number; height: number }[] = []
      const current = useMarkup.getState().pages
      for (let i = 0; i < current.length; i++) {
        const p = current[i]
        files.push(await renderToFile(p, Math.max(p.width, p.height), 90, new File(dir, `page-${i + 1}.jpg`)))
      }
      const pdf = await buildLocalPdf(files, `${useMarkup.getState().name || 'Document'} (marked)`)
      dir.delete()
      success()
      await sharePdf(pdf, pdf.name)
    } catch (e) {
      Alert.alert('Could not save a copy', userMessage(e, 'Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  const cardWidth = width - space.lg * 2

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title={name.length > 0 ? name : 'Markup'} leftTitle onBack={leave} />
      {load.status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.bar} size="large" />
          <Text style={type.small}>{load.message}</Text>
        </View>
      ) : null}
      {load.status === 'error' ? (
        <View style={styles.pad}>
          <Banner tone="bad" message={`The file could not be opened. ${load.message}`} action="Try again" onAction={() => setAttempt((n) => n + 1)} />
        </View>
      ) : null}
      {load.status === 'ready' ? (
        <>
          <FlatList
            data={pages}
            keyExtractor={(p) => p.id}
            contentContainerStyle={styles.list}
            initialNumToRender={2}
            maxToRenderPerBatch={2}
            windowSize={5}
            removeClippedSubviews
            renderItem={({ item, index }) => <PageCard page={item} index={index} total={pages.length} width={cardWidth} />}
            ListHeaderComponent={
              <View style={styles.note}>
                <Feather name="shield" size={16} color={colors.inkSoft} />
                <Text style={[type.small, styles.noteText]}>Tap a page to mark it up. Your marks stay on this phone; the document in InterNyay is not changed.</Text>
              </View>
            }
          />
          <View style={styles.actions}>
            <Button
              label={saving ? 'Saving…' : marked > 0 ? `Save a copy (${marked} page${marked === 1 ? '' : 's'} marked)` : 'Mark up a page to save a copy'}
              icon="share-2"
              onPress={() => void saveCopy()}
              disabled={marked === 0 || saving}
              loading={saving}
              style={styles.flex}
            />
          </View>
        </>
      ) : null}
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: space.lg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  list: { padding: space.lg, gap: space.lg },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingBottom: space.xs },
  noteText: { flex: 1 },
  card: { gap: space.sm },
  sheet: { backgroundColor: '#FFFFFF', borderRadius: 4, overflow: 'hidden', borderWidth: 1, borderColor: colors.line },
  cardFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pageNo: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.barTint },
  badgeOn: { backgroundColor: colors.bar },
  badgeText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  badgeTextOn: { color: colors.white },
  actions: { flexDirection: 'row', paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface },
})
