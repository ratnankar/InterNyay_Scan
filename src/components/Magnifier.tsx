import { Image, StyleSheet, View } from 'react-native'
import { lensCenter, lensImage, type Point, type Rect, type Size } from '@/imaging/magnify'
import { type Theme, useStyles } from '@/theme'

type Props = {
  uri: string
  shown: Rect
  focus: Point
  diameter: number
  magnification: number
  box: Size
}

export function Magnifier({ uri, shown, focus, diameter, magnification, box }: Props) {
  const styles = useStyles(makeStyles)
  const center = lensCenter(focus, diameter, box)
  const image = lensImage(shown, focus, diameter, magnification)
  const arm = Math.max(10, diameter * 0.12)
  return (
    <View
      pointerEvents="none"
      style={[styles.lens, { width: diameter, height: diameter, borderRadius: diameter / 2, left: center.x - diameter / 2, top: center.y - diameter / 2 }]}
    >
      <Image
        source={{ uri }}
        resizeMode="stretch"
        resizeMethod="scale"
        fadeDuration={0}
        style={[styles.image, { width: image.width, height: image.height, left: image.left, top: image.top }]}
      />
      <View style={[styles.armH, { width: arm * 2, left: diameter / 2 - arm }]} />
      <View style={[styles.armV, { height: arm * 2, top: diameter / 2 - arm }]} />
    </View>
  )
}

export function FocusRing({ point, size = 26 }: { point: Point; size?: number }) {
  const styles = useStyles(makeStyles)
  return <View pointerEvents="none" style={[styles.ring, { width: size, height: size, borderRadius: size / 2, left: point.x - size / 2, top: point.y - size / 2 }]} />
}

const makeStyles = ({ colors }: Theme) => StyleSheet.create({
  lens: {
    position: 'absolute',
    overflow: 'hidden',
    backgroundColor: colors.white,
    borderWidth: 3,
    borderColor: colors.bar,
    elevation: 8,
  },
  image: { position: 'absolute' },
  armH: { position: 'absolute', top: '50%', height: 1.5, marginTop: -0.75, backgroundColor: colors.seal },
  armV: { position: 'absolute', left: '50%', width: 1.5, marginLeft: -0.75, backgroundColor: colors.seal },
  ring: { position: 'absolute', borderWidth: 2, borderColor: colors.bar, backgroundColor: 'rgba(29,78,137,0.12)' },
})
