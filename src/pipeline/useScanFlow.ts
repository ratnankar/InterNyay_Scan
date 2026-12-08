import { router } from 'expo-router'
import { Alert } from 'react-native'
import { MAX_PAGES } from '@/constants'
import { useDraft, type Target } from '@/store/draft'
import { importFromGallery, importFromPdf } from './importPages'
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
    const message = e instanceof Error ? e.message : ''
    Alert.alert('Could not add pages', message.length > 0 ? message : 'Please try again.')
    return []
  }
}

function openCamera(source: 'camera' | 'id') {
  router.push(source === 'id' ? { pathname: '/camera', params: { mode: 'id' } } : '/camera')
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
            openCamera(source)
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ])
      return
    }
    if (target) draft.setTarget(target)
    openCamera(source)
    return
  }
  if (draft.pages.length === 0 && target) draft.setTarget(target)
  const pages = await collectPages(source)
  if (pages.length === 0) return
  useDraft.getState().addPages(pages)
  router.push('/edit')
}
