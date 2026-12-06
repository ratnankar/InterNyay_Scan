import { Feather } from '@expo/vector-icons'
import { useQueryClient } from '@tanstack/react-query'
import { Tabs } from 'expo-router'
import { useEffect } from 'react'
import { documentsApi } from '@/api/endpoints'
import type { ComponentProps } from 'react'
import { Platform, StyleSheet, View, type ColorValue } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Seal } from '@/components/Seal'
import { startScan } from '@/pipeline/useScanFlow'
import { fonts, useStyles, useTheme } from '@/theme'
import { usePendingRows } from '@/upload/usePending'

type IconName = ComponentProps<typeof Feather>['name']

const icon =
  (name: IconName) =>
  ({ color, size }: { color: ColorValue; size: number }) => <Feather name={name} size={size} color={color as string} />

export default function TabsLayout() {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  const insets = useSafeAreaInsets()
  const { waiting } = usePendingRows()
  const queryClient = useQueryClient()
  // Start fetching the document list while the person is still on Home, so the Documents tab opens filled.
  useEffect(() => {
    void queryClient.prefetchQuery({ queryKey: ['documents', 'all'], queryFn: documentsApi.all, staleTime: 2 * 60_000 })
  }, [queryClient])
  const bottom = Math.max(insets.bottom, Platform.OS === 'android' ? 8 : 0)

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.inkFaint,
        tabBarShowLabel: false,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.line,
          height: 52 + bottom,
          paddingBottom: bottom,
          paddingTop: 6,
          borderTopWidth: StyleSheet.hairlineWidth,
          elevation: 0,
        },
        tabBarBadgeStyle: { backgroundColor: colors.ochre, color: colors.onOchre, fontFamily: fonts.sansSemi, fontSize: 11 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home') }} />
      <Tabs.Screen
        name="scans"
        options={{
          title: 'My Scans',
          tabBarIcon: icon('layers'),
          tabBarBadge: waiting.length > 0 ? waiting.length : undefined,
          tabBarAccessibilityLabel: waiting.length > 0 ? `My Scans, ${waiting.length} waiting to upload` : 'My Scans',
        }}
      />
      <Tabs.Screen
        name="scan"
        options={{
          title: 'Scan',
          tabBarButton: () => (
            <View style={styles.slot}>
              <Seal size={48} label="Scan document" onPress={() => void startScan()} />
            </View>
          ),
        }}
      />
      <Tabs.Screen name="documents" options={{ title: 'Documents', tabBarIcon: icon('folder') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon('user') }} />
    </Tabs>
  )
}

const makeStyles = () => StyleSheet.create({
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
})
