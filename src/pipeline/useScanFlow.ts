import { userMessage } from '@/utils/errors'
import { router } from 'expo-router'
import { Alert } from 'react-native'
import { MAX_PAGES } from '@/constants'
import { useDraft, type Target } from '@/store/draft'
import { useSettings } from '@/store/settings'
import { importFromGallery, importFromPdf, importFromScanner } from './importPages'
import { scanWithSystemScanner } from './systemScanner'
import type { EditPage } from './types'

type Source = 'camera' | 'id' | 'gallery' | 'pdf'
type ImportSource = Exclude<Source, 'camera' | 'id'>

async function collectPages(source: ImportSource): Promise<EditPage[]> {
  const { sessionId, pages } = useDraft.getState()
  const room = MAX_PAGES - pages.length
  if (room <= 0) {
    Alert.alert('Page limit reached', `A scan can have up to ${MAX_PAGES} pages.`)
    return []
  }
  try {
    if (source === 'gallery') return await importFromGallery(sessionId, room)
    return await importFromPdf(sessionId, room)
  } catch (e) {
    Alert.alert('Could not add pages', userMessage(e))
    return []
  }
}

function openCamera(source: 'camera' | 'id') {
  router.push(source === 'id' ? { pathname: '/camera', params: { mode: 'id' } } : '/camera')
}

// Runs the phone's own scanner and returns its pages, or null when the app's own camera should be used instead
// (the person chose it in Profile, or the scanner is not available here). A cancelled scan returns an empty list.
async function scanWithPhone(max: number): Promise<EditPage[] | null> {
  if (useSettings.getState().scanner !== 'smart') return null
  const result = await scanWithSystemScanner(max)
  if (result.status === 'unavailable') return null
  if (result.status === 'cancel') return []
  try {
    return await importFromScanner(result.uris, useDraft.getState().sessionId)
  } catch (e) {
    Alert.alert('Could not add pages', userMessage(e))
    return []
  }
}

// Opens the scanner for a new scan and goes to the page editor with what was scanned.
async function beginScan(source: 'camera' | 'id') {
  if (source === 'camera') {
    const pages = await scanWithPhone(MAX_PAGES - useDraft.getState().pages.length)
    if (pages) {
      if (pages.length === 0) return
      useDraft.getState().addPages(pages)
      router.push('/edit')
      return
    }
  }
  openCamera(source)
}

// "Keep scanning" on the editor: more pages are added after the current ones.
export async function scanMorePages() {
  const room = MAX_PAGES - useDraft.getState().pages.length
  if (room <= 0) {
    Alert.alert('Page limit reached', `A scan can have up to ${MAX_PAGES} pages.`)
    return
  }
  const pages = await scanWithPhone(room)
  if (!pages) {
    router.push({ pathname: '/camera', params: { append: '1' } })
    return
  }
  if (pages.length === 0) return
  const draft = useDraft.getState()
  draft.addPages(pages)
  draft.select(pages[0].id)
}

// "Retake" on the editor: the page is scanned again and replaced.
export async function retakePage(id: string) {
  const pages = await scanWithPhone(1)
  if (!pages) {
    router.push({ pathname: '/camera', params: { retake: id } })
    return
  }
  if (pages[0]) useDraft.getState().replacePage(id, pages[0])
}

export async function startScan(source: Source = 'camera', target?: Partial<Target>) {
  const draft = useDraft.getState()
  if (source === 'camera' || source === 'id') {
    if (draft.pages.length > 0) {
      Alert.alert('Unfinished scan', 'You have pages from a previous scan that were not saved.', [
        { text: 'Resume editing', onPress: () => router.push('/edit') },
        {
          text: 'Start new',
          style: 'destructive',
          onPress: () => {
            useDraft.getState().reset()
            if (target) useDraft.getState().setTarget(target)
            void beginScan(source)
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ])
      return
    }
    if (target) draft.setTarget(target)
    await beginScan(source)
    return
  }
  if (draft.pages.length === 0 && target) draft.setTarget(target)
  const pages = await collectPages(source)
  if (pages.length === 0) return
  useDraft.getState().addPages(pages)
  router.push('/edit')
}
