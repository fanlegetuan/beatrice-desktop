/**
 * [INPUT]: 第十一批菜单夹具及 Claude Code 计划与权限入口
 * [OUTPUT]: 记录计划开关和权限选择先后操作的可见状态
 * [POS]: 隔离副本 scripts，仅使用本地合成会话
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { describe, expect, open, test } from "nsh/test";

const HARNESS = "../src/protocol/fixtures/batch11MenusHarness.tsx";

type OpenedApp = Awaited<ReturnType<typeof open>>;

interface HarnessSnapshot {
  activeSessionId: string | null;
  activeWorkspaceRoot: string;
  engine: "claude-code" | "codex" | null;
  isDraft: boolean;
  permissionMode: string | null;
  planModeEnabled: boolean;
  goalObjective: string | null;
  composerDraft: string;
  composerInputFocused: boolean;
  composerExtraDirsOpen: boolean;
  rightSidebarOpen: boolean;
  rightSidebarTab: string;
  settingsOpen: boolean;
  settingsTab: string;
  orcaTeamStatus: string | null;
  orcaWorkers: Array<{ id: string; label: string; engine: string; focused: boolean; archived: boolean }>;
  tagCatalogCount: number;
  sessionTags: string[];
  allSessionTagIds: Record<string, string[]>;
  refDirs: string[];
  lastCopiedText: string | null;
}

async function sendCmd(
  app: OpenedApp,
  op: string,
  payload?: Record<string, unknown>,
): Promise<HarnessSnapshot> {
  const prevRaw = app.value("id:b11-probe-out") ?? "";
  let prevSeq = 0;
  if (prevRaw) {
    try {
      prevSeq = (JSON.parse(prevRaw) as { seq?: number }).seq ?? 0;
    } catch {
      prevSeq = 0;
    }
  }
  await app.host.send("cmd", { op, payload });
  await app.waitUntil(
    () => {
      const cur = app.value("id:b11-probe-out") ?? "";
      if (!cur) return false;
      try {
        const parsed = JSON.parse(cur) as { seq: number; tag: string };
        return parsed.seq > prevSeq && parsed.tag === op;
      } catch {
        return false;
      }
    },
    { timeout: 4000 },
  );
  const parsed = JSON.parse(app.value("id:b11-probe-out") ?? "{}") as { data: HarnessSnapshot };
  return parsed.data;
}

async function seedAndSettle(
  app: OpenedApp,
  payload: Record<string, unknown>,
): Promise<HarnessSnapshot> {
  const snap = await sendCmd(app, "seed", payload);
  if (payload.mode === "draft") {
    await app.waitFor("id:solo-home-view");
  } else {
    await app.waitFor("id:solo-msg-user-box-b11-msg-u1");
  }
  await app.wait(80);
  return snap;
}


test("从加号进入计划后切换权限",async()=>{
  await using app=await open(HARNESS,{width:1440,height:900,platform:"windows",locale:"zh-CN"});
  await app.waitFor("id:solo-composer-card");
  await seedAndSettle(app,{mode:"active",engine:"claude-code",workspace:"awb"});
  const report=async(step:string)=>{
    const s=await sendCmd(app,"read-state");
    console.log("PLAN="+JSON.stringify({step,permission:s.permissionMode,plan:s.planModeEnabled,
      indicator:app.shows("id:plan-mode-indicator"),draft:s.composerDraft}));
  };
  await report("start");
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:composer-plus-plan-btn");
  await app.press("id:composer-plus-plan-btn");
  await app.wait(150);
  await report("plus-plan");
  await app.press("id:solo-permission-select");
  await app.waitFor("id:permission-option-default");
  await app.press("id:permission-option-default");
  await app.wait(150);
  await report("select-default");
  await app.press("id:composer-extra-dirs-btn");
  await app.waitFor("id:composer-plus-plan-btn");
  console.log("CHECKED="+app.shows("id:composer-plus-plan-btn-check"));
  await app.keyboard.press("Escape");
},45000);
