/**
 * [INPUT]:  A queue of messages that wait for an agent, and which of its entries the caller may touch.
 * [OUTPUT]: `queueEditor`: change, withdraw, move and merge them. A message that was taken meanwhile is gone.
 * [POS]:    `src/desktop-tools/`. The queues of the Lead and of its workers are kept differently (`soloInteractionStore`,
 *           `orcaStore`) but follow the same rules.
 */
import { failed, type ToolAnswer } from "../agent/desktop/toolServer";

export interface MessageQueue<T extends { id: string }> {
  read(): readonly T[];
  write(items: T[]): void;
  mine(item: T): boolean;
  withText(item: T, text: string): T;
  /** What a caller reads who touches a message of somebody else. */
  foreign: { code: string; hint: string };
}

export function queueEditor<T extends { id: string }>(queue: MessageQueue<T>) {
  function find(id: string): { item: T; index: number } | ToolAnswer {
    const items = queue.read();
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return failed(`消息 ${id} 不在队列里，可能已被消费或撤回。`, "QUEUED_MESSAGE_NOT_FOUND");
    const item = items[index]!;
    return queue.mine(item) ? { item, index } : failed(queue.foreign.hint, queue.foreign.code);
  }
  const refused = (found: { item: T; index: number } | ToolAnswer): found is ToolAnswer => "content" in found;

  return {
    find,
    refused,
    update(id: string, text: string): ToolAnswer | null {
      const found = find(id);
      if (refused(found)) return found;
      queue.write(queue.read().map((item) => (item.id === id ? queue.withText(item, text) : item)));
      return null;
    },
    cancel(id: string): ToolAnswer | null {
      const found = find(id);
      if (refused(found)) return found;
      queue.write(queue.read().filter((item) => item.id !== id));
      return null;
    },
    /** Where it ended up. */
    move(id: string, position: number): ToolAnswer | number {
      const found = find(id);
      if (refused(found)) return found;
      const rest = queue.read().filter((item) => item.id !== id);
      const at = Math.min(position, rest.length);
      queue.write([...rest.slice(0, at), found.item, ...rest.slice(at)]);
      return at;
    },
    /** The first one keeps its place and its id. */
    merge(ids: readonly string[], text: string): ToolAnswer | null {
      for (const id of ids) {
        const found = find(id);
        if (refused(found)) return found;
      }
      const items = queue.read();
      const at = items.findIndex((item) => item.id === ids[0]);
      if (ids.some((id, step) => items[at + step]?.id !== id)) return failed("队列已变化，或这些消息并不相邻。重新读取队列后再试。", "QUEUE_CHANGED");
      queue.write([...items.slice(0, at), queue.withText(items[at]!, text), ...items.slice(at + ids.length)]);
      return null;
    },
  };
}
