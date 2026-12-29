import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>定格线 FrameLine</Text>
      <Text style={styles.subtitle}>实时构图与姿势引导相机</Text>
      <Text style={styles.hint}>M1：接入 VisionCamera 预览、对焦与原图拍照</Text>
      <StatusBar style="light" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  title: {
    color: '#F5F5F5',
    fontSize: 28,
    fontWeight: '600',
    marginBottom: 8,
  },
  subtitle: {
    color: '#C8C8C8',
    fontSize: 16,
    marginBottom: 16,
  },
  hint: {
    color: '#8A8A8A',
    fontSize: 13,
    textAlign: 'center',
  },
});
