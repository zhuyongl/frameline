import { SafeAreaProvider } from 'react-native-safe-area-context';

import { CameraScreen } from './src/camera';

export default function App() {
  return (
    <SafeAreaProvider>
      <CameraScreen />
    </SafeAreaProvider>
  );
}
