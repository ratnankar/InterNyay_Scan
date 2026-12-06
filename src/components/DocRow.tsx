import { Feather } from '@expo/vector-icons'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { Doc } from '@/api/types'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { formatDate } from '@/utils/format'

export function DocRow({ doc, onPress, context }: { doc: Doc; onPress: () => void; context?: string }) {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const scan = doc.source === 'MOBILE_SCAN'
  const parts = [doc.type, formatDate(doc.uploadedAt ?? doc.date), doc.pageCount ? `${doc.pageCount} pg` : null].filter(Boolean)
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${doc.name}. ${parts.join(', ')}. Open actions`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.icon, scan && styles.iconScan]}>
        <Feather name={scan ? 'camera' : 'file-text'} size={17} color={colors.inkSoft} />
      </View>
      <View style={styles.body}>
        <Text style={styles.name} numberOfLines={1}>
          {doc.name}
        </Text>
        <Text style={type.small} numberOfLines={1}>
          {[context, ...parts].filter(Boolean).join('  ·  ')}
        </Text>
      </View>
      <Feather name="more-horizontal" size={18} color={colors.inkFaint} style={styles.more} />
    </Pressable>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    minHeight: 60,
  },
  icon: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.barTint, alignItems: 'center', justifyContent: 'center' },
  iconScan: { backgroundColor: colors.barTint },
  body: { flex: 1, gap: 1 },
  name: { fontFamily: fonts.sansMedium, fontSize: 15, lineHeight: 20, color: colors.ink },
  more: { alignSelf: 'center' },
  pressed: { opacity: 0.6 },
})
