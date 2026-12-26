/**
 * [INPUT]: 账号级偏好存储、任务标签存储及内存 Storage 替身
 * [OUTPUT]: 复查旧版全局键归属和空标签列表的重载结果
 * [POS]: 隔离副本 scripts，不访问真实数据
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {Storage} from "nsh";
import {test,expect} from "nsh/test";
import * as pref from "../src/state/chatLayoutPreferenceStore";
import * as tags from "../src/state/taskTagsStore";
import {setActivePersistenceOwner,getActivePersistenceOwner,scopedStorageKey} from "../src/state/persistence";
for(const kind of ["legacy-serial","legacy-overlap","empty-tags"]){
  test(kind,async()=>{
    const orig={getItem:Storage.getItem,setItem:Storage.setItem,removeItem:Storage.removeItem};
    const user=getActivePersistenceOwner(),a="review-a",b="review-b";
    const data=new Map<string,string>();
    const key=(id:string)=>scopedStorageKey(pref.CHAT_LAYOUT_MODE_SUFFIX,id)!;
    let release!:()=>void,begin!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const started=new Promise<void>(resolve=>{begin=resolve;});
    try{
      Storage.getItem=async(k:string)=>data.get(k)??null;
      Storage.removeItem=async(k:string)=>{data.delete(k);};
      Storage.setItem=async(k:string,v:string)=>{
        if(k===key(a)&&kind==="legacy-overlap"){begin();await gate;}
        data.set(k,v);
      };
      setActivePersistenceOwner(a);
      if(kind==="empty-tags"){
        tags.resetTaskTagsState();
        for(const t of tags.taskTags()) tags.deleteTaskTag(t.id);
        const before=tags.taskTags().length;
        const saved=JSON.parse(data.get(scopedStorageKey("taskTags.v1",a)!)!).tags.length;
        await tags.hydrateTaskTags(a);
        console.log("TAGS="+JSON.stringify({before,saved,reloaded:tags.taskTags().map(t=>t.name)}));
        expect(tags.taskTags().length).toBe(0);
        return;
      }
      data.set(pref.LEGACY_CHAT_LAYOUT_MODE_SUFFIX,"wide");
      pref.resetChatLayoutPrefsState();
      await pref.loadChatLayoutPrefsFromStorage(a);
      if(kind==="legacy-overlap") await started;
      else await pref.flushChatLayoutWritesForTests();
      pref.resetChatLayoutPrefsState();
      setActivePersistenceOwner(b);
      await pref.loadChatLayoutPrefsFromStorage(b);
      const ui=pref.chatLayoutMode();
      release();
      await pref.flushChatLayoutWritesForTests();
      console.log("LEGACY="+JSON.stringify({kind,ui,a:data.get(key(a)),b:data.get(key(b))??null}));
      expect(data.get(key(a))).toBe("wide");
      expect(ui).toBe("standard");
      expect(data.has(key(b))).toBe(false);
    }finally{
      release();await pref.flushChatLayoutWritesForTests();
      pref.resetChatLayoutPrefsState();tags.resetTaskTagsState();
      setActivePersistenceOwner(user);
      Storage.getItem=orig.getItem;Storage.setItem=orig.setItem;Storage.removeItem=orig.removeItem;
    }
  },8000);
}
