import * as ImagePicker from 'expo-image-picker'
import { Platform } from 'react-native'

// The phone's own document scanner: Google's ML Kit Document Scanner on Android and Apple's VisionKit on iOS.
// It finds the page edges live, captures by itself when the page holds still and returns pages that are already
// cropped and straightened, which is more accurate than anything the app can do on its own.
// It needs a development build that includes `react-native-document-scanner-plugin`; an older build, a phone without
// Google Play services or a refused camera permission all end in `unavailable`, and the caller then opens the app's
// own camera instead.

export type SystemScan =
  | { status: 'pages'; uris: string[] }
  | { status: 'cancel' }
  | { status: 'unavailable'; reason: string }

type ScannerModule = {
  default: { scanDocument: (options?: Record<string, unknown>) => Promise<{ scannedImages?: string[]; status?: string }> }
}

function load(): ScannerModule | null {
  if (Platform.OS === 'web') return null
  try {
    // Loaded on demand so a build without the native module does not fail when the app starts.
    return require('react-native-document-scanner-plugin') as ScannerModule
  } catch {
    return null
  }
}

export async function scanWithSystemScanner(max: number): Promise<SystemScan> {
  const scanner = load()
  if (!scanner) return { status: 'unavailable', reason: 'The phone scanner is not part of this build.' }
  const permission = await ImagePicker.requestCameraPermissionsAsync().catch(() => null)
  if (!permission?.granted) return { status: 'unavailable', reason: 'Camera access is off.' }
  try {
    const result = await scanner.default.scanDocument({ maxNumDocuments: Math.max(1, max), croppedImageQuality: 100 })
    const uris = (result.scannedImages ?? []).filter((u) => typeof u === 'string' && u.length > 0).slice(0, Math.max(1, max))
    if (result.status === 'success' && uris.length > 0) return { status: 'pages', uris }
    return { status: 'cancel' }
  } catch (e) {
    return { status: 'unavailable', reason: e instanceof Error ? e.message : 'The phone scanner could not start.' }
  }
}
