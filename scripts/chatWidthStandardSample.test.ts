/**
 * [INPUT]: 第八批 Solo 长对话夹具及实际布局节点
 * [OUTPUT]: 记录滚动容器、正文列、输入框卡片的宽度与横向位置
 * [POS]: 隔离副本 scripts 目录，第十批改前采样。只断言节点存在
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
for (const width of [699,700,701,702,819,820,821,1180,1440]) {
  test("标准模式实测宽度 "+width,async()=>{
    await using app=await open("../src/protocol/fixtures/batch8ScrollHarness.tsx",{
      width,height:820,colorScheme:"dark",reducedMotion:true,
    });
    await app.host.send("seedSoloLong",{mode:"demo"});
    await app.waitFor("id:solo-stream-comfortable");
    await app.waitFor("id:solo-composer-card");
    await app.wait(350);
    const box=(id:string)=>{
      const r=app.layout("id:"+id)!;
      expect(r.width>0).toBe(true);
      return [r.x,r.width];
    };
    console.log("WIDTH="+JSON.stringify({width,pane:box("solo-message-scroll"),
      column:box("solo-stream-comfortable"),input:box("solo-composer-card")}));
  },30000);
}
