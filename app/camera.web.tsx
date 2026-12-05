import { router } from 'expo-router'
import { StyleSheet, Text, View } from 'react-native'
import { Button } from '@/components/ui'
import { space } from '@/theme'

export default function Camera() {
  return (
    <View style={styles.root}>
      <Text>Scanning is not available in the web build yet. Use the Android or iOS app.</Text>
      <Button label="Back" onPress={() => router.back()} />
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg },
})
