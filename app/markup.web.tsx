import { router } from 'expo-router'
import { Text, View } from 'react-native'
import { Button } from '@/components/ui'

export default function MarkupDocument() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 }}>
      <Text>Marking up documents is not available in the web build yet.</Text>
      <Button label="Back" onPress={() => router.back()} />
    </View>
  )
}
