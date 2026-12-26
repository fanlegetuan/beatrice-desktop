/**
 * [INPUT]: 同目录下 batch8ClipFixture 的三个节点
 * [OUTPUT]: 记录滚动区边界、裁切标志和单精度交集比较
 * [POS]: 隔离副本 scripts。独立诊断 NSH 的裁切判定
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { open, test, expect } from "nsh/test";
test("Windows 原生裁切对照",async()=>{
  await using app=await open("./batch8ClipFixture.tsx",{width:820,height:768,reducedMotion:true});
  await app.wait(180);
  const b=app.layout("id:box")!;
  const f=Math.fround;
  for(const id of ["fraction","integer","cut"]){
    const n=app.layout("id:"+id)!;
    const width=f(Math.min(f(b.x+b.width),f(n.x+n.width))-Math.max(b.x,n.x));
    const height=f(Math.min(f(b.y+b.height),f(n.y+n.height))-Math.max(b.y,n.y));
    const inside=n.x>=b.x && n.y>=b.y && n.x+n.width<=b.x+b.width && n.y+n.height<=b.y+b.height;
    console.log("CONTROL="+JSON.stringify({id,b,n,inside,width,height,changed:width!==n.width||height!==n.height}));
    expect(inside).toBe(id!=="cut");
    if(id!=="fraction")expect(n.clipped).toBe(id==="cut");
  }
});
