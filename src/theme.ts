import { useMemo } from 'react'
import { StyleSheet, useColorScheme } from 'react-native'
import { darkPalette, lightPalette, type Palette } from '@/palette'
import { useSettings } from '@/store/settings'

export type { Palette } from '@/palette'

export const fonts = {
  sans: 'SourceSans3_400Regular',
  sansMedium: 'SourceSans3_500Medium',
  sansSemi: 'SourceSans3_600SemiBold',
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 }

export const hit = 44

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 }

function makeType(colors: Palette) {
  return StyleSheet.create({
    display: { fontFamily: fonts.sansSemi, fontSize: 26, lineHeight: 32, letterSpacing: -0.3, color: colors.ink },
    title: { fontFamily: fonts.sansSemi, fontSize: 24, lineHeight: 30, letterSpacing: -0.3, color: colors.ink },
    heading: { fontFamily: fonts.sansSemi, fontSize: 15, lineHeight: 20, color: colors.ink },
    body: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink },
    small: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.inkSoft },
    caption: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, color: colors.inkSoft },
    label: { fontFamily: fonts.sansMedium, fontSize: 13, lineHeight: 18, color: colors.inkSoft },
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
