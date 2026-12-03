import { create } from 'zustand'
import { kvGet, kvSet } from '@/db'
import type { OcrLanguage } from '@/ocr/types'
import type { QualityId } from '@/constants'
import type { ThemeMode } from '@/theme'

type SettingsState = {
  loaded: boolean
  language: OcrLanguage
  quality: QualityId
  theme: ThemeMode
  load: () => Promise<void>
  setLanguage: (value: OcrLanguage) => void
  setQuality: (value: QualityId) => void
  setTheme: (value: ThemeMode) => void
}

const LANGUAGES: OcrLanguage[] = ['auto', 'en', 'hi']
const QUALITIES: QualityId[] = ['high', 'balanced', 'small']
const THEMES: ThemeMode[] = ['system', 'light', 'dark']

export const useSettings = create<SettingsState>((set) => ({
  loaded: false,
  language: 'auto',
  quality: 'balanced',
  theme: 'system',
  load: async () => {
    try {
      const language = await kvGet('ocrLanguage')
      const quality = await kvGet('quality')
      const theme = await kvGet('theme')
      set({
        loaded: true,
        language: LANGUAGES.includes(language as OcrLanguage) ? (language as OcrLanguage) : 'auto',
        quality: QUALITIES.includes(quality as QualityId) ? (quality as QualityId) : 'balanced',
        theme: THEMES.includes(theme as ThemeMode) ? (theme as ThemeMode) : 'system',
      })
    } catch {
      set({ loaded: true })
    }
  },
  setLanguage: (value) => {
    set({ language: value })
    void kvSet('ocrLanguage', value)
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
