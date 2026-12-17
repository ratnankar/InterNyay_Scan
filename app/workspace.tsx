import { Feather } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { Alert, StyleSheet, Text, View } from 'react-native'
import { downloadDocument } from '@/api/files'
import { useAllDocuments } from '@/api/queries'
import { PressScale } from '@/components/PressScale'
import { EmptyState, Header, Screen } from '@/components/ui'
import { type BoardHandle, WorkspaceBoard } from '@/components/WorkspaceBoard'
import { useWorkspaces } from '@/store/workspace'
import { type Theme, fonts, hit, radius, useStyles } from '@/theme'
import { userMessage } from '@/utils/errors'
import type { Entry } from '@/workspace/types'

// A workspace on its own, full screen. The same canvas is also shown next to the PDF when a document's
// Workspace is opened (see app/pdf.tsx).
export default function WorkspaceScreen() {
  const styles = useStyles(makeStyles)
  const { id } = useLocalSearchParams<{ id: string }>()
  const workspace = useWorkspaces((s) => s.workspaces.find((w) => w.id === id))
  const docs = useAllDocuments()
  const board = useRef<BoardHandle>(null)
  const [opening, setOpening] = useState(false)

  // Opens the document an excerpt came from, in its own Workspace, on the page it was taken from
  const openSource = async (entry: Entry) => {
    if (!entry.docId || opening) return
    const doc = (docs.data ?? []).find((d) => d.id === entry.docId)
    if (!doc) {
      Alert.alert('Document not found', 'The document this was taken from is no longer in InterNyay.')
      return
    }
    setOpening(true)
    try {
      const file = await downloadDocument(doc)
      router.push({
        pathname: '/pdf',
        params: { uri: file.uri, name: doc.name, edit: '1', docId: doc.id, caseId: doc.caseId != null ? String(doc.caseId) : '', clientId: doc.clientId != null ? String(doc.clientId) : '', docType: doc.type ?? '', page: String(Math.max(0, (entry.page ?? 1) - 1)) },
      })
    } catch (e) {
      Alert.alert('Could not open it', userMessage(e, 'Please try again.'))
    } finally {
      setOpening(false)
    }
  }

  if (!workspace || workspace.deleted) {
    return (
      <Screen>
        <Header title="Workspace" leftTitle onBack={() => router.back()} />
        <EmptyState icon="layout" title="This workspace is gone" message="It may have been deleted on another device." />
      </Screen>
    )
  }

  return (
    <Screen>
      <Header title={workspace.name || 'Workspace'} leftTitle onBack={() => router.back()} />
      <View style={styles.flex}>
        <WorkspaceBoard ref={board} workspaceId={workspace.id} onSource={(e) => void openSource(e)} />
      </View>
      <View style={styles.bar}>
        <PressScale onPress={() => board.current?.addNote()} style={styles.tool} accessibilityRole="button" accessibilityLabel="New InkBox">
          <Feather name="file-text" size={22} color="#FFFFFF" />
          <Text style={styles.toolText}>New InkBox</Text>
        </PressScale>
        <PressScale onPress={() => board.current?.addHeading()} style={styles.tool} accessibilityRole="button" accessibilityLabel="Add a heading">
          <Feather name="type" size={22} color="#FFFFFF" />
          <Text style={styles.toolText}>Heading</Text>
        </PressScale>
        <PressScale onPress={() => board.current?.zoom(1 / 1.25)} style={styles.tool} accessibilityRole="button" accessibilityLabel="Zoom out">
          <Feather name="zoom-out" size={22} color="#FFFFFF" />
        </PressScale>
        <PressScale onPress={() => board.current?.zoom(1.25)} style={styles.tool} accessibilityRole="button" accessibilityLabel="Zoom in">
          <Feather name="zoom-in" size={22} color="#FFFFFF" />
        </PressScale>
      </View>
    </Screen>
  )
}

const makeStyles = (_t: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', margin: 8, paddingVertical: 6, borderRadius: radius.md, backgroundColor: '#3A3F47' },
    tool: { minWidth: hit, minHeight: hit, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
    toolText: { fontFamily: fonts.sansMedium, fontSize: 11, color: '#FFFFFF' },
  })
