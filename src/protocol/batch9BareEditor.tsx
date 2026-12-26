/**
 * [INPUT]: NSH RichEditor 与 StarterKit
 * [OUTPUT]: 不绑定发送键的最小可编辑视图
 * [POS]: 测试副本 src/protocol 内，用作 Solo 输入框的对照
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {mount, View} from "nsh";
import {createRichEditor, RichEditor, StarterKit} from "nsh/base";
function Bare() {
  const editor=createRichEditor({extensions:[StarterKit.configure({})],content:""});
  return <View style={{flex:1}}><RichEditor testID="bare" editor={editor} style={{height:180,width:600}} /></View>;
}
mount(()=> <Bare/>);
