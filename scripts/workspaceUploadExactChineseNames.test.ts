/**
 * [INPUT]: 合成文件和导入函数 uploadWorkspaceFile。拦截所有网络请求。
 * [OUTPUT]: 核对两个不同中文名的实际写入目标和模拟盘内容。
 * [POS]: 隔离副本 scripts/。不模拟系统选择器，不访问真实目录和节点。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {expect,test} from "nsh/test";
import {uploadWorkspaceFile} from "../src/transport/nodeM3/workspaceFsApi";

for(const scheme of ["awb","ssh"]) test("同目录中文文件名 "+scheme,async()=>{
  const base="http://127.0.0.1:48212";
  const creds={
    controlPlaneUrl:base,userId:"u-review",username:"review",displayName:"Review",
    nodeId:"test-node",nodeUrl:base,nodeAccessToken:"synthetic",nodeExpiresAt:Date.now()+3600000,
  };
  const original=globalThis.fetch;
  const paths:string[]=[];
  const disk=new Map<string,string>();
  try{
    globalThis.fetch=(async(input:string|URL|Request,init?:RequestInit)=>{
      const u=new URL(input instanceof Request?input.url:String(input));
      if(u.pathname==="/fs/upload"){
        const name=u.searchParams.get("path")!;
        paths.push(name);
        disk.set(name,Array.from(init!.body as Uint8Array).join("-"));
        return new Response("{}",{status:200});
      }
      if(u.pathname==="/rpc"){
        const body=JSON.parse(String(init?.body));
        if(body.method!=="ssh_fs_write_chunk")throw new Error(body.method);
        const name=String(body.params.path);
        paths.push(name);
        disk.set(name,String(body.params.data_b64));
        return new Response(JSON.stringify({jsonrpc:"2.0",id:body.id,result:{ok:true}}),{status:200});
      }
      throw new Error("意外请求 "+u.pathname);
    }) as typeof fetch;
    const names=["甲方.txt","乙方.txt","abc.txt"];
    const root=scheme==="awb"?"awb://review":"ssh://dev-box/srv/review";
    const dir=scheme==="awb"?"docs/":"/srv/review/docs/";
    for(let i=0;i<names.length;i++){
      await uploadWorkspaceFile(creds,root,names[i],new Uint8Array([65+i]),"text/plain",undefined,
        {targetDir:"docs",exactName:true});
    }
    console.log("UPLOAD="+JSON.stringify({scheme,names,paths,stored:Array.from(disk.entries())}));
    expect(paths.length).toBe(3);
    expect(disk.size).toBe(3);
    expect(paths).toEqual(names.map(n=>dir+n));
  }finally{
    globalThis.fetch=original;
  }
});
