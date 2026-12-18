import { useState } from 'react'
import { Platform, Pressable, StyleSheet, type GestureResponderEvent, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { useReducedMotion } from 'react-native-reanimated'

// Web uses a plain Pressable (CSS transition handled by the browser); native uses Reanimated's CSS transition.
const AnimatedPressable = Platform.OS === 'web' ? Pressable : Animated.createAnimatedComponent(Pressable)

type Props = Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }

export function PressScale({ style, onPressIn, onPressOut, disabled, ...rest }: Props) {
  const reduced = useReducedMotion()
  const [down, setDown] = useState(false)
  return (
    <AnimatedPressable
      pressRetentionOffset={16}
      {...rest}
      disabled={disabled}
      onPressIn={(e: GestureResponderEvent) => {
        setDown(true)
        onPressIn?.(e)
      }}
      onPressOut={(e: GestureResponderEvent) => {
        setDown(false)
        onPressOut?.(e)
      }}
      style={[style, styles.base, down && !reduced && !disabled && styles.down]}
    />
  )
}

const styles = StyleSheet.create({
  base: {
    transform: [{ scale: 1 }],
    transitionProperty: 'transform',
    transitionDuration: '120ms',
    transitionTimingFunction: 'ease-out',
  },
  down: { transform: [{ scale: 0.97 }] },
})
