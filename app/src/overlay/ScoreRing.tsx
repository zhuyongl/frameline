import { StyleSheet, Text, View } from 'react-native';

import { scorePercent } from '../engine/landscapeAdvice';

export function ScoreRing({
  score,
  visible,
}: {
  score: number | null;
  visible: boolean;
}) {
  const percent = scorePercent(score);
  if (!visible || percent == null) {
    return null;
  }
  const tone = percent >= 82 ? '#7DDC8A' : percent >= 55 ? '#F2C14E' : '#F5F5F5';
  return (
    <View pointerEvents="none" style={styles.wrap}>
      <View style={[styles.ring, { borderColor: tone }]}>
        <Text style={[styles.value, { color: tone }]}>{percent}</Text>
      </View>
      <Text style={styles.caption}>构图</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    alignItems: 'center',
  },
  ring: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  value: {
    fontSize: 13,
    fontWeight: '700',
  },
  caption: {
    marginTop: 3,
    color: '#F5F5F5',
    fontSize: 10,
    fontWeight: '600',
  },
});
