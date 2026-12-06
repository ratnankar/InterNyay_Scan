const loading = new Map<string, Promise<void>>()

// Loads a script from a CDN once and resolves when it is ready. Used by the web build for the OCR
// engine and the PDF renderer, so neither has to be bundled with the app.
export function loadScript(url: string): Promise<void> {
  const known = loading.get(url)
  if (known) return known
  const promise = new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('Scripts can only be loaded in the browser.'))
      return
    }
    const tag = document.createElement('script')
    tag.src = url
    tag.async = true
    tag.onload = () => resolve()
    tag.onerror = () => {
      loading.delete(url)
      reject(new Error('Could not load the text reader. Check your internet connection.'))
    }
    document.head.appendChild(tag)
  })
  loading.set(url, promise)
  return promise
}
