/**
 * [INPUT]:  A folder of a digital employee's workspace.
 * [OUTPUT]: One terminal in it, as the employee. It ends when it is closed, when another folder is chosen and when the page is left.
 * [POS]:    `src/features/team/employees/`. Upstream: `EmployeeWorkspaceTab.tsx` (`WorkspaceTerminal`).
 */
import { View, cleanup, signal, untracked, type JSX } from "nsh";
import { Terminal, type TerminalRef } from "nsh/base";
import { tr, trVars } from "../../../i18n";
import { connectionMode } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { accessTo, type TreeFolder } from "../../../state/filesTreeStore";
import { terminalInputFocused } from "../../../state/terminalDockStore";
import { SPACE } from "../../../theme/scale";
import { openNodeTermSession } from "../../../transport/nodeClient";
import { Hint, PillButton, paint } from "../../settings/SettingsKit";
import { terminalFontFamily, terminalFontSize } from "../../settings/settingsAppearanceSoloModel";
import { messageOf } from "../../../utils/errors";

type Shell = Awaited<ReturnType<typeof openNodeTermSession>>;

export function WorkspaceTerminal(props: { folder: TreeFolder }): JSX.Element {
  const folder = untracked(() => props.folder);
  const ended = signal<string | null>(null);
  let screen: TerminalRef | null = null;
  let shell: Shell | null = null;
  let size = { cols: 80, rows: 24 };
  /** Which connection is the present one; an earlier one says nothing any more. */
  let turn = 0;
  let written = "";

  const hangUp = (): void => {
    const last = shell;
    shell = null;
    if (last) void last.close().catch((err) => reportSilentError("team.employee.terminalClose", err));
  };
  const show = (text: string): void => {
    if (screen) screen.write(text);
    else written += text;
  };

  async function connect(): Promise<void> {
    const mine = ++turn;
    const current = () => mine === turn;
    hangUp();
    ended.set(null);
    if (connectionMode() === "demo") {
      show("$ ");
      return;
    }
    const stop = (why: string) => {
      if (!current()) return;
      shell = null;
      ended.set(why);
    };
    const asked = size;
    try {
      const { creds, refresh } = accessTo(folder);
      if (!creds) throw new Error(tr("teamEmployees.workspace.loadFailed"));
      const opened = await openNodeTermSession(
        creds,
        {
          workdir: folder.rootUri,
          ...asked,
          onData: (text) => {
            if (current()) show(text);
          },
          onExit: (code, reason) => stop(reason || trVars("team.emp.ws.terminalEnded", { code })),
          onError: (err) => stop(err.message),
        },
        refresh,
      );
      if (!current()) {
        void opened.close().catch((err) => reportSilentError("team.employee.terminalClose", err));
        return;
      }
      // It may have ended before the connection was handed over.
      if (ended() !== null) return;
      shell = opened;
      if (size !== asked) await opened.resize(size.cols, size.rows);
    } catch (err) {
      reportSilentError("team.employee.terminal", err);
      stop(messageOf(err));
    }
  }

  untracked(() => void connect());
  cleanup(() => {
    turn += 1;
    terminalInputFocused.set(false);
    hangUp();
  });

  return (
    <View testID="team-emp-ws-terminal" style={{ height: 256, flexShrink: 0 }}>
      <Terminal
        testID="team-emp-ws-terminal-view"
        ref={(node) => {
          screen = node;
          if (node && written) {
            node.write(written);
            written = "";
          }
        }}
        fontSize={terminalFontSize()}
        fontFamily={terminalFontFamily() || undefined}
        onFocusIn={() => terminalInputFocused.set(true)}
        onFocusOut={() => terminalInputFocused.set(false)}
        onData={({ data }) => {
          if (shell) void shell.write(data).catch((err) => reportSilentError("team.employee.terminalWrite", err));
          else if (connectionMode() === "demo") show(data === "\r" ? "\r\n$ " : data);
        }}
        onResize={({ cols, rows }) => {
          if (cols <= 0 || rows <= 0) return;
          size = { cols, rows };
          if (shell) void shell.resize(cols, rows).catch((err) => reportSilentError("team.employee.terminalResize", err));
        }}
        style={{ flex: 1 }}
      />
      <If when={ended() !== null}>
        <View
          testID="team-emp-ws-terminal-ended"
          style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["1.5"], borderTopWidth: 1, borderColor: paint.border() }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Hint text={ended() ?? ""} color={paint.warning()} />
          </View>
          <PillButton
            testID="team-emp-ws-terminal-restart-btn"
            size="sm"
            icon="rotate-ccw"
            label={tr("rightSidebar.terminal.restartTab")}
            onPress={() => {
              screen?.reset();
              void connect();
            }}
          />
        </View>
      </If>
    </View>
  );
}
