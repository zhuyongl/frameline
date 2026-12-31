import { StatusBar } from 'expo-status-bar';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export function PermissionGate({
  denied,
  onRequestPermission,
  onOpenSettings,
  onBrowseLibrary,
}: {
  denied: boolean;
  onRequestPermission: () => void;
  onOpenSettings: () => void;
  onBrowseLibrary: () => void;
}) {
  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <Text style={styles.brand}>定格线</Text>
      <Text style={styles.title}>{denied ? '需要打开相机权限' : '开始前需要相机权限'}</Text>
      <Text style={styles.body}>
        {denied
          ? '请在系统设置中开启相机权限，即可实时取景、叠加构图参考并拍摄干净原图。'
          : '定格线只在设备本地分析取景画面并叠加构图参考线，不联网、不上传任何照片。'}
      </Text>
      <Pressable
        onPress={denied ? onOpenSettings : onRequestPermission}
        style={styles.primaryBtn}
      >
        <Text style={styles.primaryBtnText}>
          {denied ? '打开系统设置' : '允许使用相机'}
        </Text>
      </Pressable>
      <Pressable onPress={onBrowseLibrary} style={styles.secondaryBtn}>
        <Text style={styles.secondaryBtnText}>先浏览参考库</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 30,
  },
  brand: {
    color: '#F2C14E',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 8,
  },
  title: {
    color: '#F5F5F5',
    fontSize: 22,
    fontWeight: '600',
    marginBottom: 12,
    textAlign: 'center',
  },
  body: {
    color: '#C8C8C8',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 24,
  },
  primaryBtn: {
    backgroundColor: '#F2C14E',
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 20,
    marginBottom: 12,
  },
  primaryBtnText: {
    color: '#111111',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#3A3A3A',
  },
  secondaryBtnText: {
    color: '#F5F5F5',
    fontSize: 14,
    fontWeight: '600',
  },
});
