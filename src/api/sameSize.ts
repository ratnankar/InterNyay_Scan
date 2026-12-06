// Whether a file already on the phone is the finished download. Unknown expected size accepts any non-empty file.
export function sameSize(actual: number | null | undefined, expected: number | null | undefined): boolean {
  if (actual == null || actual <= 0) return false
  if (expected == null || expected <= 0) return true
  return actual === expected
}
