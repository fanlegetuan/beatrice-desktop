/**
 * [INPUT]: Team 生产发送动作、账号代次、空间初始化和内存模拟响应
 * [OUTPUT]: 对比同一会话的正文、会话列表预览、时间及账号归属
 * [POS]: 在独立副本 src/protocol 内复核主窗口和浮窗的发送回滚
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import { bumpAuthEpoch } from "../state/authEpoch";
import { chatMessagesById, teamChats, resetTeamDomainState, loadRealTeamDomain,
  sendChatMessageAction } from "../state/teamStore";

const chatId = "demo-chat";
const spaceId = "s1";
const originalTime = "2025-01-01T01:02:00.000Z";
const creds = {controlPlaneUrl:"https://cp.test",nodeId:"node-a",nodeUrl:"https://node.test",
  nodeAccessToken:"test",nodeExpiresAt:Date.now()+3600000,userId:"u1",username:"demo",displayName:"demo"};
function gate() {
  let open!: () => void;
  const ready = new Promise<void>(resolve => { open = resolve; });
  return {ready,open};
}
const reply = (body: unknown,status = 200) => new Response(JSON.stringify(body), {
  status,headers:{"content-type":"application/json"}
});
for (const order of ["single","page-first","floating-first","account-change"]) {
  test("Team 发送失败后对齐正文与会话预览 "+order,async () => {
    const saved = globalThis.fetch;
    const started = [gate(),gate()];
    const finish = [gate(),gate()];
    let posts = 0;
    let confirmed = "confirmed";
    globalThis.fetch = (async (input: string | URL | Request, init?:RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const message = {id:"known",chat_id:chatId,role:"assistant",content:confirmed,created_at:originalTime};
      if (url.includes("/spaces/s1/chats?")) return reply({chats:[
        {id:chatId,space_id:spaceId,status:"active",title:"Demo",updated_at:originalTime,last_message:message}
      ]});
      if (!url.includes("/chats/"+chatId+"/messages")) return reply({items:[],issues:[],employees:[]});
      if (init?.method !== "POST") return reply({messages:[message],has_more:false,next_cursor:null});
      const index = posts++;
      started[index].open();
      await finish[index].ready;
      return reply({detail:"failed"},500);
    }) as typeof fetch;
    const preview = () => teamChats().find(chat => chat.id===chatId)?.last_message?.content;
    const body = () => chatMessagesById()[chatId]?.map(m => m.content);
    const send = (windowId:"page"|"floating") => sendChatMessageAction({
      creds,mode:"real",spaceId,chatId,windowId,content:"unsent-"+windowId,refreshToken:async()=>creds,
      requestId:windowId==="page"?"test-page-1":undefined
    }).then(()=>false,()=>true);
    try {
      resetTeamDomainState();
      bumpAuthEpoch();
      await loadRealTeamDomain(creds,spaceId,async()=>creds);
      expect(preview()).toBe(confirmed);
      const page = send("page");
      await started[0].ready;
      if (order==="account-change") {
        resetTeamDomainState();
        bumpAuthEpoch();
        const second = {...creds,userId:"u2",username:"other",nodeAccessToken:"test-b"};
        confirmed = "second-account";
        await loadRealTeamDomain(second,spaceId,async()=>second);
      }
      if (order==="single" || order==="account-change") {
        finish[0].open();
        expect(await page).toBe(true);
      } else {
        await new Promise<void>(resolve => setTimeout(resolve, 35));
        const floating = send("floating");
        await started[1].ready;
        const sent = chatMessagesById()[chatId];
        expect(sent[1].created_at < sent[2].created_at).toBe(true);
        expect(body()).toEqual([confirmed,"unsent-page","unsent-floating"]);
        const first = order==="page-first" ? 0 : 1;
        const requests = [page,floating];
        finish[first].open();
        expect(await requests[first]).toBe(true);
        expect(preview()).toBe(first===0?"unsent-floating":"unsent-page");
        finish[1-first].open();
        expect(await requests[1-first]).toBe(true);
      }
      console.log("PREVIEW="+JSON.stringify({order,posts,body:body(),preview:preview(),updated:teamChats()[0].updated_at}));
      expect(body()).toEqual([confirmed]);
      expect(preview()).toBe(confirmed);
      expect(teamChats()[0].updated_at).toBe(originalTime);
    } finally {
      finish.forEach(g=>g.open());
      globalThis.fetch = saved;
      resetTeamDomainState();
    }
  });
}
