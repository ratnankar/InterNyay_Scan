import { router, useLocalSearchParams } from 'expo-router'
import { createElement, useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import { saveBlobUrl } from '@/api/webDownload'
import { Button, EmptyState, Header, Screen } from '@/components/ui'
import { space } from '@/theme'

// Web viewer: the browser's own PDF viewer in a frame, with Download and Open in new tab.
export default function PdfViewerWeb() {
  const { uri, name } = useLocalSearchParams<{ uri?: string; name?: string }>()
  const title = name ?? 'Document'

  useEffect(() => {
    return () => {
      if (uri) URL.revokeObjectURL(uri)
    }
  }, [uri])

  return (
    <Screen edges={['top', 'bottom']}>
      <Header title={title} onBack={() => router.back()} />
      {uri ? (
        <>
          <View style={styles.actions}>
            <Button label="Download" icon="download" variant="secondary" onPress={() => saveBlobUrl(uri, title)} style={styles.flex} />
            <Button label="Open in new tab" icon="external-link" variant="secondary" onPress={() => window.open(uri, '_blank')} style={styles.flex} />
          </View>
          <View style={styles.frame}>{createElement('iframe', { src: uri, title, style: { border: 'none', width: '100%', height: '100%' } })}</View>
        </>
      ) : (
        <EmptyState icon="file-text" title="This preview has expired" message="Go back and open the document again." />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  actions: { flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm },
  frame: { flex: 1 },
})
