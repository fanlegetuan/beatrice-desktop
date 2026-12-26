import { isChinese, zhText } from "../../i18n";

/** "2小时后", "3天前" */
export function relativeTime(iso: string, now = Date.now()): string {
  const minutes = Math.round((Date.parse(iso) - now) / 60_000);
  const ago = Math.abs(minutes);
  const [count, zh, en] = ago < 60 ? [ago, "分钟", "minute"] : ago < 2 * 1440 ? [Math.round(ago / 60), "小时", "hour"] : [Math.round(ago / 1440), "天", "day"];
  if (isChinese()) return zhText(count === 0 ? "刚刚" : `${count}${zh}${minutes > 0 ? "后" : "前"}`);
  const words = `${count} ${en}${count === 1 ? "" : "s"}`;
  return count === 0 ? "just now" : minutes > 0 ? `in ${words}` : `${words} ago`;
}
