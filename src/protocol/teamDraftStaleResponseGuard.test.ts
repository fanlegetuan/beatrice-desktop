/**
 * [INPUT]: Team 主窗口的发送动作与草稿，内存控制请求完成
 * [OUTPUT]: 验证旧请求结束时是否改写后来已保存的草稿
 * [POS]: 隔离副本 src/protocol。无需远端账号
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {open,test,expect} from "nsh/test";
for (const status of [200,500]) for(const edit of [false,true]) {
  test("旧消息响应 "+status+"，期间继续输入="+edit,async()=>{
    await using app = await open("./fixtures/batch9DraftHarness.tsx",{
      width:1720,height:860,colorScheme:"dark"
    });
    const input="id:team-chat-input";
    const state=()=>JSON.parse(app.texts().find(s=>s.startsWith('{"b9PreviewProbe":true'))!);
    await app.waitFor(input);
    await app.type(input,"first");
    await app.press("id:team-chat-send-btn");
    await app.waitUntil(()=>state().posts.length===1);
    if(edit) {
      await app.type(input,"next");
      await app.waitUntil(()=>state().saved==="next");
    }
    const before=state().saved;
    await app.host.send("resolvePost",{idx:0,status,replyContent:"confirmed"});
    await app.waitUntil(()=>status===500 ? state().preview==="confirmed-baseline" : state().preview==="confirmed");
    await app.wait(400);
    const visible=app.value(input);
    const saved=state().saved;
    console.log("DRAFT="+JSON.stringify({status,edit,before,visible,saved}));
    expect(visible).toBe(edit?"next":status===500?"first":"");
    expect(saved??"").toBe(visible);
  },30000);
}
