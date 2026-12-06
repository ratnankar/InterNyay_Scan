import { Feather } from '@expo/vector-icons'
import { Pressable, StyleSheet, View } from 'react-native'
import { type Theme, useStyles, useTheme } from '@/theme'
import { tap } from '@/utils/haptics'

export function Seal({
  size = 64,
  onPress,
  label,
  tone = 'dark',
}: {
  size?: number
  onPress?: () => void
  label: string
  tone?: 'dark' | 'light'
}) {
  const { colors } = useTheme()
  const styles = useStyles(makeStyles)
  const light = tone === 'light'
  const mark = (
    <View style={[styles.outer, light ? styles.outerLight : styles.outerDark, { width: size, height: size, borderRadius: size / 2 }]}>
      <Feather name="camera" size={size * 0.42} color={light ? colors.white : colors.onPrimary} />
    </View>
  )
  if (!onPress) {
    return (
      <View accessibilityRole="image" accessibilityLabel={label}>
        {mark}
      </View>
    )
  }
  return (
    <Pressable
      onPress={() => {
        tap()
        onPress()
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => pressed && styles.pressed}
    >
      {mark}
    </Pressable>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  outer: { alignItems: 'center', justifyContent: 'center' },
  outerDark: { backgroundColor: colors.primary },
  outerLight: { backgroundColor: 'rgba(255,255,255,0.16)' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.97 }] },
})
