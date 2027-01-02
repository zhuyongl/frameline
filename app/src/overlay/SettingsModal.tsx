import { CaseLog } from './CaseLog';
import { GROUP_LABELS, GROUPS, type Group } from '../vision/loadPolicy';
import type { VisionDiagnostics } from '../engine/useUnifiedVision';
import { analysisTrace } from '../vision/analysisTrace';
import { Alert, Share, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { GuideVisibility } from '../camera/previewGesture';
import { LANDSCAPE_TEMPLATES, type LandscapeTemplateId } from '../engine/landscape';
import { describeVisionStatus } from '../vision/visionStatus';

const GUIDE_OPTIONS: Array<{ id: GuideVisibility; label: string }> = [
  { id: 'full', label: '完整' },
  { id: 'dim', label: '减弱' },
  { id: 'hidden', label: '隐藏' },
];

export function SettingsModal({
  visible,
  guideVisibility,
  onSelectGuideVisibility,
  hapticsEnabled,
  onToggleHaptics,
  landscapeTemplate,
  onSelectLandscapeTemplate,
  diagnosticsVisible,
  mode, aspect, repairing, onRepair, pendingCount, onClear,
  onToggleDiagnostics, lite, profile, onProfile, group, onGroup, onRetry, diagnostics,
  engineEnabled,
  paused,
  ready,
  poseChecked,
  sceneChecked,
  poseReady,
  sceneReady,
  degraded,
  consecutiveFailures,
  onClose,
}: {
  visible: boolean;
  guideVisibility: GuideVisibility;
  onSelectGuideVisibility: (value: GuideVisibility) => void;
  hapticsEnabled: boolean;
  onToggleHaptics: (enabled: boolean) => void;
  landscapeTemplate: LandscapeTemplateId;
  onSelectLandscapeTemplate: (template: LandscapeTemplateId) => void;
  diagnosticsVisible: boolean;
  mode: string;
  aspect: string;
  repairing: boolean;
  pendingCount: number;
  onClear?: () => void;
  onRepair: () => void;
  group: Group;
  lite: boolean;
  profile: import('../vision/nativeVision').PoseProfile;
  onProfile: (value: import('../vision/nativeVision').PoseProfile) => void;
  onGroup: (value: Group) => void;
  onRetry: (clear: boolean) => void;
  diagnostics: VisionDiagnostics;
  onToggleDiagnostics: (visible: boolean) => void;
  engineEnabled: boolean;
  paused: boolean;
  ready: boolean;
  poseChecked: boolean;
  sceneChecked: boolean;
  poseReady: boolean;
  sceneReady: boolean;
  degraded: boolean;
  consecutiveFailures: number;
  onClose: () => void;
}) {
  const visionStatus = describeVisionStatus({
    platform: Platform.OS,
    engineEnabled,
    paused,
    ready,
    poseChecked,
    sceneChecked,
    poseReady,
    sceneReady,
    degraded,
    consecutiveFailures,
  });
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.mask}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>取景与辅助设置</Text>
            <Pressable onPress={onClose} style={styles.doneBtn}>
              <Text style={styles.doneBtnText}>完成</Text>
            </Pressable>
          </View>

          <ScrollView style={styles.body}>
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>辅助线显示</Text>
              <View style={styles.chipRow}>
                {GUIDE_OPTIONS.map((option) => {
                  const selected = guideVisibility === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      onPress={() => onSelectGuideVisibility(option.id)}
                      style={[styles.chip, selected && styles.chipSelected]}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionLabel}>风景主体构图模板</Text>
              <View style={styles.chipRow}>
                {LANDSCAPE_TEMPLATES.map((item) => {
                  const selected = landscapeTemplate === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => onSelectLandscapeTemplate(item.id)}
                      style={[styles.chip, selected && styles.chipSelected]}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.toggleRow}>
              <View style={styles.toggleInfo}>
                <Text style={styles.toggleTitle}>对齐轻触感反馈</Text>
                <Text style={styles.toggleDesc}>机位与姿势进入达标区间时轻震提示（倒计时期间自动静默）</Text>
              </View>
              <Pressable
                onPress={() => onToggleHaptics(!hapticsEnabled)}
                style={[styles.switchPill, hapticsEnabled && styles.switchPillOn]}
              >
                <Text style={[styles.switchText, hapticsEnabled && styles.switchTextOn]}>
                  {hapticsEnabled ? '开启' : '关闭'}
                </Text>
              </Pressable>
            </View>

            <View style={styles.toggleRow}>
              <View style={styles.toggleInfo}>
                <Text style={styles.toggleTitle}>性能压测浮层</Text>
                <Text style={styles.toggleDesc}>显示端侧推理耗时、自适应采样间隔与跳过/丢帧计数</Text>
              </View>
              <Pressable
                onPress={() => onToggleDiagnostics(!diagnosticsVisible)}
                style={[styles.switchPill, diagnosticsVisible && styles.switchPillOn]}
              >
                <Text style={[styles.switchText, diagnosticsVisible && styles.switchTextOn]}>
                  {diagnosticsVisible ? '开启' : '关闭'}
                </Text>
              </Pressable>
            </View>

            {diagnosticsVisible && <View style={styles.statusBox}>
              <Text style={styles.statusTitle}>分组测试 · {group} {GROUP_LABELS[GROUPS.indexOf(group)]}</Text>
              <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
                {GROUPS.map(id => <Pressable key={id} onPress={() => onGroup(id)}
                  style={[styles.chip, group === id && styles.chipSelected]}>
                  <Text style={[styles.chipText, group === id && styles.chipTextSelected]}>{id}</Text>
                </Pressable>)}
              </View>
              {Platform.OS === 'android' && <>
                <Text style={styles.statusLine}>姿态对照 · {profile} · E 至 G 组生效</Text>
                <View style={[styles.chipRow, { flexWrap: 'wrap' }]}>
                  {(['full', 'full-video', 'lite', 'lite-video'] as const)
                    .filter(id => lite || !id.startsWith('lite')).map(id =>
                    <Pressable key={id} onPress={() => onProfile(id)}
                      style={[styles.chip, profile === id && styles.chipSelected]}>
                      <Text style={[styles.chipText, profile === id && styles.chipTextSelected]}>{id}</Text>
                    </Pressable>)}
                </View>
              </>}
              <Text style={styles.statusLine}>仅保留最近 240 条耗时和状态，关闭即清空。无照片或位置。</Text>
              <View style={styles.chipRow}>
                <Pressable style={styles.chip} onPress={() => {
                  void Share.share({ message: JSON.stringify(analysisTrace.snapshot()) })
                    .catch(() => Alert.alert('诊断记录分享失败，请重试'));
                }}><Text style={styles.chipText}>导出诊断</Text></Pressable>
                <Pressable style={styles.chip} onPress={() => {
                  analysisTrace.clear();
                  Alert.alert('诊断记录已清空');
                }}><Text style={styles.chipText}>清空记录</Text></Pressable>
              </View>
              <Text style={styles.statusLine}>关闭浮层恢复完整拍摄。{diagnostics.load} {diagnostics.pressure}</Text>
            </View>}
            <View style={styles.statusBox}>
              <Text style={styles.statusTitle}>端侧模型状态</Text>
              <Text style={styles.statusLine}>
                姿态识别 ({visionStatus.poseEngineName}): {visionStatus.poseStatusText}
              </Text>
              <Text style={styles.statusLine}>
                场景匹配 ({visionStatus.sceneEngineName}): {visionStatus.sceneStatusText}
              </Text>
              <View style={styles.chipRow}>
                <Pressable style={styles.chip} onPress={() => onRetry(false)}><Text style={styles.chipText}>重试分析</Text></Pressable>
                <Pressable style={styles.chip} onPress={() => onRetry(true)}><Text style={styles.chipText}>清理模型缓存</Text></Pressable>
              </View>
              {pendingCount > 0 && <Text style={styles.statusLine}>
                旧版或缺少特征的参考仍可手选。补算仅在本机进行，完成后可自动推荐。
              </Text>}
              {pendingCount > 0 && <Pressable style={styles.chip} disabled={repairing} onPress={onRepair}>
                <Text style={styles.chipText}>{repairing ? '正在补算…' : `补算私人参考的场景特征 · ${pendingCount} 张`}</Text>
              </Pressable>}
              {onClear && <Pressable style={styles.chip} disabled={repairing} onPress={onClear}>
                <Text style={[styles.chipText,{color:'#ff9d92'}]}>清空私人参考</Text>
              </Pressable>}
              <Text style={styles.statusLine}>构图 · 几何规则与手动参考</Text>
              <Text style={styles.privacyNote}>
                全离线本地运行：拍摄原图、参考模板与姿态识别均不经过网络传输。
              </Text>
            </View>
            <CaseLog mode={mode} aspect={aspect} profile={Platform.OS === 'ios' ? 'Apple Vision' : profile} diagnostics={diagnostics} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.58)',
    justifyContent: 'flex-end',
  },
  card: {
    maxHeight: '78%',
    backgroundColor: '#111111',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  title: {
    color: '#F5F5F5',
    fontSize: 16,
    fontWeight: '600',
  },
  doneBtn: {
    backgroundColor: '#F2C14E',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
  },
  doneBtnText: {
    color: '#111111',
    fontSize: 13,
    fontWeight: '700',
  },
  body: {
    flexGrow: 0,
  },
  section: {
    marginBottom: 16,
    gap: 8,
  },
  sectionLabel: {
    color: '#D8D8D8',
    fontSize: 13,
    fontWeight: '600',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: '#1C1C1C',
  },
  chipSelected: {
    backgroundColor: '#F2C14E',
  },
  chipText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextSelected: {
    color: '#111111',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#202020',
  },
  toggleInfo: {
    flex: 1,
    gap: 3,
  },
  toggleTitle: {
    color: '#F5F5F5',
    fontSize: 14,
    fontWeight: '600',
  },
  toggleDesc: {
    color: '#A0A0A0',
    fontSize: 12,
    lineHeight: 17,
  },
  switchPill: {
    minWidth: 56,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: '#1C1C1C',
    alignItems: 'center',
  },
  switchPillOn: {
    backgroundColor: '#F2C14E',
  },
  switchText: {
    color: '#D8D8D8',
    fontSize: 12,
    fontWeight: '600',
  },
  switchTextOn: {
    color: '#111111',
    fontWeight: '700',
  },
  statusBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#181818',
    gap: 4,
  },
  statusTitle: {
    color: '#F2C14E',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  statusLine: {
    color: '#D8D8D8',
    fontSize: 12,
  },
  privacyNote: {
    marginTop: 6,
    color: '#989898',
    fontSize: 11,
    lineHeight: 16,
  },
});
