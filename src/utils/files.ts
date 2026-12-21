import { File } from 'expo-file-system'

// Deletes a temporary file if it is still there; a file that is already gone is not an error.
export function dropTemp(uri: string) {
  try {
    const f = new File(uri)
    if (f.exists) f.delete()
  } catch {
    // Already gone.
  }
}
