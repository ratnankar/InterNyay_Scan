import { Feather } from '@expo/vector-icons'
import { StyleSheet, View } from 'react-native'
import { PressScale } from '@/components/PressScale'
import { type Theme, shadow, useStyles, useTheme } from '@/theme'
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
  const inner = size - 14
  const light = tone === 'light'
  const mark = (
    <View
      style={[
        styles.outer,
        light ? styles.outerLight : styles.outerDark,
        { width: size, height: size, borderRadius: size / 2 },
        !light && onPress ? shadow.card : null,
      ]}
    >
      <View
        style={[
          styles.ring,
          light ? styles.ringLight : styles.ringDark,
          { width: inner, height: inner, borderRadius: inner / 2 },
        ]}
      >
        <Feather name="camera" size={size * 0.38} color={colors.onGold} />
      </View>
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
    <PressScale
      onPress={() => {
        tap()
        onPress()
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {mark}
    </PressScale>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  outer: { alignItems: 'center', justifyContent: 'center' },
  outerDark: { backgroundColor: colors.navy },
  outerLight: { backgroundColor: 'rgba(255,255,255,0.22)' },
  ring: { borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  ringDark: { borderColor: 'rgba(255,255,255,0.35)', backgroundColor: colors.goldBtn },
  ringLight: { borderColor: colors.white, backgroundColor: colors.goldBtn },
})
