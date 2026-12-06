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
  // Diameter of the brush as it appears inside the lens; drawn as a ring so the person sees what will be covered.
  ring?: number
}

export function Magnifier({ uri, shown, focus, diameter, magnification, box, ring }: Props) {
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
      {ring && ring >= 6 ? (
        <View style={[styles.ring, { width: Math.min(ring, diameter - 8), height: Math.min(ring, diameter - 8), borderRadius: diameter / 2, left: (diameter - Math.min(ring, diameter - 8)) / 2 - 3, top: (diameter - Math.min(ring, diameter - 8)) / 2 - 3 }]} />
      ) : null}
      <View style={[styles.armH, { width: arm * 2, left: diameter / 2 - arm }]} />
      <View style={[styles.armV, { height: arm * 2, top: diameter / 2 - arm }]} />
    </View>
  )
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
  ring: { position: 'absolute', borderWidth: 1.5, borderColor: colors.seal, backgroundColor: 'rgba(211,47,47,0.10)' },
  armH: { position: 'absolute', top: '50%', height: 1.5, marginTop: -0.75, backgroundColor: colors.seal },
  armV: { position: 'absolute', left: '50%', width: 1.5, marginLeft: -0.75, backgroundColor: colors.seal },
})
