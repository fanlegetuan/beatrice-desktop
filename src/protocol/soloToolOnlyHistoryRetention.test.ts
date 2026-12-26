/**
 * [INPUT]: 生产 JSONL 解析和历史合并函数
 * [OUTPUT]: 比较重复提问时上一轮普通回复与纯工具回复的保留情况
 * [POS]: 隔离副本 src/protocol，重放旧轮结束后开始新轮的时间顺序
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {expect,test} from "nsh/test";
import {parseTranscriptJsonlToSoloMessages as parse, mergeHydratedHistoryWithLiveMessages as merge} from "../state/app/soloSessionHistory";
import type {SoloMessage} from "../transport/types";

const base=1700000000000;
for(const toolOnly of [false,true]) for(const repeated of [false,true]){
  test("上一轮已结束 "+(toolOnly?"纯工具回复":"文本回复")+" 重复提问="+repeated,()=>{
    const time=(dt:number)=>new Date(base+dt).toISOString();
    const prompt="继续分析";
    const remote=parse([
      {type:"user",uuid:"old-u",timestamp:time(0),message:{content:prompt}},
      {type:"assistant",uuid:"old-a",timestamp:time(1000),message:{content:toolOnly?
        [{type:"tool_use",id:"call-1",name:"Read",input:{file_path:"a.ts"}}]:"已完成分析"}},
      ...(toolOnly?[{type:"user",timestamp:time(1500),message:{content:[
        {type:"tool_result",tool_use_id:"call-1",content:"old-result"}]}}]:[])
    ].map(row=>JSON.stringify(row)).join("\n"),"s");
    expect(remote.length).toBe(2);
    if(toolOnly)expect(remote[1].toolCalls?.[0].output).toBe("old-result");
    const local:SoloMessage[]=[
      {id:"msg-u",role:"user",content:repeated?prompt:"请显示目录",sessionId:"s",createdAt:base+15000},
      {id:"msg-a",role:"assistant",content:"正在查找",streaming:true,sessionId:"s",createdAt:base+15500},
    ];
    const result=merge(remote,local);
    const again=merge(remote,result);
    console.log("TOOL="+JSON.stringify({toolOnly,repeated,deltaMs:local[0].createdAt-remote[1].createdAt,
      ids:result.map(m=>m.id),reload:again.map(m=>m.id),tools:result.flatMap(m=>m.toolCalls??[]).map(c=>c.output)}));
    expect(result.map(m=>m.id)).toEqual([...remote,...local].map(m=>m.id));
    expect(again.map(m=>m.id)).toEqual(result.map(m=>m.id));
  });
}
