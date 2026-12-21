import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState } from 'react'
import { Alert, StyleSheet, View } from 'react-native'
import { downloadDocument } from '@/api/files'
import { useAllDocuments } from '@/api/queries'
import { EmptyState, Header, Screen } from '@/components/ui'
import { usePen } from '@/components/usePen'
import { WorkspaceDock } from '@/components/WorkspaceDock'
import { type BoardHandle, WorkspaceBoard } from '@/components/WorkspaceBoard'
import { useWorkspaces } from '@/store/workspace'
import { userMessage } from '@/utils/errors'
import { focusParam } from '@/workspace/logic'
import type { Entry } from '@/workspace/types'

export default function WorkspaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const workspace = useWorkspaces((s) => s.workspaces.find((w) => w.id === id))
  const docs = useAllDocuments()
  const board = useRef<BoardHandle>(null)
  const [opening, setOpening] = useState(false)
  const [pen, setPen] = useState<'pen' | 'highlight' | 'eraser' | null>(null)
  const [hist, setHist] = useState({ canUndo: false, canRedo: false })
  const [dockReserve, setDockReserve] = useState(0)
  const { tray } = usePen()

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
        params: {
          uri: file.uri,
          name: doc.name,
          edit: '1',
          docId: doc.id,
          caseId: doc.caseId != null ? String(doc.caseId) : '',
          clientId: doc.clientId != null ? String(doc.clientId) : '',
          docType: doc.type ?? '',
          focus: focusParam(entry),
          mark: entry.id,
        },
      })
    } catch (e) {
      Alert.alert('Could not open it', userMessage(e, 'Please try again.'))
    } finally {
      setOpening(false)
    }
  }

  const pickPen = (next: 'pen' | 'highlight' | 'eraser') => {
    if (pen === next) {
      setPen(null)
      return
    }
    tray.onTool(next)
    setPen(next)
  }

  if (!workspace || workspace.deleted) {
    return (
      <Screen>
        <Header title="Workspace" leftTitle onBack={() => router.back()} />
        <EmptyState icon="layout" title="This workspace is gone" message="It may have been deleted on another device." />
      </Screen>
    )
  }

  const boardWidth = tray.tool === 'highlight' ? tray.width * 400 : tray.width * 750

  return (
    <Screen>
      <Header title={workspace.name || 'Workspace'} leftTitle onBack={() => router.back()} />
      <View style={styles.flex}>
        <WorkspaceBoard ref={board} workspaceId={workspace.id} inkTool={pen} inkColor={tray.color} inkWidth={boardWidth} bottomInset={dockReserve} onSource={(e) => void openSource(e)} onHistory={setHist} />
      </View>
      <WorkspaceDock
        onReserve={setDockReserve}
        pen={pen}
        onPen={pickPen}
        color={tray.color}
        onColor={tray.onColor}
        size={tray.width}
        sizeRange={tray.widthRange}
        onSize={tray.onWidth}
        onNote={() => board.current?.addNote()}
        canUndo={hist.canUndo}
        canRedo={hist.canRedo}
        onUndo={() => board.current?.undo()}
        onRedo={() => board.current?.redo()}
        onFit={() => board.current?.fit()}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
})
