/**
 * [INPUT]: 生产历史合并函数与同一会话的两份模拟记录
 * [OUTPUT]: 验证代码字符串的空格和换行在合并后仍可区分
 * [POS]: 隔离副本 src/protocol。仅测试纯函数
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { test, expect } from "nsh/test";
import { mergeHydratedHistoryWithLiveMessages as merge } from "../state/app/soloSessionHistory";
import type { SoloMessage } from "../transport/types";

function pair(prefix: string, text: string, t: number): SoloMessage[] {
  return [
    { id: prefix + "-u", sessionId: "s", role: "user", content: text, createdAt: t },
    { id: prefix + "-a", sessionId: "s", role: "assistant", content: "已执行", createdAt: t + 1000 },
  ];
}

const original = "print('a  b')";
for (const [name, local, count] of [
  ["同一轮且时钟有偏差", original, 2],
  ["另一个字符串", "print('abc')", 4],
  ["字符串内部少一个空格", "print('a b')", 4],
  ["字符串内部换行", "print('''a\nb''')", 4],
] as const) {
  test("历史对齐 " + name, () => {
    const remote = name === "字符串内部换行" ? "print('''a b''')" : original;
    const result = merge(pair("hist", remote, 1700000000000), pair("msg", local, 1700086400000));
    console.log("HISTORY=" + JSON.stringify({ name, remote, local, count, actual: result.map(m=>m.content) }));
    expect(result.map(m=>m.content)).toEqual(count === 2
      ? [local, "已执行"]
      : [remote, "已执行", local, "已执行"]);
  });
}
