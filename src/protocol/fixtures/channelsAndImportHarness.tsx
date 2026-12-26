import { host, mount } from "nsh";
import { BeatriceStore } from "beatrice-native";
import { AppShell } from "../../app/AppShell";
import { setNativeStoreForTesting } from "../../state/app/coreSignals";
import { enterDemoMode } from "../../state/app/demoMode";
import {
  activeSpaceId,
  appMode,
  bootstrapApp,
  rightSidebarOpen,
} from "../../state/appStore";
import { setSessionImportBridgeForTesting } from "../../state/sessionImportStore";
import { setDemoTeamChannelsConfig } from "../../state/teamChannelsStore";

bootstrapApp();

const db = BeatriceStore.openPath(":memory:");
setNativeStoreForTesting(db);

setSessionImportBridgeForTesting({
  scan: () => ({
    sources: {
      claudeRoots: ["/mock/.claude/projects"],
      codexHomes: ["/mock/.codex"],
    },
    candidates: [
      {
        key: "claude:c-1",
        source: "claude",
        id: "c-1",
        title: "Refactor Auth Middleware",
        cwd: "/Users/dev/demo-repo",
        updatedAt: new Date(Date.now() - 300_000).toISOString(),
        archived: false,
        sidebarBucket: "project",
        projectDir: "/Users/dev/demo-repo",
        sourceFile: "/mock/.claude/projects/-Users-dev-demo-repo/c-1.jsonl",
      },
      {
        key: "codex:x-1",
        source: "codex",
        id: "x-1",
        title: "Quick regex helper",
        cwd: "",
        updatedAt: new Date(Date.now() - 600_000).toISOString(),
        archived: true,
        sidebarBucket: "dialogue",
        projectDir: null,
        sourceFile: "/mock/.codex/archived_sessions/rollout-2026-12-20T10-00-00-x-1.jsonl",
      },
    ],
    rejected: { codex: 1, claude: 2, existing: 0 },
  }),
  readPayload: (source, sourceFile) => ({
    source,
    sourceFile,
    rawJsonl: '{"type":"user","message":{"content":"Hello"}}\n',
    messages: [
      { role: "user", content: "Refactor auth middleware", createdAt: Date.now() - 2000 },
      { role: "assistant", content: "Done!", createdAt: Date.now() - 1000 },
    ],
  }),
  collectProjectFiles: () => ({
    uploadable: true,
    dirName: "demo-repo",
    files: [],
    skippedCount: 0,
    truncated: false,
  }),
});

enterDemoMode();
rightSidebarOpen.set(false);

host.on("enableChannelsAndEnterTeam", () => {
  setDemoTeamChannelsConfig({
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
  });
  activeSpaceId.set("space-eng");
  appMode.set("team");
});

mount(() => <AppShell />);
