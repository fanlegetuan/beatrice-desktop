/**
 * [INPUT]:  The user's own MCP servers (settings, "tools").
 * [OUTPUT]: The set `beatrice_mcp`: look at them, add, change and remove them. Tokens are not shown.
 * [POS]:    `src/desktop-tools/`. Upstream: `lizi-mcps/src/beatrice_mcpMcpServer.ts`. A server that is a program runs on
 *           the user's computer, so the permission mode of the conversation decides about adding one.
 */
import type { ToolProvider } from "../agent/desktop/providers";
import { done, failed, type ToolAnswer } from "../agent/desktop/toolServer";
import { hasSameHttpOrigin } from "../agent/desktop/customMcpWire";
import type { CustomMcpServerConfig } from "../state/settingsP1Store";
import { desktopToolsHost } from "./hostBridge";
import { customMcpDefinitions } from "./definitions/customMcp";
import { toolSet } from "./toolSet";

const SAVED = "已保存。新建或重启的 Agent 会话使用新配置。";

const shown = ({ id, name, transport, enabled, url, headers, command, args, env, bearerToken }: CustomMcpServerConfig) => ({
  id,
  name,
  transport,
  enabled,
  ...(transport === "stdio" ? { command, args: args ?? [], env: env ?? {} } : { url, headers: headers ?? {}, ...(bearerToken ? { has_token: true } : {}) }),
});

function save(input: Record<string, unknown>, existing?: CustomMcpServerConfig): ToolAnswer {
  const config = input as { id: string; name: string; transport: "http" | "sse" | "stdio"; url?: string; headers?: Record<string, string>; command?: string; args?: string[]; env?: Record<string, string> };
  const canKeepToken = Boolean(
    existing?.bearerToken &&
      (config.transport === "http" || config.transport === "sse") &&
      existing.transport === config.transport &&
      hasSameHttpOrigin(existing.url, config.url),
  );
  const tokenCleared = Boolean(existing?.bearerToken && !canKeepToken);
  const saved = desktopToolsHost().saveCustomMcpServer(
    { ...config, name: config.name.trim() || config.id, ...(canKeepToken ? { bearerToken: existing!.bearerToken } : {}) },
    existing?.id ?? undefined,
  );
  if (!saved.ok) return failed(saved.error, "INVALID_PARAMS");
  const tokenNote = tokenCleared ? " 目标地址来源或传输类型已变更，原有 Token 已自动清除，请在设置中重新填写。" : "";
  return done({
    ...shown(saved.item),
    ...(tokenCleared ? { token_cleared: true } : {}),
    note: SAVED + (saved.item.transport === "sse" ? " SSE 配置仅 Claude 可用，Codex 不支持。" : "") + tokenNote,
  });
}

export const customMcpTools: ToolProvider = {
  name: "beatrice_mcp",
  offer: () => ({}),
  open: () => {
    const { customMcpServers, removeCustomMcpServer } = desktopToolsHost();
    // An id may be known with the prefix all of them carry here, or without.
    const find = (id: unknown) => customMcpServers().find((server) => server.id === id || server.id === `custom_${String(id)}`);
    return toolSet(customMcpDefinitions, {
      list_custom_mcp: () => done({ servers: customMcpServers().map(shown) }),
      add_custom_mcp: (input) => (find(input.id) ? failed(`id "${String(input.id)}" 已存在。换一个 id,或用 update_custom_mcp 修改现有配置。`, "ALREADY_EXISTS") : save(input)),
      update_custom_mcp(input) {
        const existing = find(input.id);
        return existing ? save(input, existing) : failed(`id "${String(input.id)}" 不存在,无法更新。用 list_custom_mcp 查看当前已保存的配置。`, "NOT_FOUND");
      },
      remove_custom_mcp(input) {
        const existing = find(input.id);
        if (existing) removeCustomMcpServer(existing.id);
        return done({ id: input.id, removed: true, note: SAVED });
      },
    });
  },
};
