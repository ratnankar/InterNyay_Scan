import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import * as Clipboard from 'expo-clipboard'
import { File } from 'expo-file-system'
import { router, useLocalSearchParams } from 'expo-router'
import { type ComponentProps, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, Share, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SelectableImage } from '@/components/SelectableImage'
import { Banner, Button, Chip, Header, Screen } from '@/components/ui'
import { renderToFile } from '@/imaging/render'
import { fileShots, openDocument, pickOcrFile, type Shot } from '@/ocr/fileSource'
import { recognizeImage } from '@/ocr/recognize'
import { type PickWord, joinWords, orderWords } from '@/ocr/select'
import { draftDir } from '@/pipeline/importPages'
import { useDraft } from '@/store/draft'
import { OCR_LANGUAGE } from '@/constants'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { success, tap } from '@/utils/haptics'

type Scope = 'page' | 'all'
type Tab = 'image' | 'text'
type Item = { key: string; load: () => Promise<Shot> }
type PageResult = { text: string; uri: string; width: number; height: number; words: PickWord[] }
type Run = { status: 'running' | 'done' | 'error'; text: string; message: string; first: PageResult | null }
type FileState = { status: 'loading' | 'ready' | 'error'; items: Item[]; name: string; message: string }

// What was read from a page is kept for the session, so reopening the screen is instant.
const cache = new Map<string, PageResult>()

const wordCount = (text: string) => (text.trim().length === 0 ? 0 : text.trim().split(/\s+/).length)

// OCR screen. It reads text on the phone and shows it on the page image, where words can be picked.
//   ?id=<pageId>        a page of the scan being edited
//   ?uri=&name=&page=   the PDF open in the viewer, starting at that page
//   ?docId=&name=       any document saved in InterNyay (downloaded, then read)
//   ?pick=1             any PDF or photo chosen from the phone
//   ?source=draft       the text already read for the scan being uploaded (read only, no image)
function PagerButton({ icon, label, disabled, onPress }: { icon: ComponentProps<typeof Feather>['name']; label: string; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <Pressable
      onPress={() => {
        tap()
        onPress()
      }}
      disabled={disabled}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[styles.pagerBtn, disabled && styles.pagerOff]}
    >
      <Feather name={icon} size={22} color={colors.ink} />
    </Pressable>
  )
}

export default function OcrScreen() {
  const { type, colors } = useTheme()
  const styles = useStyles(makeStyles)
  const { id, docId, name: docName, pick, source, uri: viewUri, page: viewPage } = useLocalSearchParams<{ uri?: string; page?: string; id?: string; docId?: string; name?: string; pick?: string; source?: string }>()
  const pages = useDraft((s) => s.pages)
  const sessionId = useDraft((s) => s.sessionId)
  const draftText = useDraft((s) => s.text)
  const language = OCR_LANGUAGE

  const mode = source === 'draft' ? 'text' : docId ? 'doc' : viewUri ? 'view' : pick ? 'pick' : 'pages'
  const [scope, setScope] = useState<Scope>('page')
  const [tab, setTab] = useState<Tab>('image')
  const [zoom, setZoom] = useState(1)
  const [index, setIndex] = useState(() => (viewUri ? Number(viewPage) || 0 : Math.max(0, pages.findIndex((p) => p.id === id))))
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [run, setRun] = useState<Run>({ status: 'running', text: '', message: '', first: null })
  const [file, setFile] = useState<FileState>({ status: 'loading', items: [], name: '', message: 'Opening the file' })
  const [copied, setCopied] = useState(false)
  const [attempt, setAttempt] = useState(0)

  // Pages of the scan being edited, turned into images the same way the editor shows them.
  const pageItems = useMemo<Item[]>(
    () =>
      pages.map((page) => ({
        key: `${page.id}:${page.rev}`,
        load: () => renderToFile(page, 2200, 88, new File(draftDir(sessionId), `ocr-${page.id}.jpg`)),
      })),
    [pages, sessionId],
  )

  // Saved documents are downloaded and a chosen file is opened; then each page becomes an image.
  useEffect(() => {
    if (mode !== 'doc' && mode !== 'pick' && mode !== 'view') return
    let cancelled = false
    setFile({ status: 'loading', items: [], name: '', message: mode === 'doc' ? 'Downloading the document' : 'Opening the file' })
    void (async () => {
      try {
        let uri: string
        let isPdf = true
        let label: string
        let base: string
        if (mode === 'doc') {
          uri = await openDocument({ id: docId as string, name: docName ?? 'document' })
          label = docName ?? 'Document'
          base = `doc:${docId}`
        } else if (mode === 'view') {
          uri = viewUri as string
          label = docName ?? 'Document'
          base = `view:${uri}:${new File(uri).size}`
        } else {
          const chosen = await pickOcrFile()
          if (!chosen) {
            if (!cancelled) router.back()
            return
          }
          uri = chosen.uri
          isPdf = chosen.pdf
          label = chosen.name
          base = `file:${chosen.uri}`
          if (!cancelled) setFile((f) => ({ ...f, name: label, message: 'Opening the file' }))
        }
        const loaders = await fileShots(uri, isPdf)
        if (!cancelled) setFile({ status: 'ready', name: label, message: '', items: loaders.map((load, i) => ({ key: `${base}:${i}`, load })) })
      } catch (e) {
        if (!cancelled) setFile({ status: 'error', items: [], name: '', message: userMessage(e, 'Please try again.') })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [mode, docId, docName, viewUri, attempt])

  const items = mode === 'pages' ? pageItems : file.items
  const at = Math.min(index, Math.max(0, items.length - 1))
  const preparing = (mode === 'doc' || mode === 'pick' || mode === 'view') && file.status === 'loading'
  const prepFailed = (mode === 'doc' || mode === 'pick' || mode === 'view') && file.status === 'error'
  const reading = mode !== 'text' && !preparing && !prepFailed

  useEffect(() => {
    if (!reading) return
    const list = scope === 'all' ? items : items[at] ? [items[at]] : []
    if (list.length === 0) {
      setRun({ status: 'done', text: '', message: '', first: null })
      return
    }
    let cancelled = false
    setPicked(new Set())
    setRun({ status: 'running', text: '', message: list.length > 1 ? `Reading page 1 of ${list.length}` : 'Reading the page', first: null })
    void (async () => {
      try {
        const parts: string[] = []
        let first: PageResult | null = null
        for (let i = 0; i < list.length; i++) {
          if (cancelled) return
          if (list.length > 1) setRun({ status: 'running', text: '', message: `Reading page ${i + 1} of ${list.length}`, first: null })
          const key = `${list[i].key}:${language}`
          let result = cache.get(key)
          if (!result) {
            const shot = await list[i].load()
            const read = await recognizeImage(shot.uri, shot.width, shot.height, language)
            result = { text: read.text.trim(), uri: shot.uri, width: shot.width, height: shot.height, words: orderWords(read.words) }
            cache.set(key, result)
          }
          if (i === 0) first = result
          if (result.text.length > 0) parts.push(list.length > 1 ? `Page ${items.indexOf(list[i]) + 1}\n${result.text}` : result.text)
        }
        if (!cancelled) setRun({ status: 'done', text: parts.join('\n\n'), message: '', first: list.length === 1 ? first : null })
      } catch (e) {
        if (!cancelled) setRun({ status: 'error', text: '', message: userMessage(e, 'Please try again.'), first: null })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reading, items, scope, at, language, attempt])

  const text = mode === 'text' ? draftText : run.text
  const loading = preparing || (reading && run.status === 'running')
  const failed = prepFailed || (reading && run.status === 'error')
  const empty = !loading && !failed && text.trim().length === 0
  const busyMessage = preparing ? file.message : run.message
  const failMessage = prepFailed ? `The file could not be opened. ${file.message}` : `This page could not be read. ${run.message}`

  // Picking words on the image needs a single page that has words to pick.
  const page = reading && scope === 'page' && !loading && !failed ? run.first : null
  const canPick = !!page && page.words.length > 0
  const onImage = canPick && tab === 'image'
  const chosen = onImage && page && picked.size > 0 ? joinWords(page.words, picked) : ''
  const out = chosen.length > 0 ? chosen : text
  const partial = chosen.length > 0

  // A different page starts whole on the screen.
  const pageUri = page?.uri
  useEffect(() => {
    setZoom(1)
  }, [pageUri])

  const copy = async () => {
    await Clipboard.setStringAsync(out)
    success()
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const share = async () => {
    try {
      await Share.share({ message: out })
    } catch {
      // Browsers without a share sheet: copy instead.
      await copy()
    }
  }

  const label = mode === 'pick' || mode === 'doc' || mode === 'view' ? file.name || docName || '' : ''

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Read text (OCR)" onBack={() => router.back()} />
      {label.length > 0 ? (
        <Text style={[type.small, styles.fileName]} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
      {reading && items.length > 1 ? (
        <View style={styles.scope}>
          <Chip label="This page" active={scope === 'page'} onPress={() => setScope('page')} />
          <Chip label="All pages" active={scope === 'all'} onPress={() => setScope('all')} />
        </View>
      ) : null}
      {reading && scope === 'page' && items.length > 1 ? (
        <View style={styles.pager}>
          <PagerButton icon="chevrons-left" label="First page" disabled={at <= 0} onPress={() => setIndex(0)} />
          <PagerButton icon="chevron-left" label="Previous page" disabled={at <= 0} onPress={() => setIndex(at - 1)} />
          <Text style={[type.small, styles.pageText]} accessibilityLiveRegion="polite">{`Page ${at + 1} of ${items.length}`}</Text>
          <PagerButton icon="chevron-right" label="Next page" disabled={at >= items.length - 1} onPress={() => setIndex(at + 1)} />
          <PagerButton icon="chevrons-right" label="Last page" disabled={at >= items.length - 1} onPress={() => setIndex(items.length - 1)} />
        </View>
      ) : null}
      {canPick ? (
        <View style={styles.scope}>
          <Chip label="Select on image" active={tab === 'image'} onPress={() => setTab('image')} />
          <Chip label="Full text" active={tab === 'text'} onPress={() => setTab('text')} />
        </View>
      ) : null}

      {onImage && page ? (
        <View style={styles.pickArea}>
          <Text style={[type.small, styles.pickHint]}>
            {picked.size > 0 ? `${picked.size} ${picked.size === 1 ? 'word' : 'words'} selected` : 'Tap a word, or press on a word and drag across the text you want. Pinch with two fingers to zoom, drag the page to move it.'}
          </Text>
          <SelectableImage key={page.uri} uri={page.uri} width={page.width} height={page.height} words={page.words} selected={picked} onChange={setPicked} zoom={zoom} onZoomChange={setZoom} />
          <View style={styles.pickTools}>
            <Button label="Select all" icon="check-square" variant="secondary" onPress={() => setPicked(new Set(page.words.map((_, i) => i)))} style={styles.flex} />
            <Button label="Clear" icon="x" variant="secondary" onPress={() => setPicked(new Set())} disabled={picked.size === 0} style={styles.flex} />
            <Button label={zoom > 1.05 ? 'Fit page' : 'Zoom in'} icon={zoom > 1.05 ? 'zoom-out' : 'zoom-in'} variant="secondary" onPress={() => setZoom((z) => (z > 1.05 ? 1 : 2.2))} style={styles.flex} />
          </View>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {loading ? (
            <View style={styles.busy}>
              <ActivityIndicator color={colors.bar} />
              <Text style={type.small}>{busyMessage}</Text>
            </View>
          ) : null}
          {failed ? <Banner tone="bad" message={failMessage} action="Try again" onAction={() => setAttempt((n) => n + 1)} /> : null}
          {empty ? <Banner tone="info" message="No text was found. Try a clearer, well lit page." /> : null}
          {text.length > 0 && !loading ? (
            <>
              <Text style={type.small}>{`${wordCount(text)} words`}</Text>
              <Text selectable style={[type.body, styles.text]}>
                {text}
              </Text>
            </>
          ) : null}
        </ScrollView>
      )}

      <View style={styles.actions}>
        <Button label={copied ? 'Copied' : partial ? 'Copy selected' : 'Copy'} icon={copied ? 'check' : 'copy'} variant="secondary" onPress={() => void copy()} disabled={out.length === 0 || loading} style={styles.flex} />
        <Button label={partial ? 'Share selected' : 'Share'} icon="share-2" onPress={() => void share()} disabled={out.length === 0 || loading} style={styles.flex} />
      </View>
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: space.lg, gap: space.md },
  fileName: { paddingHorizontal: space.lg, paddingTop: space.sm },
  scope: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.xs, marginHorizontal: space.lg, marginTop: space.sm, paddingHorizontal: space.xs, borderRadius: radius.md, backgroundColor: colors.barTint },
  pagerBtn: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center' },
  pagerOff: { opacity: 0.3 },
  pageText: { flex: 1, textAlign: 'center', fontFamily: fonts.sansMedium },
  busy: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  text: { lineHeight: 24 },
  pickArea: { flex: 1, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
  pickHint: { minHeight: 20 },
  pickTools: { flexDirection: 'row', gap: space.sm },
  actions: { flexDirection: 'row', gap: space.md, padding: space.lg },
})
