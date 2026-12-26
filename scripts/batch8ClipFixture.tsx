/**
 * [INPUT]: NSH 的 Scroll 和固定尺寸子节点
 * [OUTPUT]: 构造分数宽、整数宽和确实越界的对照节点
 * [POS]: 隔离副本 scripts。仅供 batch8Clip.test.ts 调用
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { mount, Scroll, View } from "nsh";
mount(() => (
  <View style={{ flex: 1, paddingTop: 46 }}>
    <Scroll testID="box" style={{height: 624, flexGrow: 0, flexShrink: 0}}>
      <View style={{height: 547.333333,flexShrink:0}} />
      <View testID="fraction" style={{marginLeft:86,width:33.333333,height:18,flexShrink:0}} />
      <View testID="integer" style={{marginLeft:86,width:34,height:18,flexShrink:0}} />
      <View testID="cut" style={{marginLeft:86,width:34,height:90,flexShrink:0}} />
    </Scroll>
  </View>
));
