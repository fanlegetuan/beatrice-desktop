/**
 * [INPUT] `channelsApi`, `teamChannelsStore`, `workspaceFsApi` (`buildServerTranscriptPath`, `operatorPutFile`), `sessionImportStore`, full `<App />`
 * [OUTPUT] Wire contract & UI parity tests for ADR-0043 Team Channels, Electron/Help-Manual Space Settings terminology, and App Settings Local Session Import
 * [POS] `src/protocol/` — regression gate enforcing exact wire contracts and Electron + Help Manual alignment
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
import {
  connectEmployeeChannel,
  disconnectChannelInstallation,
  fetchChannelGroups,
  fetchEmployeeChannels,
  fetchSpaceChannels,
  fetchTeamChannelsConfig,
  forgetChannelGroup,
} from "../transport/teamClient";
import { buildServerTranscriptPath, operatorPutFile } from "../transport/nodeM3/workspaceFsApi";
import type { AwbSessionCredentials } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.example.test",
  nodeId: "node-1",
  nodeUrl: "https://node.example.test",
  nodeAccessToken: "tok-test",
  nodeExpiresAt: Date.now() + 3_600_000,
  userId: "u-1",
  username: "alice",
  displayName: "Alice",
};

test("ADR-0043 Team Channels REST wire contracts match Electron channels/model.ts & pageQueries.ts", async () => {
  const calls: Array<{ method: string; url: string; body: string | null }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : null;
    calls.push({ method, url, body });

    if (url.endsWith("/team/v1/channels/config")) {
      return new Response(
        JSON.stringify({
          enabled: true,
          types: [
            {
              type: "feishu",
              fields: [
                { key: "app_key", secret: false, min_len: 1 },
                { key: "app_secret", secret: true, min_len: 1 },
              ],
              callback_url: "",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("/team/v1/spaces/sp-1/channels")) {
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (method === "GET" && url.includes("/team/v1/employees/emp-1/channels")) {
      return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (method === "POST" && url.includes("/team/v1/employees/emp-1/channels")) {
      return new Response(
        JSON.stringify({
          id: "inst-1",
          space_id: "sp-1",
          employee_id: "emp-1",
          channel_type: "feishu",
          config: { app_key: "cli_abc123" },
          bot_name: "",
          bot_identity_issue: "",
          bound_user_ids: [],
          groups: [],
          installer_id: "u-1",
          created_at: "2026-12-21T00:00:00Z",
          connection: { state: "connected", error: "" },
          can_manage: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (method === "GET" && url.includes("/team/v1/channels/inst-1/groups")) {
      return new Response(
        JSON.stringify({
          groups: [{ conversation_id: "cid-1", title: "研发群", last_active_at: "2026-12-21T00:00:00Z", mention_count: 3 }],
          inactive_count: 1,
          next_offset: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const cfg = await fetchTeamChannelsConfig(MOCK_CREDS);
    expect(cfg.enabled).toBe(true);
    expect(cfg.types.length).toBe(1);
    expect(cfg.types[0].type).toBe("feishu");

    const spaceList = await fetchSpaceChannels(MOCK_CREDS, "sp-1");
    expect(spaceList).toEqual([]);

    const empList = await fetchEmployeeChannels(MOCK_CREDS, "emp-1");
    expect(empList).toEqual([]);

    const created = await connectEmployeeChannel(MOCK_CREDS, "emp-1", "feishu", {
      app_key: "cli_abc123",
      app_secret: "sec_xyz",
    });
    expect(created.id).toBe("inst-1");
    expect(created.channel_type).toBe("feishu");

    const groups = await fetchChannelGroups(MOCK_CREDS, "inst-1");
    expect(groups.groups.length).toBe(1);
    expect(groups.inactive_count).toBe(1);

    await fetchChannelGroups(MOCK_CREDS, "inst-1", { activity: "inactive", limit: 20, offset: 0 });
    await forgetChannelGroup(MOCK_CREDS, "inst-1", "cid-1");
    await disconnectChannelInstallation(MOCK_CREDS, "inst-1");

    expect(calls[0]).toEqual({ method: "GET", url: "https://cp.example.test/team/v1/channels/config", body: null });
    expect(calls[1].url).toBe("https://cp.example.test/team/v1/spaces/sp-1/channels");
    expect(calls[2].url).toBe("https://cp.example.test/team/v1/employees/emp-1/channels");
    expect(calls[3].method).toBe("POST");
    expect(calls[3].url).toBe("https://cp.example.test/team/v1/employees/emp-1/channels");
    expect(JSON.parse(calls[3].body!)).toEqual({
      channel_type: "feishu",
      config: { app_key: "cli_abc123", app_secret: "sec_xyz" },
    });
    expect(calls[4].url).toBe("https://cp.example.test/team/v1/channels/inst-1/groups");
    expect(calls[5].url).toBe("https://cp.example.test/team/v1/channels/inst-1/groups?activity=inactive&limit=20&offset=0");
    expect(calls[6]).toEqual({
      method: "DELETE",
      url: "https://cp.example.test/team/v1/channels/inst-1/groups/cid-1",
      body: null,
    });
    expect(calls[7]).toEqual({
      method: "DELETE",
      url: "https://cp.example.test/team/v1/channels/inst-1",
      body: null,
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Session Import serverTranscriptPath & /fs/operator/put wire contract match Electron importedSessionResume.ts", async () => {
  const threadId = "01a123b1-4dfb-7130-bcea-0f5efa76f8ee";
  expect(
    buildServerTranscriptPath({
      engine: "codex",
      personalRoot: "/data/operators/alice",
      workspacePath: "/data/operators/alice/workspaces/demo",
      nativeId: threadId,
      localPath: `C:\\Users\\a\\.codex\\sessions\\2026\\09\\10\\rollout-2026-09-10T10-00-00-${threadId}.jsonl`,
    }),
  ).toBe(
    `/data/operators/alice/home/.xdt-server/v1/codex-home/sessions/2026/09/10/rollout-2026-09-10T10-00-00-${threadId}.jsonl`,
  );

  expect(
    buildServerTranscriptPath({
      engine: "claude",
      personalRoot: "/data/operators/alice",
      workspacePath: "/data/operators/alice/workspaces/my_proj.v2",
      nativeId: "abc-123",
      localPath: "/home/a/.claude/projects/-home-a-proj/abc-123.jsonl",
    }),
  ).toBe(
    "/data/operators/alice/home/.xdt-server/v1/claude-home/projects/-data-operators-alice-workspaces-my-proj-v2/abc-123.jsonl",
  );

  const calls: Array<{ method: string; url: string }> = [];
  const origFetch = globalThis.fetch;
  let step = 0;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    calls.push({ method: (init?.method ?? "GET").toUpperCase(), url: String(input) });
    step += 1;
    if (step === 1) {
      return new Response(JSON.stringify({ result: { path: "/p", size: 4, written: true } }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: "fs_exists", error: "already exists" }), { status: 409 });
  }) as typeof fetch;

  try {
    const first = await operatorPutFile(MOCK_CREDS, "/data/a.jsonl", new Uint8Array([1, 2, 3, 4]), false);
    expect(first.written).toBe(true);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://node.example.test/fs/operator/put?path=%2Fdata%2Fa.jsonl&overwrite=false");

    const existing = await operatorPutFile(MOCK_CREDS, "/data/a.jsonl", new Uint8Array([1, 2, 3, 4]), false);
    expect(existing.written).toBe(false);
    expect(existing.alreadyExists).toBe(true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UI Parity: Electron + Help Manual Space Settings names, Team 消息渠道 & Employee 集成 connect/disconnect, and App Settings 任务导入", async () => {
  await using app = await open("./fixtures/channelsAndImportHarness.tsx", {
    width: 1440,
    height: 900,
    platform: "windows",
  });

  // 1. App Settings -> 任务导入: scan, filter, group expand, select, import
  await app.waitFor("id:solo-workspace");
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-dialog");
  expect(app.shows("id:settings-tab-import")).toBe(true);
  await app.press("id:settings-tab-import");
  await app.waitFor("id:settings-import-panel");
  expect(app.texts().join("\n")).toContain("本地任务导入");

  await app.press("id:import-group-toggle-demo-repo");
  await app.waitFor("id:import-row-claude-c-1");
  await app.press("id:import-row-claude-c-1");
  await app.press("id:settings-import-submit-btn");
  await app.waitUntil(() => !app.shows("id:import-row-claude-c-1"), { timeout: 3000 });
  await app.press("id:settings-close-btn");

  // 2. Switch to Team mode -> verify exact Help Manual Team Space Settings labels & 消息渠道 when enabled
  await app.host.send("enableChannelsAndEnterTeam", {});
  await app.waitFor("id:team-workspace");
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-team-space-nav");

  const settingsText = app.texts().join("\n");
  for (const label of [
    "空间信息",
    "成员",
    "团队模板",
    "状态与工作流",
    "唤醒",
    "标签",
    "属性",
    "快捷操作",
    "偏好设置",
    "通知",
    "代码",
    "MCP 服务器",
    "消息渠道",
    "团队空间「Beatrice 核心研发」",
  ]) {
    expect(settingsText).toContain(label);
  }

  // Open 消息渠道 tab -> verify Feishu empty state matching Electron screenshot
  await app.press("id:settings-team-tab-channels");
  await app.waitFor("id:team-settings-channels-tab");
  expect(app.shows("id:team-channels-platform-feishu")).toBe(true);
  expect(app.texts().join("\n")).toContain("要连接新的机器人，到数字员工详情的「能力 → 集成」里操作。");
  expect(app.texts().join("\n")).toContain("还没有数字员工连接飞书");
  await app.press("id:settings-close-btn");

  // 3. Employee Detail -> 能力 → 集成 -> connect Feishu bot -> verify reflected in Space Settings 消息渠道
  await app.press("id:team-nav-employees");
  await app.waitFor("id:team-emp-manage-emp-amadeus");
  await app.press("id:team-emp-manage-emp-amadeus");
  await app.waitFor("id:team-emp-sec-capabilities");
  await app.press("id:team-emp-sec-capabilities");
  await app.waitFor("id:team-emp-sub-integrations");
  await app.press("id:team-emp-sub-integrations");
  await app.waitFor("id:channel-feishu");
  await app.press("id:emp-channel-connect-feishu");
  await app.waitFor("id:connect-channel-dialog");
  await app.type("id:connect-channel-field-app_key", "cli_test_feishu");
  await app.type("id:connect-channel-field-app_secret", "sec_test_feishu");
  await app.press("id:connect-channel-submit-btn");
  await app.waitUntil(() => !app.shows("id:connect-channel-dialog"), { timeout: 3000 });
  expect(app.shows("id:emp-channel-disconnect-feishu")).toBe(true);

  // Return to Space Settings -> 消息渠道 -> connected employee row appears!
  await app.press("id:open-settings-btn");
  await app.waitFor("id:settings-team-tab-channels");
  await app.press("id:settings-team-tab-channels");
  await app.waitFor("id:team-settings-channels-tab");
  expect(app.shows("id:team-channels-empty")).toBe(false);
  expect(app.texts().join("\n")).toContain("cli_test_feishu");
});
