import { Feather } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useRecentScans } from '@/api/queries'
import { useNameLookups } from '@/api/lookups'
import type { Doc } from '@/api/types'
import { DocActions } from '@/components/DocActions'
import { DocRow } from '@/components/DocRow'
import { EmptyState, Screen, SectionTitle, SkeletonRows } from '@/components/ui'
import { startScan } from '@/pipeline/useScanFlow'
import { useSession } from '@/store/session'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { usePendingRows } from '@/upload/usePending'
import { firstName, greeting } from '@/utils/format'
import { tap } from '@/utils/haptics'

function today(): string {
  try {
    return new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
  } catch {
    return ''
  }
}

function QuickAction({ icon, label, onPress }: { icon: 'image' | 'file' | 'type'; label: string; onPress: () => void }) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  return (
    <Pressable
      onPress={() => {
        tap()
        onPress()
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.quick, pressed && styles.pressed]}
    >
      <Feather name={icon} size={18} color={colors.inkSoft} />
      <Text style={styles.quickLabel}>{label}</Text>
    </Pressable>
  )
}

export default function Home() {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const user = useSession((s) => s.user)
  const recent = useRecentScans()
  const { waiting } = usePendingRows()
  const { describe } = useNameLookups()
  const [selected, setSelected] = useState<Doc | null>(null)

  const scans = recent.data?.content ?? []
  const name = firstName(user?.name)

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={recent.isRefetching} onRefresh={() => void recent.refetch()} />}
      >
        <Text style={styles.greeting} accessibilityRole="header">
          {name ? `${greeting()}, ${name}` : greeting()}
        </Text>
        <Text style={[type.small, styles.sub]}>{user?.advocateName ? `Associate of ${user.advocateName}` : today()}</Text>

        {waiting.length > 0 ? (
          <Pressable
            onPress={() => router.navigate('/scans')}
            accessibilityRole="button"
            accessibilityLabel={`${waiting.length} scans waiting to upload. Open My Scans`}
            style={({ pressed }) => [styles.banner, pressed && styles.pressed]}
          >
            <Feather name="upload-cloud" size={18} color={colors.ochre} />
            <View style={styles.flex}>
              <Text style={type.heading}>{waiting.length === 1 ? '1 scan is waiting to upload' : `${waiting.length} scans are waiting to upload`}</Text>
                          </View>
            <Feather name="chevron-right" size={20} color={colors.ochre} />
          </Pressable>
        ) : null}

        <Pressable
          onPress={() => {
            tap()
            void startScan()
          }}
          accessibilityRole="button"
          accessibilityLabel="Scan with camera"
          style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
        >
          <Feather name="camera" size={18} color={colors.onPrimary} />
          <Text style={styles.ctaText}>Scan document</Text>
        </Pressable>
        <View style={styles.quickRow}>
          <QuickAction icon="image" label="Photos" onPress={() => void startScan('gallery')} />
          <QuickAction icon="file" label="PDF" onPress={() => void startScan('pdf')} />
          <QuickAction icon="type" label="Read text" onPress={() => router.push({ pathname: '/ocr', params: { pick: '1' } })} />
        </View>

        <SectionTitle title="Recent scans" action={scans.length > 0 ? 'See all' : undefined} onAction={() => router.navigate('/scans')} />
        {recent.isLoading ? (
          <SkeletonRows count={3} />
        ) : recent.isError ? (
          <EmptyState
            icon="wifi-off"
            title="Could not load recent scans"
            message="Check your connection, then try again."
            action="Try again"
            onAction={() => void recent.refetch()}
          />
        ) : scans.length === 0 ? (
          <Text style={[type.small, styles.emptyNote]}>Scan or import a document. It will show up here after upload.</Text>
        ) : (
          scans.map((d) => <DocRow key={d.id} doc={d} context={describe(d.clientId, d.caseId)} onPress={() => setSelected(d)} />)
        )}
      </ScrollView>
      <DocActions doc={selected} onClose={() => setSelected(null)} />
    </Screen>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xxl * 2 },
  greeting: { fontFamily: fonts.sansSemi, fontSize: 24, lineHeight: 30, letterSpacing: -0.3, color: colors.ink },
  sub: { marginTop: 2, marginBottom: space.xl },
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  cta: { minHeight: 50, borderRadius: radius.md, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  ctaText: { fontFamily: fonts.sansSemi, fontSize: 15, color: colors.onPrimary },
  quickRow: { flexDirection: 'row', marginTop: space.sm, gap: space.sm },
  quick: { flex: 1, height: 42, borderRadius: radius.md, backgroundColor: colors.barTint, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  quickLabel: { fontFamily: fonts.sansMedium, fontSize: 13, color: colors.ink },
  emptyNote: { paddingVertical: space.md },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    marginBottom: space.lg,
    backgroundColor: colors.ochreTint,
    borderRadius: radius.md,
  },
})
