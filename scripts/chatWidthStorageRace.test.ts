/**
 * [INPUT]: NSH Storage 接口与聊天宽度偏好仓库
 * [OUTPUT]: 在内存中延迟读写，比较切号前后的模式和宽度
 * [POS]: 隔离副本 scripts 目录，不读写真实账号
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { test, expect } from "nsh/test";
import { Storage } from "nsh";
import * as prefs from "../src/state/chatLayoutPreferenceStore";
import { scopedStorageKey } from "../src/state/persistence";

function gate() {
  let release!: () => void;
  const ready = new Promise<void>(resolve => {release=resolve;});
  return {ready,release};
}
for (const kind of ["control", "blocked-write", "blocked-read"]) {
  test("宽度偏好 "+kind, async()=>{
    const a = "review-a", b = "review-b";
    const key = scopedStorageKey(prefs.CHAT_LAYOUT_WIDTH_SUFFIX, a)!;
    const values = new Map<string,string>();
    const {getItem, setItem, removeItem} = Storage;
    const blocked = gate(), unblock = gate();
    const reset = prefs.resetChatLayoutPrefsState;
    const load = prefs.loadChatLayoutPrefsFromStorage;
    const flush = prefs.flushChatLayoutWritesForTests;
    const current = ()=>[prefs.chatLayoutMode(),prefs.chatLayoutSavedWidthPercent()];
    try {
      Storage.getItem = async (k:string)=>{
        const val = values.get(k) ?? null;
        if (kind==="blocked-read" && k===key) {blocked.release();await unblock.ready;}
        return val;
      };
      Storage.setItem = async (k:string,v:string)=>{
        if (kind==="blocked-write" && v==="wide") {blocked.release();await unblock.ready;}
        values.set(k,v);
      };
      Storage.removeItem = async (k:string)=>{values.delete(k);};
      reset();
      if (kind==="blocked-read") {
        values.set(key,"60");
        const loading = load(a);
        await blocked.ready;
        prefs.setChatLayoutWidthPref(90,a);
        await flush();
        unblock.release();
        await loading;
        console.log("READ="+JSON.stringify({kind,storage:values.get(key),ui:current()}));
        expect(prefs.chatLayoutSavedWidthPercent()).toBe(90);
      } else {
        await load(a);
        prefs.setChatLayoutModePref("wide",a);
        if (kind==="blocked-write") await blocked.ready;
        prefs.setChatLayoutWidthPref(90,a);
        const submitted=current();
        if (kind==="control") await flush();
        reset();await load(b);
        const other=current();
        unblock.release();await flush();
        reset();await load(a);
        console.log("WRITE="+JSON.stringify({kind,submitted,other,restored:current()}));
        expect(other[1]).toBe(75);
        expect(prefs.chatLayoutSavedWidthPercent()).toBe(90);
      }
    } finally {
      unblock.release();await flush();reset();
      Storage.getItem=getItem;Storage.setItem=setItem;Storage.removeItem=removeItem;
    }
  },8000);
}
