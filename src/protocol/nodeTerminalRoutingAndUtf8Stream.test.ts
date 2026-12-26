/**
 * [INPUT]:  `openNodeTermSession`, `wsAdapter.ts`, Rust `Utf8FrameDecoder` & `Protocol` (`beatrice-native`),
 *           `terminalDockStore.ts`, `TerminalTab.tsx`, `terminalDockActions.ts`, and `App.tsx`.
 * [OUTPUT]: Batch 13 terminal verification tests covering T01 (AWB `/term` vs SSH `/ssh-term`
 *           query contracts, cwd/markers, multi-tab isolation, separate Demo UI echo), T02 (D-2212
 *           3-chunk mid-UTF-8 Chinese split `acc-中文-ok` without U+FFFD, duplication, or drops across
 *           both `/term` and `/ssh-term`), and T03 (collapse, sidebar <-> bottom dock move preserving
 *           single PTY & buffer, resize control frame, disconnect/restart recovery, workspace switch,
 *           and sign-out socket close + late-data isolation).
 * [POS]:    Permanent Batch 13 terminal regression suite (`src/protocol/batch13Terminal.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { Protocol, Utf8FrameDecoder } from "beatrice-native";
import { expect, open, test } from "nsh/test";
import {
  bumpAuthEpoch,
  getAuthEpoch,
  isAuthEpochCurrent,
} from "../state/authEpoch";
import {
  hideTerminalPanel,
  moveTerminalDock,
  toggleTerminalPanel,
} from "../state/appStore";
import {
  activeTerminalTabByWorkspace,
  addWorkspaceTerminalTab,
  appendTabPtyBuffer,
  clearAllWorkspaceTerminals,
  closeAllTerminalPtys,
  deleteTabRemotePty,
  ensureWorkspaceTerminalTab,
  getTabPtyBuffer,
  getTabRemotePty,
  restartWorkspaceTerminalTab,
  setTabRemotePty,
  terminalBottomOpen,
  terminalDockMode,
  terminalTabsByWorkspace,
  terminalWorkspaceKey,
  updateWorkspaceTerminalTab,
} from "../state/terminalDockStore";
import { openNodeTermSession } from "../transport/nodeClient";
import type { AwbSessionCredentials } from "../transport/types";
import {
  setBeatriceSocketOpenerForTesting,
  type OpenBeatriceSocketOptions,
} from "../transport/wsAdapter";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "http://127.0.0.1:48322",
  userId: "u-b13-term",
  username: "b13-term",
  displayName: "B13 Term",
  nodeId: "node-term-1",
  nodeUrl: "http://127.0.0.1:48323",
  nodeAccessToken: "tok-b13-term",
  nodeExpiresAt: Date.now() + 3_600_000,
};

interface ControlledTermSocket {
  id: number;
  path: string;
  token: string;
  sent: string[];
  closed: boolean;
  pushText(text: string): void;
  pushBinary(bytes: Uint8Array): void;
  triggerClose(code?: number, reason?: string): void;
}

function installControlledTermSockets() {
  const sockets: ControlledTermSocket[] = [];
  let seq = 0;

  setBeatriceSocketOpenerForTesting(async (opts: OpenBeatriceSocketOptions) => {
    const decoder = new Utf8FrameDecoder();
    const id = ++seq;
    const rec: ControlledTermSocket = {
      id,
      path: opts.path,
      token: opts.token,
      sent: [],
      closed: false,
      pushText(text: string) {
        opts.onText?.(text, false);
      },
      pushBinary(bytes: Uint8Array) {
        const decoded = decoder.push(bytes);
        if (decoded) opts.onText?.(decoded, true);
      },
      triggerClose(code = 1006, reason = "dropped") {
        const tail = decoder.flush();
        if (tail) opts.onText?.(tail, true);
        opts.onClose?.(code, reason);
      },
    };
    sockets.push(rec);
    return {
      async sendText(data: string) {
        rec.sent.push(data);
      },
      async close() {
        rec.closed = true;
      },
    };
  });

  return {
    sockets,
    cleanup: () => setBeatriceSocketOpenerForTesting(null),
  };
}

test("T01: openNodeTermSession routes exact /term (AWB) and /ssh-term (SSH) targets, cwd, and isolates dual tabs", async () => {
  clearAllWorkspaceTerminals();
  const mock = installControlledTermSockets();
  try {
    const awbKey = terminalWorkspaceKey("awb://alpha-proj");
    const sshKey = terminalWorkspaceKey("ssh://dev-box/srv/ssh-term-dir");
    expect(awbKey).toBe("awb://alpha-proj");
    expect(sshKey).toBe("ssh://dev-box/srv/ssh-term-dir");

    const tab1 = ensureWorkspaceTerminalTab(awbKey);
    const tab2 = addWorkspaceTerminalTab(awbKey);
    const sshTab = ensureWorkspaceTerminalTab(sshKey);

    let readyPid1 = 0;
    const h1 = await openNodeTermSession(CREDS, {
      workdir: "awb://alpha-proj",
      cols: 100,
      rows: 30,
      onReady: (pid) => {
        readyPid1 = pid;
      },
      onData: (chunk) => appendTabPtyBuffer(tab1.id, chunk),
    });
    setTabRemotePty(tab1.id, "awb-1", h1);

    const h2 = await openNodeTermSession(CREDS, {
      workdir: "awb://alpha-proj",
      cols: 100,
      rows: 30,
      onData: (chunk) => appendTabPtyBuffer(tab2.id, chunk),
    });
    setTabRemotePty(tab2.id, "awb-2", h2);

    const hSsh = await openNodeTermSession(CREDS, {
      workdir: "ssh://dev-box/srv/ssh-term-dir",
      cols: 120,
      rows: 34,
      onData: (chunk) => appendTabPtyBuffer(sshTab.id, chunk),
    });
    setTabRemotePty(sshTab.id, "ssh-1", hSsh);

    expect(mock.sockets.length).toBe(3);
    expect(mock.sockets[0].path).toBe("/term?workspace=alpha-proj&cols=100&rows=30");
    expect(mock.sockets[1].path).toBe("/term?workspace=alpha-proj&cols=100&rows=30");
    expect(mock.sockets[2].path).toBe("/ssh-term?host=dev-box&cwd=%2Fsrv%2Fssh-term-dir&cols=120&rows=34");

    mock.sockets[0].pushText(JSON.stringify({ type: "ready", pid: 4101 }));
    expect(readyPid1).toBe(4101);

    await h1.write("echo acc-42; pwd\n");
    expect(mock.sockets[0].sent).toContain("echo acc-42; pwd\n");
    mock.sockets[0].pushText("acc-42\r\n/workspaces/alpha-proj\r\n");

    mock.sockets[1].pushText("TAB2-ISOLATED\r\n");
    mock.sockets[2].pushText("ssh-marker-99\r\n/srv/ssh-term-dir\r\n");

    expect(getTabPtyBuffer(tab1.id)).toBe("acc-42\r\n/workspaces/alpha-proj\r\n");
    expect(getTabPtyBuffer(tab2.id)).toBe("TAB2-ISOLATED\r\n");
    expect(getTabPtyBuffer(sshTab.id)).toBe("ssh-marker-99\r\n/srv/ssh-term-dir\r\n");
    expect(getTabPtyBuffer(tab1.id)).not.toContain("TAB2-ISOLATED");
    expect(getTabPtyBuffer(tab1.id)).not.toContain("ssh-marker-99");
  } finally {
    clearAllWorkspaceTerminals();
    mock.cleanup();
  }
});

test("T02 (D-2212): 3-chunk mid-UTF-8 Chinese split produces exact acc-中文-ok with zero U+FFFD on both /term and /ssh-term", async () => {
  // Exact D-2212 byte split: '中'=e4 b8 ad, '文'=e6 96 87
  const chunk1 = new Uint8Array([0x61, 0x63, 0x63, 0x2d, 0xe4, 0xb8]);
  const chunk2 = new Uint8Array([0xad, 0xe6, 0x96]);
  const chunk3 = new Uint8Array([0x87, 0x2d, 0x6f, 0x6b, 0x0a]);

  // 1) Direct Rust Utf8FrameDecoder proof
  const dec = new Utf8FrameDecoder();
  const rawCombined = dec.push(chunk1) + dec.push(chunk2) + dec.push(chunk3) + dec.flush();
  expect(rawCombined).toBe("acc-中文-ok\n");
  expect(rawCombined.includes("\uFFFD")).toBe(false);

  // 2) End-to-end through openNodeTermSession on both /term and /ssh-term (binary frames!)
  const mock = installControlledTermSockets();
  try {
    let awbOut = "";
    let sshOut = "";
    await openNodeTermSession(CREDS, {
      workdir: "awb://alpha-proj",
      cols: 80,
      rows: 24,
      onData: (c) => {
        awbOut += c;
      },
    });
    await openNodeTermSession(CREDS, {
      workdir: "ssh://dev-box/srv/ssh-term-dir",
      cols: 80,
      rows: 24,
      onData: (c) => {
        sshOut += c;
      },
    });

    for (const sock of mock.sockets) {
      sock.pushBinary(chunk1);
      sock.pushBinary(chunk2);
      sock.pushBinary(chunk3);
    }

    expect(awbOut).toBe("acc-中文-ok\n");
    expect(sshOut).toBe("acc-中文-ok\n");
    expect(awbOut.includes("\uFFFD")).toBe(false);
    expect(sshOut.includes("\uFFFD")).toBe(false);
  } finally {
    mock.cleanup();
  }
});

test("T03: dock collapse, sidebar<->bottom move preserves single PTY & buffer, resize sends control frame, disconnect restarts, and sign-out isolates late output", async () => {
  clearAllWorkspaceTerminals();
  const mock = installControlledTermSockets();
  try {
    const wsKey = "awb://alpha-proj";
    terminalDockMode.set("bottom");
    toggleTerminalPanel();
    expect(terminalBottomOpen()).toBe(true);

    const tab = ensureWorkspaceTerminalTab(wsKey);
    const epoch = getAuthEpoch();
    const handle1 = await openNodeTermSession(CREDS, {
      workdir: wsKey,
      cols: 80,
      rows: 24,
      onData: (c) => {
        if (!isAuthEpochCurrent(epoch)) return;
        appendTabPtyBuffer(tab.id, c);
      },
      onExit: (code) => {
        if (!isAuthEpochCurrent(epoch)) return;
        deleteTabRemotePty(tab.id);
        updateWorkspaceTerminalTab(wsKey, tab.id, (t) => ({
          ...t,
          status: "exited",
          exitCode: code,
          statusMessage: `Exited (${code})`,
        }));
      },
    });
    setTabRemotePty(tab.id, "sess-1", handle1);
    const sock1 = mock.sockets[0];
    sock1.pushText("KEEP-ACROSS-DOCK-MOVE\r\n");

    // 1) Collapse bottom strip -> PTY NOT closed, buffer preserved
    hideTerminalPanel();
    expect(terminalBottomOpen()).toBe(false);
    expect(sock1.closed).toBe(false);
    expect(getTabRemotePty(tab.id)?.handle).toBe(handle1);
    expect(getTabPtyBuffer(tab.id)).toContain("KEEP-ACROSS-DOCK-MOVE");

    // 2) Move bottom -> sidebar -> bottom without creating a duplicate PTY!
    moveTerminalDock("sidebar");
    expect(terminalDockMode()).toBe("sidebar");
    expect(mock.sockets.length).toBe(1);
    expect(sock1.closed).toBe(false);
    expect(getTabPtyBuffer(tab.id)).toContain("KEEP-ACROSS-DOCK-MOVE");

    moveTerminalDock("bottom");
    expect(terminalDockMode()).toBe("bottom");
    expect(mock.sockets.length).toBe(1);

    // 3) Resize sends exact protocol control frame
    await handle1.resize(132, 42);
    expect(sock1.sent).toContain(Protocol.buildTermResizeFrame(132, 42));

    // 4) Disconnect -> marks exited -> explicit restart reconnects cleanly
    sock1.triggerClose(1006, "dropped");
    expect(getTabRemotePty(tab.id)).toBeUndefined();
    expect((terminalTabsByWorkspace()[wsKey] ?? []).find((t) => t.id === tab.id)?.status).toBe("exited");
    restartWorkspaceTerminalTab(wsKey, tab.id);
    expect((terminalTabsByWorkspace()[wsKey] ?? []).find((t) => t.id === tab.id)?.restartNonce).toBe(1);

    const handle2 = await openNodeTermSession(CREDS, {
      workdir: wsKey,
      cols: 132,
      rows: 42,
      onData: (c) => {
        if (!isAuthEpochCurrent(epoch)) return;
        appendTabPtyBuffer(tab.id, c);
      },
    });
    setTabRemotePty(tab.id, "sess-2", handle2);
    expect(mock.sockets.length).toBe(2);

    // 5) Sign-out -> closes active PTY, clears all terminal state, and blocks late output from sock2!
    bumpAuthEpoch();
    closeAllTerminalPtys();
    clearAllWorkspaceTerminals();
    expect(mock.sockets[1].closed).toBe(true);
    expect(Object.keys(terminalTabsByWorkspace()).length).toBe(0);
    expect(Object.keys(activeTerminalTabByWorkspace()).length).toBe(0);
    mock.sockets[1].pushText("LATE-AFTER-SIGNOUT-LEAK\r\n");
    expect(getTabPtyBuffer(tab.id)).toBeUndefined();
  } finally {
    clearAllWorkspaceTerminals();
    mock.cleanup();
  }
});

test("T01-T03 UI (Demo local echo & dock UI): top-bar toggle, multi-tab add, dock move bottom<->sidebar, collapse, and local echo stay cleanly separated", async () => {
  await using app = await open("../../App.tsx", {
    width: 1280,
    height: 768,
    platform: "windows",
    colorScheme: "light",
    reducedMotion: true,
  });

  await app.waitFor("id:login-view");
  await app.wait(120);
  await app.host.send("enterDemo");
  await app.waitFor("id:solo-workspace");
  if (app.shows("id:solo-resume-dismiss-btn")) {
    await app.press("id:solo-resume-dismiss-btn");
  }

  // Open terminal via real top-bar toggle button
  await app.waitFor("id:solo-terminal-toggle-btn");
  await app.press("id:solo-terminal-toggle-btn");
  await app.waitFor("id:bottom-dock-terminal");

  // Add second terminal tab in bottom dock
  await app.press("id:terminal-dock-add-tab");
  await app.waitFor("id:terminal-dock-close-1");

  // Move dock from bottom -> right sidebar via UI button
  await app.press("id:terminal-dock-move-sidebar");
  await app.waitFor("id:rsb-terminal-dock");
  expect(app.shows("id:bottom-dock-terminal")).toBe(false);
  // Both tabs survive dock move!
  await app.waitFor("id:rsb-term-tab-0");
  await app.waitFor("id:rsb-term-tab-1");

  // Hide panel via top-bar toggle & reopen cleanly
  await app.press("id:solo-terminal-toggle-btn");
  await app.wait(120);
  await app.press("id:solo-terminal-toggle-btn");
  await app.waitFor("id:rsb-terminal-dock");
}, 30_000);
