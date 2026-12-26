/**
 * [INPUT]: Team 消息刷新和分页动作、账号代次、第八批聊天夹具
 * [OUTPUT]: 验证首页游标、刷新合并、异步隔离与阅读位置
 * [POS]: 放入临时副本 src/protocol。请求使用内存响应，界面使用演示数据
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
import { bumpAuthEpoch } from "../state/authEpoch";
import { chatHistoryCursorById, chatMessagesById, refreshActiveChatMessages,
  resetTeamDomainState, loadOlderTeamChatMessagesAction } from "../state/teamStore";

const creds = {
  controlPlaneUrl: "https://cp.test", nodeId: "node-1", nodeUrl: "https://node.test",
  nodeAccessToken: "mock", nodeExpiresAt: Date.now()+3600000,
  userId:"u-1", username:"alice", displayName:"Alice",
};
const cid="chat-42";
const row=(id:string)=>({id, chat_id:cid, author_name:"demo", role:"user" as const, content:id, created_at:"2026-12-18T01:00:00Z"});
for (const mode of ["first","cursor-control","refresh","stale-space","stale-account","stale-page"]) {
  test("Team 读取 "+mode, async()=>{
    const original=globalThis.fetch;
    const calls:string[]=[];
    let release!:()=>void;
    const gate=new Promise<void>(r=>{release=r});
    let started!:()=>void;
    const seen=new Promise<void>(r=>{started=r});
    globalThis.fetch=(async (q:string|URL|{url:string})=>{
      const url=typeof q==="string"?q:q instanceof URL?q.toString():q.url;
      calls.push(url);
      const older=url.includes("before=cur-1");
      started();
      if(mode.startsWith("stale")) await gate;
      return new Response(JSON.stringify(older ?
        {messages:[row("old"),row("current")],has_more:false,next_cursor:null} :
        {messages:[row("current"),row("latest")],has_more:true,next_cursor:"cur-1"}),
        {status:200,headers:{"content-type":"application/json"}});
    }) as typeof fetch;
    resetTeamDomainState();
    bumpAuthEpoch();
    const refresh=()=>refreshActiveChatMessages(creds,cid);
    const older=()=>loadOlderTeamChatMessagesAction({creds,mode:"real",chatId:cid});
    const ids=()=>chatMessagesById()[cid]?.map(m=>m.id);
    try {
      if(mode==="first" || mode==="cursor-control"){
        await refresh();
        const cursor=chatHistoryCursorById()[cid]??null;
        if(mode==="cursor-control") chatHistoryCursorById.set({[cid]:"cur-1"});
        const loaded=await older();
        if(!loaded || calls.length!==2) throw new Error(JSON.stringify({mode,calls,cursor,loaded,ids:ids()}));
        expect(ids()).toEqual(["old","current","latest"]);
      }else if(mode==="refresh"){
        chatMessagesById.set({[cid]:[row("current")]});
        chatHistoryCursorById.set({[cid]:"cur-1"});
        expect(await older()).toBe(true);
        expect(ids()).toEqual(["old","current"]);
        await refresh();
        expect(ids()).toEqual(["old","current","latest"]);
      }else{
        chatHistoryCursorById.set({[cid]:"cur-1"});
        const request=mode==="stale-page"?older():refresh();
        await seen;
        resetTeamDomainState();
        if(mode!=="stale-space") bumpAuthEpoch();
        chatMessagesById.set({[cid]:[row("new-scope")]});
        release();
        await request;
        expect(ids()).toEqual(["new-scope"]);
      }
    } finally {release();globalThis.fetch=original;resetTeamDomainState();}
  });
}

const fixture="./fixtures/batch8ScrollHarness.tsx";
for (const kind of ["incoming","send"]) {
  test("Team 浮窗与主页面 "+kind,async()=>{
    await using app=await open(fixture,{platform:"linux",width:1440,height:900,colorScheme:"dark"});
    await app.host.send("seedTeamLong",{spaceId:"space-b8",view:"team-3win"});
    await app.waitUntil(()=>app.layout("id:team-chat-row-tm-a-a-6")!==null);
    await app.scroll("id:team-chat-scroll",-900);
    await app.waitUntil(()=>app.layout("id:team-chat-row-tm-a-a-6")?.clipped===true);
    const box=app.layout("id:team-chat-scroll")!;
    const visible=[1,2,3,4,5,6].find(i=>{
      const pos=app.layout("id:team-chat-row-tm-a-a-"+i)!;
      return pos.y>=box.y && pos.y<box.y+box.height;
    });
    if(!visible) throw new Error("缺少可见回复");
    const y=()=>app.layout("id:team-chat-row-tm-a-a-"+visible)!.y;
    const before=y();
    expect(app.layout("id:team-chat-row-tm-a-a-6")!.clipped).toBe(true);
    if(kind==="send"){
      await app.type("id:team-floating-chat-panel-input","window-send-demo");
      await app.press("id:team-floating-chat-panel-send-btn");
      await app.waitUntil(()=>app.texts().some(t=>t.includes("window-send-demo")));
    }else{
      await app.host.send("appendTeamReply",{chatId:"chat-b8-a",id:"review-new",content:"window-incoming-demo"});
      await app.waitUntil(()=>app.texts().some(t=>t.includes("window-incoming-demo")||/\d+\s*(条新消息|new message)/i.test(t)));
    }
    if(Math.abs(y()-before)>2) throw new Error(JSON.stringify({kind,visible,before,after:y(),delta:y()-before}));
  });
}

for(const count of [1,4]){
  test("Solo 读到初始窗口顶部后新增 "+count+" 条回复",async()=>{
    await using app=await open(fixture,{platform:"linux",width:1280,height:820,colorScheme:"dark"});
    await app.host.send("seedSoloLong",{mode:"demo"});
    const rowId="id:solo-user-row-sa-msg-100";
    // Wait until initial follow-tail settles at the bottom before scrolling up to #100.
    await app.waitUntil(
      () =>
        app.layout("id:solo-message-scroll") !== null &&
        app.layout("id:solo-textview-sa-msg-159")?.clipped === false &&
        app.layout(rowId)?.clipped === true,
    );
    await app.scroll("id:solo-message-scroll",-30000);
    await app.waitUntil(()=>{const r=app.layout(rowId);return r!==null&&r.clipped===false;});
    const before=app.layout(rowId)!;
    expect(before.clipped).toBe(false);
    for(let i=0;i<count;i++)
      await app.host.send("appendSoloAssistantTurn",{sessionId:"sess-b8-a",id:"new-"+i,content:"new tail "+i});
    await app.waitUntil(()=>app.texts().some(t=>/\d+\s*(条新消息|new message)/i.test(t)||t.includes("new tail "+(count-1))));
    const after=app.layout(rowId);
    if(!after||Math.abs(after.y-before.y)>2) throw new Error(JSON.stringify({count,before:before.y,after:after?.y??null}));
  });
}
