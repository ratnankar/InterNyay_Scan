import { Feather } from '@expo/vector-icons'
import { useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import type { Doc } from '@/api/types'
import { previewDocument } from '@/pdf/documentPdf'
import { userMessage } from '@/utils/errors'
import { type Theme, fonts, radius, space, useStyles, useTheme } from '@/theme'
import { formatDate } from '@/utils/format'

export function DocRow({ doc, onMore, context }: { doc: Doc; onMore: () => void; context?: string }) {
  const { colors, type } = useTheme()
  const styles = useStyles(makeStyles)
  const scan = doc.source === 'MOBILE_SCAN'
  const parts = [doc.type, formatDate(doc.uploadedAt ?? doc.date), doc.pageCount ? `${doc.pageCount} pg` : null].filter(Boolean)
  const [opening, setOpening] = useState(false)
  const busy = useRef(false)

  // A tap opens the document. A second tap while it is still downloading is ignored.
  const open = async () => {
    if (busy.current) return
    busy.current = true
    setOpening(true)
    try {
      await previewDocument(doc)
    } catch (e) {
      Alert.alert('Could not open', userMessage(e, 'Check your connection, then try again.'))
    } finally {
      busy.current = false
      setOpening(false)
    }
  }

  return (
    <Pressable
      onPress={() => void open()}
      accessibilityRole="button"
      accessibilityLabel={`${doc.name}. ${parts.join(', ')}. Open document`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.icon, scan && styles.iconScan]}>
        {opening ? <ActivityIndicator color={colors.barDeep} /> : <Feather name={scan ? 'camera' : 'file-text'} size={20} color={colors.barDeep} />}
      </View>
      <View style={styles.body}>
        <Text style={styles.name} numberOfLines={2}>
          {doc.name}
        </Text>
        <Text style={type.small} numberOfLines={1}>
          {parts.join('  ·  ')}
        </Text>
        {context ? (
          <Text style={type.small} numberOfLines={1}>
            {context}
          </Text>
        ) : null}
      </View>
      <Pressable onPress={onMore} hitSlop={8} style={styles.more} accessibilityRole="button" accessibilityLabel={`More actions for ${doc.name}`}>
        <Feather name="more-vertical" size={20} color={colors.inkFaint} />
      </Pressable>
    </Pressable>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    padding: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    marginBottom: space.sm,
    minHeight: 64,
  },
  icon: { width: 42, height: 42, borderRadius: radius.md, backgroundColor: colors.paper, alignItems: 'center', justifyContent: 'center' },
  iconScan: { backgroundColor: colors.barTint },
  body: { flex: 1, gap: 2 },
  name: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink },
  more: { alignSelf: 'stretch', width: 32, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.75 },
})
