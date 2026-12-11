// Text for the person using the app. Native and programming errors are logged, never shown.
const TECHNICAL = /exception|java\.|kotlin|hostfunction|null object|undefined|typeerror|referenceerror|cannot read|invoke|native|rejected|file:\/\/|\/data\/|status code|json|sql|\bE[A-Z]*_[A-Z_]+\b/i

export function userMessage(e: unknown, fallback = 'Please try again.'): string {
  const message = e instanceof Error ? e.message.trim() : ''
  if (message.length > 0 && message.length <= 160 && !TECHNICAL.test(message)) return message
  if (e) console.warn(e)
  return fallback
}
