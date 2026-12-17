import { PlayfairDisplay_600SemiBold } from '@expo-google-fonts/playfair-display'
import { SourceSans3_400Regular, SourceSans3_500Medium, SourceSans3_600SemiBold } from '@expo-google-fonts/source-sans-3'
import { QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect } from 'react'
import { StyleSheet } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useReducedMotion } from 'react-native-reanimated'
import { queryClient } from '@/api/queryClient'
import { clearPreviewMemo } from '@/imaging/usePreview'
import { useDraft } from '@/store/draft'
import { useMarkup } from '@/store/markup'
import { useSession } from '@/store/session'
import { useWorkspaces } from '@/store/workspace'
import { startWorkspaceSync } from '@/workspace/sync'
import { useSettings } from '@/store/settings'
import { useTheme } from '@/theme'
import { startupCleanup } from '@/upload/pending'

void SplashScreen.preventAutoHideAsync()

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    PlayfairDisplay_600SemiBold,
    SourceSans3_400Regular,
    SourceSans3_500Medium,
    SourceSans3_600SemiBold,
  })
  const status = useSession((s) => s.status)
  const settingsLoaded = useSettings((s) => s.loaded)
  const { colors, dark } = useTheme()
  const reduced = useReducedMotion()

  useEffect(() => {
    void (async () => {
      try {
        await startupCleanup()
      } catch {
        return
      }
    })()
    void useSettings.getState().load()
    void useSession.getState().restore()
  }, [])

  useEffect(() => {
    if (status === 'signedOut') {
      queryClient.clear()
      useDraft.getState().reset()
      useMarkup.getState().reset()
      useWorkspaces.setState({ loaded: false, workspaces: [], entries: [] })
      clearPreviewMemo()
    }
  }, [status])

  // Workspaces are saved on the phone and synced to InterNyay while signed in.
  useEffect(() => (status === 'signedIn' ? startWorkspaceSync() : undefined), [status])

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.paper).catch(() => undefined)
  }, [colors.paper])

  useEffect(() => {
    if (fontsLoaded && settingsLoaded && status !== 'loading') void SplashScreen.hideAsync()
  }, [fontsLoaded, settingsLoaded, status])

  if (!fontsLoaded || !settingsLoaded || status === 'loading') return null

  return (
    <GestureHandlerRootView style={styles.root}>
      <QueryClientProvider client={queryClient}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.paper }, animation: reduced ? 'fade' : 'default' }}>
          <Stack.Protected guard={status === 'signedIn'}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="edit" options={{ gestureEnabled: false }} />
            <Stack.Screen name="camera" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
            <Stack.Screen name="crop" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
            <Stack.Screen name="annotate" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
            <Stack.Screen name="resize" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
            <Stack.Screen name="review" options={{ gestureEnabled: false }} />
            <Stack.Screen name="ocr" />
            <Stack.Screen name="markup" />
            <Stack.Screen name="pdf" />
            <Stack.Screen name="workspaces" />
            <Stack.Screen name="workspace" />
            <Stack.Screen name="folder" />
          </Stack.Protected>
          <Stack.Protected guard={status === 'signedOut'}>
            <Stack.Screen name="(auth)/login" />
          </Stack.Protected>
        </Stack>
      </QueryClientProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
})
