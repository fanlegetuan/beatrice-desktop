/**
 * [INPUT]: 第八批 Solo 生产界面夹具和本地合成数据
 * [OUTPUT]: 比较每次布局完成后同一消息相对视口的偏移量
 * [POS]: 隔离副本 scripts 目录，使用 Windows 原生测试目标
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
import { BATCH8_FIND_NEEDLE } from "../src/protocol/fixtures/batch8Dataset";
test("Windows 视口相对位置", async()=>{
  await using app=await open("../src/protocol/fixtures/batch8ScrollHarness.tsx",{
    width:1280,height:820,colorScheme:"dark",reducedMotion:true,
  });
  const box="id:solo-message-scroll";
  function read(id:string){
    const v=app.layout(box)!;
    const r=app.layout("id:solo-msg-row-sa-msg-"+id)!;
    return {top:v.y,y:r.y,offset:r.y-v.y,height:r.height,clipped:r.clipped};
  }
  await app.host.send("seedSoloLong",{mode:"demo"});
  await app.wait(400);
  for(let i=0;i<2;i++){
    await app.scroll(box,-30000);
    await app.wait(120);
    await app.press("id:solo-load-earlier-messages-btn");
    await app.wait(300);
  }
  await app.scroll(box,app.layout("id:solo-user-row-sa-msg-040")!.y-app.layout(box)!.y-40);
  await app.wait(400);
  const start=read("040");
  await app.host.send("attachDelayedImageSolo",{sessionId:"sess-b8-a",messageId:"sa-msg-031"});
  await app.host.send("toggleSoloWorkGroup",{messageId:"sa-msg-031"});
  await app.wait(800);
  const before=read("040");
  await app.host.send("switchSoloSession",{sessionId:"sess-b8-b"});
  await app.wait(500);
  await app.host.send("switchSoloSession",{sessionId:"sess-b8-a"});
  await app.wait(1200);
  const after=read("040");
  console.log("RETURN_RESULT="+JSON.stringify({start,before,after,delta:after.offset-before.offset}));
  await app.host.send("seedSoloLong",{mode:"demo"});
  await app.wait(500);
  await app.host.send("openSoloFind",{query:BATCH8_FIND_NEEDLE});
  await app.wait(700);
  const found=read("025");
  await app.host.send("closeSoloFind",{});
  await app.wait(1200);
  const closed=read("025");
  console.log("FIND_RESULT="+JSON.stringify({found,closed,delta:closed.offset-found.offset}));
  expect(Math.abs(after.offset-before.offset)).toBeLessThanOrEqual(2);
  expect(Math.abs(closed.offset-found.offset)).toBeLessThanOrEqual(2);
},180000);
