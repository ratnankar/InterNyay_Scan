import { useMemo } from 'react'
import { StyleSheet, useColorScheme } from 'react-native'
import { darkPalette, lightPalette, type Palette } from '@/palette'
import { useSettings } from '@/store/settings'

export type { Palette } from '@/palette'

export const fonts = {
  serif: 'PlayfairDisplay_600SemiBold',
  serifBold: 'PlayfairDisplay_600SemiBold',
  sans: 'SourceSans3_400Regular',
  sansMedium: 'SourceSans3_500Medium',
  sansSemi: 'SourceSans3_600SemiBold',
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 }

export const hit = 44

export const shadow = {
  card: { shadowColor: '#0A1628', shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
  lift: { shadowColor: '#0A1628', shadowOpacity: 0.16, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 3 },
  gold: { shadowColor: '#B08A2E', shadowOpacity: 0.18, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
}

export const radius = { sm: 10, md: 14, lg: 20, pill: 999 }

function makeType(colors: Palette) {
  return StyleSheet.create({
    display: { fontFamily: fonts.serifBold, fontSize: 28, lineHeight: 34, letterSpacing: -0.4, color: colors.ink },
    title: { fontFamily: fonts.serif, fontSize: 22, lineHeight: 28, letterSpacing: -0.2, color: colors.ink },
    heading: { fontFamily: fonts.sansSemi, fontSize: 16, lineHeight: 22, color: colors.ink },
    body: { fontFamily: fonts.sans, fontSize: 16, lineHeight: 23, color: colors.ink },
    small: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 19, color: colors.inkSoft },
    caption: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 17, color: colors.inkSoft },
    label: { fontFamily: fonts.sansSemi, fontSize: 14, lineHeight: 18, color: colors.inkSoft },
  })
}

export type Theme = { dark: boolean; colors: Palette; type: ReturnType<typeof makeType> }

export type ThemeMode = 'system' | 'light' | 'dark'

const themes: { light: Theme; dark: Theme } = {
  light: { dark: false, colors: lightPalette, type: makeType(lightPalette) },
  dark: { dark: true, colors: darkPalette, type: makeType(darkPalette) },
}

export function useTheme(): Theme {
  const mode = useSettings((s) => s.theme)
  const system = useColorScheme()
  const scheme = mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode
  return themes[scheme]
}

export function useStyles<T>(factory: (theme: Theme) => T): T {
  const theme = useTheme()
  return useMemo(() => factory(theme), [factory, theme])
}
