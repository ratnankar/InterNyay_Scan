import { useQuery } from '@tanstack/react-query'
import * as Clipboard from 'expo-clipboard'
import { File } from 'expo-file-system'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Share, ScrollView, StyleSheet, Text, View } from 'react-native'
import { documentsApi } from '@/api/endpoints'
import { Banner, Button, Chip, Header, Screen, SkeletonRows } from '@/components/ui'
import { renderToFile } from '@/imaging/render'
import { recognizeImage } from '@/ocr/recognize'
import { draftDir } from '@/pipeline/importPages'
import { useDraft } from '@/store/draft'
import { useSettings } from '@/store/settings'
import { type Theme, space, useStyles, useTheme } from '@/theme'
import { success } from '@/utils/haptics'

type Scope = 'page' | 'all'
type Run = { status: 'running' | 'done' | 'error'; text: string; message: string }

// Text read from a page is kept for the session, so reopening the screen is instant.
const cache = new Map<string, string>()

const wordCount = (text: string) => (text.trim().length === 0 ? 0 : text.trim().split(/\s+/).length)

// OCR screen. Read only: it shows the text found on the scan so it can be copied or shared.
//   ?id=<pageId>      reads a page of the scan being edited (with a This page / All pages switch)
//   ?source=draft     shows the text already read for the scan being uploaded
//   ?docId=<id>       shows the text stored with a saved document
export default function OcrScreen() {
  const { type } = useTheme()
  const styles = useStyles(makeStyles)
  const { id, docId, source } = useLocalSearchParams<{ id?: string; docId?: string; source?: string }>()
  const pages = useDraft((s) => s.pages)
  const sessionId = useDraft((s) => s.sessionId)
  const draftText = useDraft((s) => s.text)
  const language = useSettings((s) => s.language)

  const live = !docId && source !== 'draft'
  const target = pages.find((p) => p.id === id) ?? pages[0]
  const [scope, setScope] = useState<Scope>('page')
  const [run, setRun] = useState<Run>({ status: 'running', text: '', message: '' })
  const [copied, setCopied] = useState(false)
  const [attempt, setAttempt] = useState(0)

  const remote = useQuery({
    queryKey: ['docText', docId],
    queryFn: () => documentsApi.getText(docId as string),
    enabled: !!docId,
  })

  useEffect(() => {
    if (!live) return
    const list = scope === 'all' ? pages : target ? [target] : []
    if (list.length === 0) {
      setRun({ status: 'done', text: '', message: '' })
      return
    }
    let cancelled = false
    setRun({ status: 'running', text: '', message: list.length > 1 ? `Reading page 1 of ${list.length}` : 'Reading the page' })
    void (async () => {
      try {
        const parts: string[] = []
        for (let i = 0; i < list.length; i++) {
          if (cancelled) return
          if (list.length > 1) setRun({ status: 'running', text: '', message: `Reading page ${i + 1} of ${list.length}` })
          const page = list[i]
          const key = `${page.id}:${page.rev}:${language}`
          let text = cache.get(key)
          if (text === undefined) {
            const out = await renderToFile(page, 1600, 80, new File(draftDir(sessionId), `ocr-${page.id}.jpg`))
            text = (await recognizeImage(out.uri, out.width, out.height, language)).text.trim()
            cache.set(key, text)
          }
          if (text.length > 0) parts.push(list.length > 1 ? `Page ${pages.findIndex((p) => p.id === page.id) + 1}\n${text}` : text)
        }
        if (!cancelled) setRun({ status: 'done', text: parts.join('\n\n'), message: '' })
      } catch (e) {
        if (!cancelled) setRun({ status: 'error', text: '', message: e instanceof Error ? e.message : 'Please try again.' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [live, scope, target?.id, target?.rev, pages.length, language, sessionId, attempt])

  const text = docId ? (remote.data?.text ?? '') : live ? run.text : draftText
  const loading = docId ? remote.isLoading : live ? run.status === 'running' : false
  const failed = docId ? remote.isError : live && run.status === 'error'
  const empty = !loading && !failed && text.trim().length === 0

  const copy = async () => {
    await Clipboard.setStringAsync(text)
    success()
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const share = () => {
    void Share.share({ message: text })
  }

  const retry = () => {
    if (docId) void remote.refetch()
    else setAttempt((n) => n + 1)
  }

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title="Scanned text" onBack={() => router.back()} />
      {live && pages.length > 1 ? (
        <View style={styles.scope}>
          <Chip label="This page" active={scope === 'page'} onPress={() => setScope('page')} />
          <Chip label="All pages" active={scope === 'all'} onPress={() => setScope('all')} />
        </View>
      ) : null}
      <ScrollView contentContainerStyle={styles.content}>
        {docId && remote.isLoading ? <SkeletonRows count={2} /> : null}
        {live && run.status === 'running' ? (
          <View style={styles.busy}>
            <ActivityIndicator />
            <Text style={type.small}>{run.message}</Text>
          </View>
        ) : null}
        {failed ? (
          <Banner tone="bad" message={docId ? 'The text could not be loaded.' : `The page could not be read. ${run.message}`} action="Try again" onAction={retry} />
        ) : null}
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
      <View style={styles.actions}>
        <Button label={copied ? 'Copied' : 'Copy'} icon={copied ? 'check' : 'copy'} variant="secondary" onPress={() => void copy()} disabled={text.length === 0 || loading} style={styles.flex} />
        <Button label="Share" icon="share-2" onPress={share} disabled={text.length === 0 || loading} style={styles.flex} />
      </View>
    </Screen>
  )
}

const makeStyles = (_theme: Theme) => StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: space.lg, gap: space.md },
  scope: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm },
  busy: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  text: { lineHeight: 24 },
  actions: { flexDirection: 'row', gap: space.md, padding: space.lg },
})
