import { create } from 'zustand'
import { kvGet, kvSet } from '@/db'
import type { QualityId } from '@/constants'
import type { ThemeMode } from '@/theme'

type SettingsState = {
  loaded: boolean
  quality: QualityId
  theme: ThemeMode
  load: () => Promise<void>
  setQuality: (value: QualityId) => void
  setTheme: (value: ThemeMode) => void
}

const QUALITIES: QualityId[] = ['high', 'balanced', 'small']
const THEMES: ThemeMode[] = ['system', 'light', 'dark']

export const useSettings = create<SettingsState>((set) => ({
  loaded: false,
  quality: 'balanced',
  theme: 'system',
  load: async () => {
    try {
      const quality = await kvGet('quality')
      const theme = await kvGet('theme')
      set({
        loaded: true,
        quality: QUALITIES.includes(quality as QualityId) ? (quality as QualityId) : 'balanced',
        theme: THEMES.includes(theme as ThemeMode) ? (theme as ThemeMode) : 'system',
      })
    } catch {
      set({ loaded: true })
    }
  },
  setQuality: (value) => {
    set({ quality: value })
    void kvSet('quality', value)
  },
  setTheme: (value) => {
    set({ theme: value })
    void kvSet('theme', value)
  },
}))
