import { Feather } from '@expo/vector-icons'
import { File } from 'expo-file-system'
import { memo, useEffect, useState } from 'react'
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native'
import PdfThumbnail from 'react-native-pdf-thumbnail'
import { downloadDocument } from '@/api/files'
import type { Doc } from '@/api/types'
import { PressScale } from '@/components/PressScale'
import { fonts } from '@/theme'
import { toFileUri } from '@/utils/format'

export const STRIP_WIDTH = 76

const SKY = '#2E9BD6'
const SLATE = '#5A7190'
const SLATE_DEEP = '#2F4A6B'

const cache = new Map<string, string | null>()
let queue: Promise<unknown> = Promise.resolve()

function isPdf(doc: Doc): boolean {
  return (doc.mimeType ?? doc.fileName ?? doc.name).toLowerCase().includes('pdf')
}

function lineUp<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job)
  queue = next.catch(() => undefined)
  return next
}

async function makeThumb(doc: Doc): Promise<string | null> {
  const file: File = await downloadDocument(doc)
  const page = await PdfThumbnail.generate(toFileUri(file.uri), 0, { quality: 70, maxWidth: 240, maxHeight: 340 })
  return page.uri
}

function useThumb(doc: Doc, current: boolean, currentUri?: string): string | null {
  const [uri, setUri] = useState<string | null>(cache.get(doc.id) ?? null)
  useEffect(() => {
    if (current && currentUri) {
      cache.set(doc.id, currentUri)
      setUri(currentUri)
      return
    }
    const known = cache.get(doc.id)
    if (known !== undefined) {
      setUri(known)
      return
    }
    if (!isPdf(doc)) return
    let alive = true
    void lineUp(() => makeThumb(doc))
      .catch(() => null)
      .then((made) => {
        cache.set(doc.id, made)
        if (alive) setUri(made)
      })
    return () => {
      alive = false
    }
  }, [doc, current, currentUri])
  return uri
}

type ItemProps = { doc: Doc; current: boolean; currentUri?: string; onOpen: (doc: Doc) => void }

const Item = memo(function Item({ doc, current, currentUri, onOpen }: ItemProps) {
  const uri = useThumb(doc, current, currentUri)
  return (
    <PressScale onPress={() => onOpen(doc)} style={[styles.item, current && styles.itemOn]} accessibilityRole="button" accessibilityLabel={`Open ${doc.name}`} accessibilityState={{ selected: current }}>
      <View style={styles.page}>
        {uri ? <Image source={{ uri }} style={styles.pageImage} resizeMode="cover" /> : <Feather name="file-text" size={22} color="#9FB0C6" />}
      </View>
      <Text style={[styles.name, current && styles.nameOn]} numberOfLines={3}>
        {doc.name}
      </Text>
    </PressScale>
  )
})

type Props = { docs: Doc[]; currentId?: string; currentUri?: string; adding: boolean; onAdd: () => void; onOpen: (doc: Doc) => void }

export function DocStrip({ docs, currentId, currentUri, adding, onAdd, onOpen }: Props) {
  return (
    <View style={styles.strip}>
      <PressScale onPress={onAdd} style={styles.add} accessibilityRole="button" accessibilityLabel="Add a document to the workspace">
        {adding ? <ActivityIndicator color={SKY} /> : <Feather name="plus" size={34} color={SKY} />}
      </PressScale>
      <Text style={styles.addText}>Add Document</Text>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.list}>
        {docs.map((d) => (
          <Item key={d.id} doc={d} current={d.id === currentId} currentUri={currentUri} onOpen={onOpen} />
        ))}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  strip: { width: STRIP_WIDTH, alignItems: 'center', paddingTop: 8, backgroundColor: '#F6F8FB' },
  add: { width: 52, height: 52, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EEF1F5', borderWidth: StyleSheet.hairlineWidth, borderColor: '#D5DCE6' },
  addText: { fontFamily: fonts.sansMedium, fontSize: 10, color: SLATE, marginTop: 4, marginBottom: 10 },
  list: { paddingBottom: 12, gap: 6, alignItems: 'center' },
  item: { width: 68, alignItems: 'center', paddingVertical: 5, paddingHorizontal: 3, gap: 4, borderRadius: 8, borderWidth: 1.5, borderColor: 'transparent' },
  itemOn: { borderColor: '#69BDE8', backgroundColor: '#E9EEF4' },
  page: { width: 46, height: 62, borderRadius: 2, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: '#CBD5E2', elevation: 2, shadowColor: '#1B2740', shadowOpacity: 0.22, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  pageImage: { width: '100%', height: '100%' },
  name: { fontFamily: fonts.sans, fontSize: 10, lineHeight: 12, textAlign: 'center', color: SLATE },
  nameOn: { fontFamily: fonts.sansMedium, color: SLATE_DEEP },
})
