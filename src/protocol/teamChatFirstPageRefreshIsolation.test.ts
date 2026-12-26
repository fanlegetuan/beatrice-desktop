/**
 * [INPUT]: Team 普通刷新、重置和登录代次
 * [OUTPUT]: 检查跨账号不同聊天 ID、同对话乱序及正常顺序
 * [POS]: 在隔离副本 src/protocol 内通过延迟模拟响应复现
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect,test } from "nsh/test";
import { refreshActiveChatMessages,chatMessagesById,resetTeamDomainState } from "../state/teamStore";
import { bumpAuthEpoch } from "../state/authEpoch";

for(const mode of ["ordered","reversed","account-change"]){
  test("Team 首页刷新 "+mode,async()=>{
    const original=globalThis.fetch;
    const creds={controlPlaneUrl:"https://mock.test",nodeId:"node-test",nodeUrl:"https://node.test",
      nodeAccessToken:"demo",nodeExpiresAt:Date.now()+3600000,userId:"u-a",username:"user-a",displayName:"A"};
    let release!:()=>void, announce!:()=>void;
    const gate=new Promise<void>(r=>{release=r});
    const started=new Promise<void>(r=>{announce=r});
    let n=0;
    globalThis.fetch=(async()=>{
      const first=++n===1;
      if(first){announce();await gate;}
      const id=first?"old":"new";
      return new Response(JSON.stringify({messages:[{id,role:"assistant",content:id,
        created_at:"2026-12-18T01:00:00Z"}],has_more:false,next_cursor:null}),
        {status:200,headers:{"content-type":"application/json"}});
    }) as typeof fetch;
    resetTeamDomainState();bumpAuthEpoch();
    try{
      const late=refreshActiveChatMessages(creds,"a-chat");
      await started;
      if(mode==="ordered"){release();await late;}
      const change=mode==="account-change";
      if(change){resetTeamDomainState();bumpAuthEpoch();}
      const id=change?"b-chat":"a-chat";
      await refreshActiveChatMessages(change?{...creds,userId:"u-b",username:"user-b",displayName:"B"}:creds,id);
      release();
      await late;
      const map=chatMessagesById();
      const rows=Object.keys(map).map(key=>[key,map[key].map(m=>m.id)]);
      expect(rows).toEqual([[id,["new"]]]);
    }finally{release();globalThis.fetch=original;resetTeamDomainState();}
  });
}
