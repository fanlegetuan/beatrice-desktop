/**
 * [INPUT]: Team 刷新、旧页加载、任务重试和发送动作。HTTP 全部在内存中拦截
 * [OUTPUT]: 复测首页断档与并发刷新后的历史入口、加载状态和失败气泡
 * [POS]: 在隔离副本 src/protocol 内运行。保留既有测试
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import { bumpAuthEpoch } from "../state/authEpoch";
import { chatHistoryCursorById,chatLoadingOlderById,chatMessagesById,refreshActiveChatMessages,
  loadOlderTeamChatMessagesAction,resetTeamDomainState,reloadSpaceIssuesAction,
  sendChatMessageAction,loadRealTeamDomain } from "../state/teamStore";

const c="c-demo";
const creds={controlPlaneUrl:"https://mock.test",nodeId:"n1",nodeUrl:"https://node.test",
  userId:"u1",username:"test",displayName:"test",nodeAccessToken:"mock",nodeExpiresAt:Date.now()+3600000};
const token=async()=>creds;
const ids=()=>chatMessagesById()[c]?.map(m=>m.id)??[];
const older=()=>loadOlderTeamChatMessagesAction({mode:"real",creds,chatId:c});
const refresh=()=>refreshActiveChatMessages(creds,c);
function page(start:number,end:number,next:string|null){
  return {messages:Array.from({length:end-start+1},(_,i)=>({id:"m"+(i+start),chat_id:c,role:"assistant",
    content:"text"+(i+start),created_at:new Date(1700000000000+(i+start)*1000).toISOString()})),
    has_more:Boolean(next),next_cursor:next};
}
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
for(const scenario of ["overlap","gap","normal","issues","domain","fail","fail-issues"]){
  test("Team 补充复核 "+scenario,async()=>{
    const orig=globalThis.fetch;
    let unlock!:()=>void,entered!:()=>void;
    const delay=new Promise<void>(r=>{unlock=r});
    const started=new Promise<void>(r=>{entered=r});
    let newest=0, count=0;
    const pages:string[]=[];
    const gap=scenario==="gap"||scenario==="overlap";
    globalThis.fetch=(async(input:string|URL|Request,init?:RequestInit)=>{
      const url=typeof input==="string"?input:input instanceof URL?input.toString():input.url;
      if(url.includes("/spaces/s1/chats?"))return reply({chats:[{id:c,space_id:"s1",title:"Test",status:"active"}]});
      if(!url.includes("/chats/"+c+"/messages")) return reply({items:[],issues:[],chats:[],employees:[]});
      if(init?.method==="POST"){entered();await delay;return reply({detail:"failed"},500);}
      pages.push(url.split("messages")[1]);
      if(url.includes("before=")){
        count++;
        if(!gap && count===1){entered();await delay;}
        if(url.includes("before=new"))return reply(page(51,100,"old"));
        return reply(page(1,50,null));
      }
      newest++;
      if(newest===1||!gap)return reply(page(51,100,"old"));
      return reply(scenario==="gap"?page(101,150,"new"):page(52,101,"shift"));
    }) as typeof fetch;
    try{
      resetTeamDomainState(); bumpAuthEpoch();
      await loadRealTeamDomain(creds,"s1",token);
      expect(ids().length).toBe(50);
      expect(chatHistoryCursorById()[c]).toBe("old");
      if(gap){
        expect(await older()).toBe(true);
        expect(ids().length).toBe(100);
        expect(chatHistoryCursorById()[c]).toBeNull();
        expect(await refresh()).toBe(true);
        for(let i=0;i<3 && !ids().includes("m1");i++) if(!await older()) break;
        const end=scenario==="gap"?150:101;
        if(ids().length!==end)throw new Error(JSON.stringify({scenario,pages,first:ids()[0],length:ids().length,cursor:chatHistoryCursorById()[c]}));
        expect(ids()).toEqual(Array.from({length:end},(_,i)=>"m"+(i+1)));
      }else if(scenario.startsWith("fail")){
        const result=sendChatMessageAction({creds,mode:"real",chatId:c,spaceId:"s1",content:"unsent",refreshToken:token}).then(()=>false,()=>true);
        await started;
        expect(ids().length).toBe(51);
        if(scenario==="fail-issues")expect(await reloadSpaceIssuesAction(creds,"s1",token,true)).toBe(true);
        unlock(); expect(await result).toBe(true);
        expect(chatMessagesById()[c]?.some(m=>m.content==="unsent")).toBe(false);
      }else{
        const held=older(); await started;
        if(scenario==="issues")expect(await reloadSpaceIssuesAction(creds,"s1",token,true)).toBe(true);
        if(scenario==="domain")await loadRealTeamDomain(creds,"s1",token);
        unlock(); const loaded=await held;
        const busy=Boolean(chatLoadingOlderById()[c]);
        const retried=loaded?false:await older();
        if(busy || (!loaded&&!retried)) throw new Error(JSON.stringify({scenario,busy,loaded,retried,pages,cursor:chatHistoryCursorById()[c]}));
        expect(ids().length).toBe(100);
      }
    }finally{unlock();globalThis.fetch=orig;resetTeamDomainState();}
  });
}
