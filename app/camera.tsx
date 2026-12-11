import { userMessage } from '@/utils/errors'
import { router, useLocalSearchParams } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native'
import { InAppCamera } from '@/components/InAppCamera'
import { MAX_PAGES } from '@/constants'
import { rememberQuad } from '@/imaging/render'
import { pageFromPhoto } from '@/pipeline/importPages'
import { scanWithSystemScanner } from '@/pipeline/systemScanner'
import type { EditPage } from '@/pipeline/types'
import { useDraft } from '@/store/draft'
import { success, warn } from '@/utils/haptics'

// Camera scans use the phone's own document scanner (ML Kit on Android, VisionKit on iOS), which finds
// and straightens the page itself. The in-app camera is used only where that scanner cannot start.
export default function Camera() {
  const { append, retake, mode } = useLocalSearchParams<{ append?: string; retake?: string; mode?: string }>()
  const idCard = mode === 'id'
  const [fallback, setFallback] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    if (idCard || started.current) return
    started.current = true

    const run = async () => {
      const room = retake ? 1 : MAX_PAGES - useDraft.getState().pages.length
      if (room <= 0) {
        Alert.alert('Page limit reached', `A scan can have up to ${MAX_PAGES} pages.`)
        router.back()
        return
      }

      let uris: string[]
      try {
        uris = await scanWithSystemScanner(room)
      } catch {
        setFallback(true)
        return
      }
      if (uris.length === 0) {
        router.back()
        return
      }

      try {
        const { sessionId } = useDraft.getState()
        const pages: EditPage[] = []
        for (const uri of uris) {
          // The scanner has already cropped the page, so edges are not searched for again.
          const page = await pageFromPhoto(uri, sessionId, null, false)
          rememberQuad(page.sourceUri, null)
          pages.push(page)
        }
        const draft = useDraft.getState()
        success()
        if (retake) {
          draft.replacePage(retake, pages[0])
          router.back()
          return
        }
        draft.addPages(pages)
        if (append === '1') {
          useDraft.getState().select(pages[0].id)
          router.back()
          return
        }
        router.replace('/edit')
      } catch (e) {
        warn()
        Alert.alert('Could not add pages', userMessage(e, 'Please try again.'))
        router.back()
      }
    }

    void run()
  }, [append, retake, idCard])

  // ID cards are cropped to a card-shaped guide, which only the in-app camera has.
  if (idCard || fallback) return <InAppCamera />

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <ActivityIndicator color="#FFFFFF" size="large" />
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000000' },
})
