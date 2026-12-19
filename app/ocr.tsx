import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import * as Clipboard from 'expo-clipboard'
import { File } from 'expo-file-system'
import { router, useLocalSearchParams } from 'expo-router'
import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, ScrollView, Share, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { PressScale } from '@/components/PressScale'
import { OcrPageView, type PageStatus } from '@/components/OcrPageView'
import { Banner, Button, Header, Screen } from '@/components/ui'
import { orientedSize } from '@/imaging/marks'
import { renderToFile } from '@/imaging/render'
import { fileShots, openDocument, pickOcrFile, type Shot } from '@/ocr/fileSource'
import { recognizeImage } from '@/ocr/recognize'
import { type PickWord, joinWords, orderWords } from '@/ocr/select'
import { draftDir } from '@/pipeline/importPages'
import { useDraft } from '@/store/draft'
import { OCR_LANGUAGE } from '@/constants'
import { type Theme, fonts, space, useStyles, useTheme } from '@/theme'
import { success, tap } from '@/utils/haptics'

// What the list tells us about the rows on screen.
type Shown = { index?: number | null }

// `ratio` is height / width when it is known before the page is drawn.
type Item = { key: string; ratio: number | null; load: () => Promise<Shot> }
type PageResult = { text: string; uri: string; width: number; height: number; words: PickWord[] }
type PageState = { status: PageStatus; message: string; shot: Shot | null; result: PageResult | null }
type FileState = { status: 'loading' | 'ready' | 'error'; items: Item[]; name: string; message: string }

const ZOOMS = [1, 1.5, 2, 3]
const GAP = space.md
const DEFAULT_RATIO = 1.414
const EMPTY = new Set<number>()
const IDLE: PageState = { status: 'idle', message: '', shot: null, result: null }
const LOOKAHEAD = 1

// What was read from a page is kept for the session, so reopening the screen is instant.
const cache = new Map<string, PageResult>()

const wordCount = (text: string) => (text.trim().length === 0 ? 0 : text.trim().split(/\s+/).length)

// OCR screen. The pages sit one under the other and scroll like a document. Each page is read on the
// phone as it comes into view (the one after it too, so it is ready when you get there) and its words
// are laid over it, where they can be picked.
//   ?id=<pageId>        the scan being edited, opening at that page
//   ?uri=&name=&page=   the PDF open in the viewer, opening at that page
//   ?docId=&name=       any document saved in InterNyay (downloaded, then read)
//   ?pick=1             any PDF or photo chosen from the phone
//   ?source=draft       the text already read for the scan being uploaded (read only, no image)
export default function OcrScreen() {
  const { type, colors } = useTheme()
  const styles = useStyles(makeStyles)
  const { width: screenW } = useWindowDimensions()
  const { id, docId, name: docName, pick, source, uri: viewUri, page: viewPage } = useLocalSearchParams<{ uri?: string; page?: string; id?: string; docId?: string; name?: string; pick?: string; source?: string }>()
  const pages = useDraft((s) => s.pages)
  const sessionId = useDraft((s) => s.sessionId)
  const draftText = useDraft((s) => s.text)
  const language = OCR_LANGUAGE

  const mode = source === 'draft' ? 'text' : docId ? 'doc' : viewUri ? 'view' : pick ? 'pick' : 'pages'
  const [zoomAt, setZoomAt] = useState(0)
  const [file, setFile] = useState<FileState>({ status: 'loading', items: [], name: '', message: 'Opening the file' })
  const [attempt, setAttempt] = useState(0)
  const [copied, setCopied] = useState(false)
  const [locked, setLocked] = useState(false)
  const startAt = mode === 'view' ? Number(viewPage) || 0 : mode === 'pages' ? Math.max(0, pages.findIndex((p) => p.id === id)) : 0
  const [current, setCurrent] = useState(startAt)
  // The page the list opens at: the one asked for, then the one being read when the zoom changes.
  const [resume, setResume] = useState(startAt)
  const [selection, setSelection] = useState<{ page: number; picked: Set<number> } | null>(null)
  const [, redraw] = useState(0)

  // Pages of the scan being edited, turned into images the same way the editor shows them.
  const pageItems = useMemo<Item[]>(
    () =>
      pages.map((page) => {
        const size = orientedSize(page)
        return {
          key: `${page.id}:${page.rev}`,
          ratio: size.height / Math.max(1, size.width),
          load: () => renderToFile(page, 2200, 88, new File(draftDir(sessionId), `ocr-${page.id}.jpg`)),
        }
      }),
    [pages, sessionId],
  )

  // Saved documents are downloaded and a chosen file is opened; then each page becomes an image when it is needed.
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
        if (!cancelled) setFile({ status: 'ready', name: label, message: '', items: loaders.map((l, i) => ({ key: `${base}:${i}`, ratio: l.ratio, load: l.load })) })
      } catch (e) {
        if (!cancelled) setFile({ status: 'error', items: [], name: '', message: userMessage(e, 'Please try again.') })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [mode, docId, docName, viewUri, attempt])

  const items = mode === 'pages' ? pageItems : file.items
  const preparing = (mode === 'doc' || mode === 'pick' || mode === 'view') && file.status === 'loading'
  const prepFailed = (mode === 'doc' || mode === 'pick' || mode === 'view') && file.status === 'error'
  const reading = mode !== 'text' && !preparing && !prepFailed

  // ---- reading pages as they come into view ----
  const states = useRef<Record<number, PageState>>({})
  const visible = useRef<number[]>([])
  const running = useRef(false)
  const epoch = useRef(0)
  const itemsRef = useRef(items)
  itemsRef.current = items

  const put = (i: number, next: PageState) => {
    states.current = { ...states.current, [i]: next }
    redraw((n) => n + 1)
  }

  const readPage = async (i: number, run: number) => {
    const item = itemsRef.current[i]
    if (!item) return
    const key = `${item.key}:${language}`
    const hit = cache.get(key)
    if (hit) {
      put(i, { status: 'done', message: '', shot: { uri: hit.uri, width: hit.width, height: hit.height }, result: hit })
      return
    }
    try {
      put(i, { ...IDLE, status: 'loading' })
      const shot = await item.load()
      if (run !== epoch.current) return
      put(i, { ...IDLE, status: 'reading', shot })
      const read = await recognizeImage(shot.uri, shot.width, shot.height, language)
      const result: PageResult = { text: read.text.trim(), uri: shot.uri, width: shot.width, height: shot.height, words: orderWords(read.words) }
      cache.set(key, result)
      if (run !== epoch.current) return
      put(i, { status: 'done', message: '', shot, result })
    } catch (e) {
      if (run === epoch.current) put(i, { ...IDLE, status: 'error', message: userMessage(e, 'Please try again.') })
    }
  }

  // Reads one page at a time: the ones on screen first, top to bottom, then the page after them.
  const pump = useCallback(async () => {
    if (running.current) return
    running.current = true
    const run = epoch.current
    try {
      for (;;) {
        if (run !== epoch.current) break
        const shown = visible.current
        const ahead = shown.length > 0 ? Array.from({ length: LOOKAHEAD }, (_, k) => Math.max(...shown) + 1 + k) : []
        const next = [...shown, ...ahead].find((i) => i < itemsRef.current.length && (states.current[i] ?? IDLE).status === 'idle')
        if (next === undefined) break
        await readPage(next, run)
      }
    } finally {
      running.current = false
    }
    // The list may have changed while the last page was being read.
    if (run !== epoch.current) void pump()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language])

  // A different file or a re-read starts clean.
  useEffect(() => {
    epoch.current += 1
    states.current = {}
    setSelection(null)
    redraw((n) => n + 1)
    if (reading) void pump()
  }, [items, reading, attempt, pump])

  const viewable = useRef(({ viewableItems }: { viewableItems: Shown[] }) => {
    const shown = viewableItems.map((v) => v.index).filter((n): n is number => typeof n === 'number').sort((a, b) => a - b)
    visible.current = shown
    if (shown.length > 0) setCurrent(shown[0])
    void pump()
  }).current
  const viewConfig = useRef({ itemVisiblePercentThreshold: 12 }).current

  const retry = (i: number) => {
    states.current = { ...states.current, [i]: IDLE }
    redraw((n) => n + 1)
    void pump()
  }

  // ---- layout ----
  const zoom = ZOOMS[zoomAt]
  const frameW = screenW - space.sm * 2
  const pageW = Math.round(frameW * zoom)
  const heightOf = (i: number) => {
    const st = states.current[i]
    const ratio = st?.shot ? st.shot.height / Math.max(1, st.shot.width) : (items[i]?.ratio ?? DEFAULT_RATIO)
    return Math.round(pageW * ratio)
  }
  // With every page size known up front the list can jump to a page and keep its place while pages are read.
  const sizesKnown = items.length > 0 && items.every((it) => it.ratio !== null)
  const layout = useMemo(() => {
    if (!sizesKnown) return null
    let top = 0
    return items.map((it) => {
      const length = Math.round(pageW * (it.ratio as number)) + CAPTION + GAP
      const row = { length, offset: top }
      top += length
      return row
    })
  }, [items, pageW, sizesKnown])
  const initial = layout && resume > 0 && resume < items.length ? resume : undefined

  // ---- text ----
  const pageText = (i: number) => states.current[i]?.result?.text ?? ''
  const allText = () => {
    const parts: string[] = []
    items.forEach((_, i) => {
      const t = pageText(i)
      if (t.length > 0) parts.push(items.length > 1 ? `Page ${i + 1}\n${t}` : t)
    })
    return parts.join('\n\n')
  }

  const chosen = (() => {
    if (!selection || selection.picked.size === 0) return ''
    const words = states.current[selection.page]?.result?.words
    return words ? joinWords(words, selection.picked) : ''
  })()
  const partial = chosen.length > 0
  const everything = mode === 'text' ? draftText : allText()
  const out = partial ? chosen : everything
  const done = Object.values(states.current).filter((s) => s.status === 'done').length
  const busyPages = Object.values(states.current).some((s) => s.status === 'loading' || s.status === 'reading')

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

  const zoomBy = (step: number) => {
    setResume(current)
    setZoomAt((z) => Math.min(ZOOMS.length - 1, Math.max(0, z + step)))
  }

  const failMessage = `The file could not be opened. ${file.message}`

  const pageSelect = (i: number) => {
    const words = states.current[i]?.result?.words
    if (!words || words.length === 0) return
    tap()
    setSelection({ page: i, picked: new Set(words.map((_, k) => k)) })
  }

  const renderPage = ({ index }: { index: number }) => {
    const st = states.current[index] ?? IDLE
    const shot = st.shot
    return (
      <View style={styles.row}>
        <OcrPageView
          width={pageW}
          height={heightOf(index)}
          uri={shot?.uri ?? null}
          sourceWidth={shot?.width ?? 0}
          words={st.result?.words ?? null}
          status={st.status}
          message={st.message}
          selected={selection?.page === index ? selection.picked : EMPTY}
          onChange={(next) => setSelection({ page: index, picked: next })}
          onLock={setLocked}
          onRetry={() => retry(index)}
        />
        <View style={styles.caption}>
          <Text style={styles.captionText}>{items.length > 1 ? `Page ${index + 1} of ${items.length}` : 'Page 1'}</Text>
          {st.status === 'done' && st.result && st.result.words.length > 0 ? (
            <PressScale onPress={() => pageSelect(index)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Select all text on page ${index + 1}`}>
              <Text style={styles.captionLink}>{`Select all · ${wordCount(st.result.text)} words`}</Text>
            </PressScale>
          ) : null}
        </View>
      </View>
    )
  }

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Read text (OCR)" onBack={() => router.back()} />

      {mode === 'text' ? (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
          {draftText.trim().length === 0 ? <Banner tone="info" message="No text was found. Try a clearer, well lit page." /> : null}
          {draftText.length > 0 ? (
            <>
              <Text style={type.small}>{`${wordCount(draftText)} words`}</Text>
              <Text selectable style={[type.body, styles.text]}>
                {draftText}
              </Text>
            </>
          ) : null}
        </ScrollView>
      ) : null}

      {preparing ? (
        <View style={styles.busy}>
          <ActivityIndicator color={colors.bar} />
          <Text style={type.small}>{file.message}</Text>
        </View>
      ) : null}
      {prepFailed ? (
        <View style={styles.content}>
          <Banner tone="bad" message={failMessage} action="Try again" onAction={() => setAttempt((n) => n + 1)} />
        </View>
      ) : null}
      {reading && items.length === 0 ? (
        <View style={styles.content}>
          <Banner tone="info" message="There are no pages to read." />
        </View>
      ) : null}

      {reading && items.length > 0 ? (
        <>
          <ScrollView showsVerticalScrollIndicator={false}
            horizontal
            style={styles.frame}
            contentContainerStyle={{ width: pageW + space.sm * 2 }}
            scrollEnabled={!locked && zoom > 1}
            showsHorizontalScrollIndicator={false}
            bounces={false}
            nestedScrollEnabled
          >
            <FlatList
              key={`${zoomAt}:${items.length}`}
              style={styles.flex}
              data={items}
              keyExtractor={(it) => it.key}
              renderItem={renderPage}
              extraData={[redrawKey(states.current), selection, zoomAt]}
              contentContainerStyle={styles.list}
              scrollEnabled={!locked}
              onViewableItemsChanged={viewable}
              viewabilityConfig={viewConfig}
              getItemLayout={layout ? (_, index) => ({ length: layout[index].length, offset: layout[index].offset, index }) : undefined}
              initialScrollIndex={initial}
              initialNumToRender={3}
              maxToRenderPerBatch={3}
              windowSize={7}
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
            />
          </ScrollView>

          <View style={styles.toolbar}>
            <Text style={styles.pageText} accessibilityLiveRegion="polite">
              {items.length > 1 ? `Page ${Math.min(current, items.length - 1) + 1} of ${items.length}` : 'Page 1'}
              {busyPages ? '  ·  reading…' : done > 0 ? `  ·  ${done} read` : ''}
            </Text>
            <View style={styles.flex} />
            {selection && selection.picked.size > 0 ? (
              <PressScale onPress={() => setSelection(null)} style={styles.link} accessibilityRole="button" accessibilityLabel="Clear selection">
                <Text style={styles.linkText}>{`Clear (${selection.picked.size})`}</Text>
              </PressScale>
            ) : null}
            <ZoomButton icon="zoom-out" label="Zoom out" disabled={zoomAt <= 0} onPress={() => zoomBy(-1)} />
            <Text style={styles.zoomText}>{`${Math.round(zoom * 100)}%`}</Text>
            <ZoomButton icon="zoom-in" label="Zoom in" disabled={zoomAt >= ZOOMS.length - 1} onPress={() => zoomBy(1)} />
          </View>
        </>
      ) : null}

      <View style={styles.actions}>
        <Button label={copied ? 'Copied' : partial ? 'Copy selected' : 'Copy all text'} icon={copied ? 'check' : 'copy'} variant="secondary" onPress={() => void copy()} disabled={out.length === 0} style={styles.flex} />
        <Button label={partial ? 'Share selected' : 'Share'} icon="share-2" onPress={() => void share()} disabled={out.length === 0} style={styles.flex} />
      </View>
    </Screen>
  )
}

// Height of the "Page n of N" line under each page, used when sizes are laid out in advance.
const CAPTION = 28

// A value that changes whenever a page's state does, so the list redraws its rows.
function redrawKey(states: Record<number, PageState>): string {
  return Object.entries(states)
    .map(([i, s]) => `${i}${s.status[0]}${s.shot ? 1 : 0}`)
    .join(',')
}

function ZoomButton({ icon, label, disabled, onPress }: { icon: ComponentProps<typeof Feather>['name']; label: string; disabled: boolean; onPress: () => void }) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <PressScale
      onPress={() => {
        tap()
        onPress()
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[styles.zoomBtn, disabled && styles.off]}
    >
      <Feather name={icon} size={21} color={colors.ink} />
    </PressScale>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: space.lg, gap: space.md },
  frame: { flex: 1 },
  list: { paddingHorizontal: space.sm, paddingTop: space.xs, paddingBottom: space.lg },
  row: { marginBottom: GAP },
  caption: { height: CAPTION, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2 },
  captionText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  captionLink: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.bar },
  toolbar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface },
  pageText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  link: { height: 44, justifyContent: 'center', paddingHorizontal: space.sm },
  linkText: { fontFamily: fonts.sansMedium, fontSize: 14, color: colors.ink },
  zoomBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  zoomText: { minWidth: 42, textAlign: 'center', fontFamily: fonts.sansMedium, fontSize: 13, color: colors.inkSoft },
  off: { opacity: 0.3 },
  busy: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  text: { lineHeight: 24 },
  actions: { flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.sm },
})
