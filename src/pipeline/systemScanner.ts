// Opens the phone's document scanner and returns the scanned page images; an empty list means the user
// closed it. Throws when the scanner cannot start (no Google Play services, an unsupported device, or an
// app build made before the scanner was added).
export async function scanWithSystemScanner(max: number): Promise<string[]> {
  // Loaded here, not at the top: loading it throws when the native module is missing from the build.
  const { default: scanner } = require('react-native-document-scanner-plugin') as typeof import('react-native-document-scanner-plugin')
  const result = await scanner.scanDocument({ maxNumDocuments: max, croppedImageQuality: 95 })
  if (result.status === 'cancel') return []
  // The page limit is only applied by the scanner on Android.
  return (result.scannedImages ?? []).slice(0, max)
}
