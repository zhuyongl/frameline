import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { HorizonFeed } from '../camera/useHorizon';

export function OverheadLevel({ feed, haptics }: { feed: HorizonFeed; haptics: boolean }) {
  const [dot, setDot] = useState<{x: number; y: number; aligned: boolean} | null>(null);
  useEffect(() => {
    let since = 0, notified = false, last = 0;
    return feed.subscribe(sample => {
      if (!sample.overhead || sample.shaking) {
        since = 0;
        notified = false;
        if (last) setDot(null);
        last = 0;
        return;
      }
      const now = Date.now();
      if (now - last < 60) return;
      last = now;
      const {x,y} = sample.overhead;
      const distance = Math.hypot(x,y);
      if (distance < .22) since ||= now;
      else if (distance > .35) { since = 0; notified = false; }
      const aligned = !!since && now - since > 450;
      if (aligned && !notified && haptics) void Haptics.selectionAsync().catch(() => {});
      notified = aligned;
      setDot({x: Math.round(x*14), y: Math.round(y*14), aligned});
    });
  }, [feed, haptics]);
  if (!dot) return null;
  return <View pointerEvents="none" style={{position:'absolute',left:'50%',top:'50%',marginLeft:-10,marginTop:-10,
    borderWidth:2,borderColor:dot.aligned?'#66E3AA':'white',borderRadius:10,width:20,height:20,backgroundColor:'#0004'}}>
    <View style={{position:'absolute',left:3+dot.x,top:3+dot.y,width:10,height:10,borderRadius:5,
      backgroundColor:dot.aligned?'#66E3AA':'#F2C14E'}} />
  </View>;
}
