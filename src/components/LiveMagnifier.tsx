import { StyleSheet } from 'react-native'
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated'
import { lensCenter, lensImage, type Point, type Rect, type Size } from '@/imaging/magnify'
import { type Theme, useStyles } from '@/theme'

type Props = {
  uri: string
  shown: Rect
  focus: SharedValue<Point>
  visible: SharedValue<number>
  diameter: number
  magnification: number
  box: Size
  ring?: number
}

export function LiveMagnifier({ uri, shown, focus, visible, diameter, magnification, box, ring }: Props) {
  const styles = useStyles(makeStyles)
  const arm = Math.max(10, diameter * 0.12)
  const ringSize = ring && ring >= 6 ? Math.min(ring, diameter - 8) : 0
  const first = lensImage(shown, { x: shown.x, y: shown.y }, diameter, magnification)

  const lensStyle = useAnimatedStyle(() => {
    const c = lensCenter(focus.get(), diameter, box)
    return { opacity: visible.get(), transform: [{ translateX: c.x - diameter / 2 }, { translateY: c.y - diameter / 2 }] }
  })
  const imageStyle = useAnimatedStyle(() => {
    const img = lensImage(shown, focus.get(), diameter, magnification)
    return { transform: [{ translateX: img.left }, { translateY: img.top }] }
  })

  return (
    <Animated.View pointerEvents="none" style={[styles.lens, { width: diameter, height: diameter, borderRadius: diameter / 2 }, lensStyle]}>
      <Animated.Image
        source={{ uri }}
        resizeMode="stretch"
        resizeMethod="scale"
        fadeDuration={0}
        style={[styles.image, { width: first.width, height: first.height }, imageStyle]}
      />
      {ringSize > 0 ? (
        <Animated.View style={[styles.ring, { width: ringSize, height: ringSize, borderRadius: diameter / 2, left: (diameter - ringSize) / 2 - 3, top: (diameter - ringSize) / 2 - 3 }]} />
      ) : null}
      <Animated.View style={[styles.armH, { width: arm * 2, left: diameter / 2 - arm }]} />
      <Animated.View style={[styles.armV, { height: arm * 2, top: diameter / 2 - arm }]} />
    </Animated.View>
  )
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  lens: {
    position: 'absolute',
    left: 0,
    top: 0,
    overflow: 'hidden',
    backgroundColor: colors.white,
    borderWidth: 3,
    borderColor: colors.bar,
    elevation: 8,
  },
  image: { position: 'absolute', left: 0, top: 0 },
  ring: { position: 'absolute', borderWidth: 1.5, borderColor: colors.seal, backgroundColor: 'rgba(211,47,47,0.10)' },
  armH: { position: 'absolute', top: '50%', height: 1.5, marginTop: -0.75, backgroundColor: colors.seal },
  armV: { position: 'absolute', left: '50%', width: 1.5, marginLeft: -0.75, backgroundColor: colors.seal },
})
