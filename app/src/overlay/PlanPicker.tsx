import { useState } from 'react';
import { Image, Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { thumbSourceFor } from '../storage/builtinTemplates';
import { sceneIdFromTags, sceneLabel } from '../storage/scenes';
import type { TemplateSpec } from '../types';

export function PlanPicker({ items, onPick, onAuto, onClose }: {
  items: TemplateSpec[];
  onPick: (item: TemplateSpec) => void;
  onAuto: () => void;
  onClose: () => void;
}) {
  const [start, setStart] = useState(0);
  const [index, setIndex] = useState(0);
  const selected = items[index];
  const label = (item: TemplateSpec) => sceneLabel(sceneIdFromTags(item.tags, item.id)) + ' · ' +
    ({env:'环境',full:'全身',half:'半身',closeup:'特写'} as const)[item.framing];
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={{flex:1, backgroundColor:'#0007',justifyContent:'flex-end'}}>
      <Pressable accessibilityLabel="收起" style={{flex:1}} onPress={onClose}/>
      <ScrollView style={{maxHeight:'82%',backgroundColor:'#151515',borderTopLeftRadius:22,borderTopRightRadius:22}}
        contentContainerStyle={{padding:20,gap:14,paddingBottom:38}}>
        <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}>
          <Text style={{color:'white', fontWeight:'600', fontSize:16}}>换方案</Text>
          <Pressable hitSlop={10} onPress={onAuto}><Text style={{color:'#F2C14E'}}>恢复自动</Text></Pressable>
          <Pressable hitSlop={10} onPress={onClose}><Text style={{color:'white'}}>关闭</Text></Pressable>
        </View>
        <Text style={{color:'#ccc'}}>当前 · {items[0] ? label(items[0]) : '暂无可用方案'}</Text>
        <View style={{flexDirection:'row',gap:8}}>
          {items.slice(start,start+3).map((item,i) => {
            const thumb = thumbSourceFor(item);
            return <Pressable key={item.id} onPress={() => setIndex(start+i)}
              style={{flex:1,borderRadius:12,padding:4,borderWidth:2,borderColor:index===start+i?'#F2C14E':'#333'}}>
              {thumb && <Image source={thumb} resizeMode="contain" style={{width:'100%',aspectRatio:3/4,borderRadius:8}}/>}
              <Text style={{color:'white',fontSize:12,paddingTop:6}}>{label(item)}</Text>
              <Text style={{color:'#ccc',fontSize:12}}>建议 {item.framingSpec.recommendedZoom}×</Text>
            </Pressable>;
          })}
        </View>
        <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}>
          <Pressable disabled={start+3>=items.length} onPress={() => {setIndex(start+3);setStart(start+3);}}>
            <Text style={{color:'#ccc',padding:12}}>{start+3<items.length?'换一批':'已看完'}</Text>
          </Pressable>
          {selected && <Pressable onPress={() => onPick(selected)}
            style={{paddingVertical:13,paddingHorizontal:26,backgroundColor:'#F2C14E',borderRadius:25}}>
            <Text style={{fontWeight:'600'}}>用这套</Text>
          </Pressable>}
        </View>
      </ScrollView>
    </View>
  </Modal>;
}
