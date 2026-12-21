import type { SystemScan } from './systemScanner'

export type { SystemScan }

export async function scanWithSystemScanner(_max: number): Promise<SystemScan> {
  return { status: 'unavailable', reason: 'The phone scanner is not available in the web build.' }
}
