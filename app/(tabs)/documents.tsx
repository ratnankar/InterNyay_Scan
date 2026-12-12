import { userMessage } from '@/utils/errors'
import { Feather } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useAllDocuments } from '@/api/queries'
import { useNameLookups } from '@/api/lookups'
import type { Doc } from '@/api/types'
import { DocActions } from '@/components/DocActions'
import { DocRow } from '@/components/DocRow'
import { Chip, EmptyState, ListLabel, Screen, SearchBar, SkeletonRows } from '@/components/ui'
import { byNewest, matchesDoc, searchPlaceholder, type SearchIn } from '@/utils/docSearch'
import { PAGE_SIZE, usePaged } from '@/utils/usePaged'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'

export default function Documents() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const documents = useAllDocuments()
  const { describe, clientNames, caseTitles } = useNameLookups()
  const [mode, setMode] = useState<SearchIn>({ client: false, case: false })
  const [search, setSearch] = useState('')
  const [scansOnly, setScansOnly] = useState(false)
  const [selected, setSelected] = useState<Doc | null>(null)

  const items = useMemo(
    () =>
      (documents.data ?? []).filter((d) => {
        if (scansOnly && d.source !== 'MOBILE_SCAN') return false
        return matchesDoc(d, search, mode, { clientNames, caseTitles })
      })
        .sort(byNewest),
    [documents.data, search, scansOnly, mode, clientNames, caseTitles],
  )
  const paged = usePaged(items, `${search}|${mode.client}|${mode.case}|${scansOnly}`)

  const filtering = search.trim().length > 0 || mode.client || mode.case || scansOnly
  const clearFilters = () => {
    setSearch('')
    setMode({ client: false, case: false })
    setScansOnly(false)
  }

  return (
    <Screen>
      <FlatList
        data={paged.visible}
        keyExtractor={(d) => d.id}
        contentContainerStyle={styles.content}
        onEndReached={() => {
          if (paged.hasMore) paged.loadMore()
        }}
        onEndReachedThreshold={0.6}
        initialNumToRender={PAGE_SIZE}
        maxToRenderPerBatch={PAGE_SIZE}
        windowSize={11}
        ListFooterComponent={paged.hasMore ? <ActivityIndicator color={colors.bar} style={styles.more} /> : undefined}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <Text style={[type.title, styles.titleText]} accessibilityRole="header">
                Documents
              </Text>
              <Pressable
                onPress={() => router.push({ pathname: '/markup', params: { pick: '1' } })}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Markup a PDF or photo from this phone"
                style={({ pressed }) => [styles.markupBtn, pressed && styles.pressed]}
              >
                <Feather name="edit-3" size={16} color={colors.ink} />
                <Text style={styles.markupText}>Markup a file</Text>
              </Pressable>
            </View>
            <SearchBar value={search} onChangeText={setSearch} placeholder={searchPlaceholder(mode)} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              <Chip icon="user" label="Client" active={mode.client} onPress={() => setMode((m) => ({ client: !m.client, case: false }))} />
              <Chip icon="briefcase" label="Case" active={mode.case} onPress={() => setMode((m) => ({ client: false, case: !m.case }))} />
              <Chip label="Scanned with this app" icon="camera" active={scansOnly} onPress={() => setScansOnly((v) => !v)} />
            </ScrollView>
            {items.length > 0 ? (
              <ListLabel title={filtering ? (items.length === 1 ? 'Result' : 'Results') : 'Recently uploaded'} shown={paged.visible.length} total={items.length} />
            ) : null}
          </View>
        }
        renderItem={({ item }) => <DocRow doc={item} context={describe(item.clientId, item.caseId)} onMore={() => setSelected(item)} />}
        ListEmptyComponent={
          documents.isLoading ? (
            <SkeletonRows count={5} />
          ) : documents.isError ? (
            <EmptyState
              icon="wifi-off"
              title="Could not load documents"
              message={userMessage(documents.error, 'Check your connection, then try again.')}
              action="Try again"
              onAction={() => void documents.refetch()}
            />
          ) : filtering ? (
            <EmptyState icon="search" title="No documents match" message="Try a different word or remove a filter." action="Clear filters" onAction={clearFilters} />
          ) : (
            <EmptyState icon="folder" title="No documents yet" message="Documents in your cases and client folders will appear here." />
          )
        }
        refreshControl={<RefreshControl refreshing={documents.isRefetching} onRefresh={() => void documents.refetch()} />}
        keyboardShouldPersistTaps="handled"
      />
      <DocActions doc={selected} onClose={() => setSelected(null)} />
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  titleText: { flex: 1 },
  markupBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: 7, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  markupText: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.ink },
  pressed: { opacity: 0.7 },
  content: { padding: space.lg, paddingBottom: space.xxl * 2 },
  header: { gap: space.md, marginBottom: space.md },
  chips: { flexDirection: 'row', gap: space.sm },
  more: { paddingVertical: space.lg },
})
