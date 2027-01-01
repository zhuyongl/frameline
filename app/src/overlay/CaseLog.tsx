import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Share, Text, View } from 'react-native';

import type { VisionDiagnostics } from '../engine/useUnifiedVision';

const KEY = 'frameline.localCases.v1';
const ISSUES = ['预览卡顿', '识别不准', '引导不合适'] as const;
type Entry = { issue: string; mode: string; aspect: string; group: string; profile: string;
  p95: number | null; hz: number | null; pressure: string };
type Data = { enabled: boolean; rows: Entry[] };

export function CaseLog({ diagnostics: d, mode, aspect, profile }: {
  diagnostics: VisionDiagnostics; mode: string; aspect: string; profile: string;
}) {
  const [data, setData] = useState<Data | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    void AsyncStorage.getItem(KEY).then(raw => {
      const stored = raw ? JSON.parse(raw) : { enabled: false, rows: [] };
      if (Array.isArray(stored.rows)) setData(stored);
    }).catch(() => {});
  }, []);
  if (!data) return <Text style={{color:'#ccc'}}>本地难例记录不可用</Text>;
  const save = async (next: Data) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await AsyncStorage.setItem(KEY, JSON.stringify(next));
      setData(next);
    } catch { Alert.alert('本次更改未保存'); }
    finally { busy.current = false; }
  };
  const record = (issue: string) => {
    if (!data.enabled) return;
    const row = { issue, mode, aspect, group: d.group ?? '—', profile,
      p95: d.analysisP95Ms ?? null, hz: d.validPoseHz == null ? null : Number(d.validPoseHz.toFixed(1)),
      pressure: d.pressure ?? 'unknown' };
    void save({ enabled: true, rows: [row, ...data.rows].slice(0, 50) });
  };
  const button = (label: string, action: () => void) =>
    <Pressable key={label} style={{ paddingVertical: 10, paddingHorizontal: 8, backgroundColor:'#222', borderRadius: 14 }}
      onPress={action}><Text style={{ fontSize: 13, color:'#F2C14E' }}>{label}</Text></Pressable>;
  return <View style={{ gap: 10, paddingVertical: 16 }}>
    <Text style={{color:'white'}}>本地难例 · {data.rows.length} / 50</Text>
    <Text style={{color:'#ccc',fontSize:12}}>开启后点选问题才记录。仅含模式、画幅和性能数据，无照片和定位。分享前请检查内容。</Text>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>
      {button(data.enabled ? '关闭记录' : '开启手动记录', () => void save({...data, enabled: !data.enabled}))}
      {data.enabled && ISSUES.map(issue => button(issue, () => record(issue)))}
      {!!data.rows.length && button('手动导出', () => void Share.share({
        message: JSON.stringify(data.rows, null, 2)
      }).catch(() => Alert.alert('分享失败')))}
      {!!data.rows.length && button('清空', () => Alert.alert('删除所有本地难例？', '不会影响照片和参考库', [
        { text:'取消' }, { text:'删除', style:'destructive', onPress: () => void save({...data, rows:[]}) }
      ]))}
    </View>
    {data.rows.map((row, i) => <View key={i} style={{flexDirection:'row',alignItems:'center',gap:8}}>
      <Text style={{color:'#ccc',fontSize:12,flex:1}}>{row.issue} · {row.mode} {row.aspect} · {row.group} {row.profile} · P95 {row.p95 ?? '—'} ms · {row.hz ?? '—'} Hz · {row.pressure}</Text>
      {button('删除', () => void save({...data, rows:data.rows.filter((_,j) => i !== j)}))}
    </View>)}
  </View>;
}
