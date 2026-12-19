import { Feather } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { Alert, FlatList, StyleSheet, Text, TextInput, View } from 'react-native'
import { PressScale } from '@/components/PressScale'
import { Button, EmptyState, Header, Screen } from '@/components/ui'
import { useWorkspaces } from '@/store/workspace'
import { syncWorkspaces } from '@/workspace/sync'
import { type Theme, fonts, hit, radius, space, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'

// All workspaces of the signed-in account. A workspace is a canvas of excerpts, notes and links cut out of documents.
export default function Workspaces() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const all = useWorkspaces((s) => s.workspaces)
  const entries = useWorkspaces((s) => s.entries)
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)

  const rows = useMemo(
    () =>
      all
        .filter((w) => !w.deleted)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((w) => ({ w, count: entries.filter((e) => !e.deleted && e.workspaceId === w.id && e.kind !== 'link' && e.kind !== 'ink').length })),
    [all, entries],
  )

  const make = () => {
    const title = name.trim()
    if (!title) return
    tap()
    const w = useWorkspaces.getState().create(title.slice(0, 120))
    setName('')
    setAdding(false)
    router.push({ pathname: '/workspace', params: { id: w.id } })
  }

  const confirmDelete = (id: string, title: string) =>
    Alert.alert('Delete this workspace?', `"${title}" and everything on it will be deleted from InterNyay and your other devices. The documents are not changed.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => useWorkspaces.getState().remove(id) },
    ])

  return (
    <Screen>
      <Header
        title="Workspaces"
        leftTitle
        onBack={() => router.back()}
        right={
          <PressScale onPress={() => setAdding((v) => !v)} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="New workspace">
            <Feather name="plus" size={24} color={colors.ink} />
          </PressScale>
        }
      />
      {adding ? (
        <View style={styles.newRow}>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Workspace name"
            placeholderTextColor={colors.inkFaint}
            style={styles.input}
            autoFocus
            maxLength={120}
            returnKeyType="done"
            onSubmitEditing={make}
          />
          <Button label="Create" onPress={make} disabled={name.trim().length === 0} />
        </View>
      ) : null}
      <FlatList showsVerticalScrollIndicator={false}
        data={rows}
        keyExtractor={(r) => r.w.id}
        contentContainerStyle={rows.length === 0 ? styles.emptyWrap : styles.list}
        onRefresh={() => void syncWorkspaces()}
        refreshing={false}
        ListEmptyComponent={
          <EmptyState
            icon="layout"
            title="No workspaces yet"
            message="Open a document, turn on Select and drag over a paragraph or a picture. It is cut out and collected here, where you can arrange it, add notes and link ideas together."
            action="New workspace"
            onAction={() => setAdding(true)}
          />
        }
        renderItem={({ item }) => (
          <PressScale
            onPress={() => router.push({ pathname: '/workspace', params: { id: item.w.id } })}
            onLongPress={() => confirmDelete(item.w.id, item.w.name)}
            style={styles.row}
            accessibilityRole="button"
            accessibilityLabel={`${item.w.name}, ${item.count} items`}
            accessibilityHint="Long press to delete"
          >
            <Feather name="layout" size={22} color={colors.bar} />
            <View style={styles.rowText}>
              <Text style={type.heading} numberOfLines={1}>
                {item.w.name || 'Untitled'}
              </Text>
              <Text style={type.small} numberOfLines={1}>
                {`${item.count} item${item.count === 1 ? '' : 's'}${item.w.caseTitle ? `  ·  ${item.w.caseTitle}` : ''}`}
              </Text>
            </View>
            <Feather name="chevron-right" size={20} color={colors.inkFaint} />
          </PressScale>
        )}
      />
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    iconBtn: { width: hit, height: hit, alignItems: 'center', justifyContent: 'center' },
    list: { padding: space.lg, gap: space.sm },
    emptyWrap: { flexGrow: 1, justifyContent: 'center' },
    newRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm },
    input: {
      flex: 1,
      minHeight: hit,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.surface,
      paddingHorizontal: space.md,
      color: colors.ink,
      fontFamily: fonts.sans,
      fontSize: 16,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      minHeight: 64,
      padding: space.md,
      borderRadius: radius.md,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.line,
    },
    rowText: { flex: 1, gap: 2 },
  })
