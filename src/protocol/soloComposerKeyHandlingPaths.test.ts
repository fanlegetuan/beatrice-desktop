/**
 * [INPUT]: 原有 Solo 测试夹具，采用实际运行目标的默认平台
 * [OUTPUT]: 将输入取消、发送、换行和候选菜单拆开验证，避免首个断言阻断整组
 * [POS]: 隔离副本 src/protocol。本组仅模拟编辑操作
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {test,expect,open} from "nsh/test";
const id="id:solo-composer-input";
for(const which of ["cancel","lines","home","chat","mention","confirm"]){
  test("独立输入路径 "+which,async()=>{
    await using app=await open("./fixtures/batch9ImeComposerHarness.tsx",{width:1120,height:760,colorScheme:"dark"});
    const read=()=>JSON.parse(app.texts().find(s=>s.startsWith('{"b9ImeProbe":true'))!);
    await app.waitFor(id);
    let send="enter";
    let expected="中文";
    if(which==="cancel"){
      await app.compose(id,"zhongwen");await app.compose(id,"");
      await app.waitUntil(()=>!read().composing);
      expect(read().draft).toBe("");
      await app.type(id,expected);
    }else if(which==="lines"){
      expected="甲\n乙\n丙";
      await app.type(id,"甲");await app.keyboard.press("shift+enter");
      await app.type(id,"乙");await app.keyboard.press("alt+enter");await app.type(id,"丙");
    }else if(which==="mention"){
      await app.type(id,"请查看 @app");await app.waitUntil(()=>read().mentionOpen);
      await app.keyboard.press("enter");await app.waitUntil(()=>!read().mentionOpen);
      expect(read().userMessages).toEqual([]);
      expect(read().draft).toContain("@src/app.ts");return;
    }else if(which==="confirm"){
      await app.compose(id,"zhongwen");await app.waitUntil(()=>read().composing);
      await app.keyboard.press("enter");await app.wait(120);
      const v=read();console.log("CONFIRM="+JSON.stringify({composing:v.composing,draft:v.draft,sent:v.userMessages}));
      expect(v.userMessages).toEqual([]);
      if(v.composing)await app.compose(id,"");
      if(!read().draft)await app.type(id,expected);
      else expected=read().draft;
    }else{
      send="mod+enter";
      await app.host.send("seedSolo",{view:which,sendKey:send});
      await app.waitUntil(()=>read().soloView===which&&read().sendKey===send);
      expected="甲\n乙";await app.type(id,"甲");await app.keyboard.press("enter");await app.type(id,"乙");
    }
    await app.wait(100);
    expect(read().draft).toBe(expected);
    expect(read().userMessages).toEqual([]);
    await app.keyboard.press(send);await app.waitUntil(()=>read().userMessages.length===1);
    await app.wait(120);
    expect(read().userMessages).toEqual([expected]);
  },30000);
}
