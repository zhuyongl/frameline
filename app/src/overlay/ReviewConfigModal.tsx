import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { ReviewConfig } from '../services/reviewConfig';

export function ReviewConfigModal({
  visible,
  config,
  onClose,
  onSave,
}: {
  visible: boolean;
  config: ReviewConfig;
  onClose: () => void;
  onSave: (config: ReviewConfig) => void;
}) {
  const [baseURL, setBaseURL] = useState(config.baseURL);
  const [apiKey, setApiKey] = useState(config.apiKey);
  const [model, setModel] = useState(config.model);

  useEffect(() => {
    if (visible) {
      setBaseURL(config.baseURL);
      setApiKey(config.apiKey);
      setModel(config.model);
    }
  }, [config.apiKey, config.baseURL, config.model, visible]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.mask}>
        <View style={styles.card}>
          <Text style={styles.title}>深度点评设置</Text>
          <Text style={styles.label}>接口地址</Text>
          <TextInput
            value={baseURL}
            onChangeText={setBaseURL}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://api.openai.com/v1"
            placeholderTextColor="#777"
            style={styles.input}
          />
          <Text style={styles.label}>密钥</Text>
          <TextInput
            value={apiKey}
            onChangeText={setApiKey}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            placeholder="只保存在这台手机上"
            placeholderTextColor="#777"
            style={styles.input}
          />
          <Text style={styles.label}>模型</Text>
          <TextInput
            value={model}
            onChangeText={setModel}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="gpt-4o-mini"
            placeholderTextColor="#777"
            style={styles.input}
          />
          <View style={styles.actions}>
            <Pressable onPress={onClose} style={styles.secondary}>
              <Text style={styles.secondaryText}>取消</Text>
            </Pressable>
            <Pressable
              onPress={() => onSave({ baseURL, apiKey, model })}
              style={styles.primary}
            >
              <Text style={styles.primaryText}>保存</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#161616',
    borderRadius: 16,
    padding: 16,
  },
  title: {
    color: '#F5F5F5',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 12,
  },
  label: {
    color: '#C8C8C8',
    fontSize: 12,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: '#2A2A2A',
    borderRadius: 10,
    color: '#F5F5F5',
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 6,
  },
  secondary: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  secondaryText: {
    color: '#F5F5F5',
    fontSize: 14,
  },
  primary: {
    backgroundColor: '#F2C14E',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
  },
  primaryText: {
    color: '#111111',
    fontSize: 14,
    fontWeight: '600',
  },
});
