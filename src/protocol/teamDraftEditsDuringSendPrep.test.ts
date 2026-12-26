/**
 * [INPUT]: 延迟创建或落盘的 Team 主窗夹具
 * [OUTPUT]: 比较消息请求发出前的用户编辑、可见值和重载值
 * [POS]: 隔离副本 src/protocol
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";

const PAGE_INPUT = "id:team-chat-input";
const PAGE_SEND = "id:team-chat-send-btn";

interface SuppDraftProbe {
  b9SuppDraftProbe: true; blockedAt:string;
  userId: string | null;
  activeChatId: string;
  savedA: string | null;
  savedAPendingReqId: string | null;
  savedB: string | null;
  savedNew: string | null;
  savedCur: string | null;
  savedCurPendingReqId: string | null;
  posts: Array<{ idx: number; chatId: string; content: string; requestId: string | null }>;
  previewA: string | null;
  previewCur: string | null;
  reloadSeq: number;
  reloadedDrafts: Record<string, { content: string; pendingRequestId: string | null }>;
}

function readProbe(app: Awaited<ReturnType<typeof open>>): SuppDraftProbe {
  const txt = app.texts().find((s) => s.startsWith('{"b9SuppDraftProbe":true'));
  if (!txt) throw new Error("b9SuppDraftProbe missing");
  return JSON.parse(txt) as SuppDraftProbe;
}

async function flushAndReload(app: Awaited<ReturnType<typeof open>>): Promise<SuppDraftProbe> {
  const prev = readProbe(app).reloadSeq;
  await app.host.send("reloadStorage", {});
  await app.waitUntil(() => readProbe(app).reloadSeq > prev);
  return readProbe(app);
}


for (const stage of ["write","create"]) for(const edit of [false,true]) {
  test("发送准备期间输入 "+stage+" "+edit,async()=>{
    await using app=await open("./fixtures/batch9GapHarness.tsx",{width:1720,height:860,colorScheme:"dark"});
    await app.waitFor(PAGE_INPUT);
    if(stage==="create"){
      await app.host.send("seed",{startAsNewChat:true});
      await app.waitUntil(()=>readProbe(app).activeChatId==="");
    }
    await app.type(PAGE_INPUT,"first");
    await app.waitUntil(()=>readProbe(app).savedCur==="first");
    if(stage==="write") await app.host.send("delayWrite",{});
    await app.press(PAGE_SEND);
    await app.waitUntil(()=>readProbe(app).blockedAt===stage);
    expect(readProbe(app).posts.length).toBe(0);
    if(edit){
      await app.clear(PAGE_INPUT);
      await app.type(PAGE_INPUT,"next");
      await app.waitUntil(()=>readProbe(app).savedCur==="next");
    }
    const before=app.value(PAGE_INPUT);
    await app.host.send("release",{});
    await app.waitUntil(()=>readProbe(app).posts.length===1);
    await app.host.send("resolvePost",{idx:0,status:200,replyContent:"done"});
    await app.waitUntil(()=>readProbe(app).previewCur==="done");
    await app.wait(320);
    const visible=app.value(PAGE_INPUT);
    const r=await flushAndReload(app);
    console.log("GAP="+JSON.stringify({stage,edit,before,visible,sent:r.posts[0].content,active:r.activeChatId,saved:r.savedCur,orphan:r.savedNew,reload:r.reloadedDrafts}));
    expect(r.posts[0].content).toBe("first");
    expect(visible).toBe(edit?"next":"");
    expect(r.savedCur).toBe(edit?"next":null);
    expect(r.savedNew).toBeNull();
  },20000);
}
