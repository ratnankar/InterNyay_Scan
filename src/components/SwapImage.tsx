import { useEffect, useRef, useState } from 'react'
import { Image, type ImageStyle, type StyleProp, StyleSheet, View } from 'react-native'

type Slot = { uri: string; tag: number | null } | null
type Index = 0 | 1

type Props = {
  uri: string | null
  tag?: number | null
  style?: StyleProp<ImageStyle>
  onShown?: (tag: number | null) => void
}

export function SwapImage({ uri, tag = null, style, onShown }: Props) {
  const [slots, setSlots] = useState<[Slot, Slot]>([null, null])
  const [front, setFront] = useState<Index>(0)
  const [incoming, setIncoming] = useState<Index | null>(null)
  const latest = useRef({ slots, front, incoming, onShown })
  latest.current = { slots, front, incoming, onShown }

  useEffect(() => {
    const cur = latest.current
    if (!uri) {
      setSlots([null, null])
      setIncoming(null)
      return
    }
    if (cur.incoming === null && cur.slots[cur.front]?.uri === uri) {
      cur.onShown?.(tag)
      return
    }
    if (cur.incoming !== null && cur.slots[cur.incoming]?.uri === uri) return
    const target: Index = cur.front === 0 ? 1 : 0
    setSlots((s) => (target === 0 ? [{ uri, tag }, s[1]] : [s[0], { uri, tag }]))
    setIncoming(target)
  }, [uri, tag])

  const settle = (index: Index) => {
    const cur = latest.current
    if (cur.incoming !== index) return
    // The new image is now on screen, so drop the old one. Leaving it mounted behind the
    // front image let it show through wherever the new page doesn't cover the stage
    // (different aspect ratio after rotate/crop/page change, letterboxing, etc.).
    setSlots((s) => (index === 0 ? [s[0], null] : [null, s[1]]))
    setFront(index)
    setIncoming(null)
    cur.onShown?.(cur.slots[index]?.tag ?? null)
  }

  return (
    <View style={styles.fill} pointerEvents="none">
      {slots.map((slot, i) =>
        slot ? (
          <Image
            key={i}
            source={{ uri: slot.uri }}
            style={[styles.fill, style, i === incoming ? styles.incoming : i === front ? styles.front : styles.back]}
            resizeMode="contain"
            fadeDuration={0}
            onLoad={() => settle(i as Index)}
          />
        ) : null,
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill },
  back: { zIndex: 0 },
  front: { zIndex: 1 },
  incoming: { zIndex: 2 },
})
