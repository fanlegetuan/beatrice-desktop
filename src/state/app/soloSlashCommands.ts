/**
 * [INPUT]:  Client-side Solo slash commands (`/clear`, `/issue`, `/ask`, `/todos`, `/plan`, `/savepoint`, `/goal`, `/help`, `/cost`, `/context`, `/pwd`, `/status`, `/compact`, plus registered task commands).
 * [OUTPUT]: `tryHandleSoloSlashCommand` returning true when a slash command was handled locally or dispatched via `compact` / sub-send.
 * [POS]:    `src/state/app/`. See `src/state/app/AGENTS.md`.
 */
import {
  closeLiveAgent,
  dispatchRealAgentTurn,
  getLiveContextUsage,
  hasLiveAgentRuntime,
} from "../../agent/agentManager";
import { totalUsageTokens } from "../../agent/usage/turnUsage";
import { customMcpServers } from "../settingsP1Store";
import {
  applySessionTodoUpdate,
  openNewGoalDialog,
  sealSessionTodos,
  setPendingAsk,
  setPendingPlan,
} from "../soloInteractionStore";
import {
  appendReferenceDirsToSystemPrompt,
  personalSkills,
  pluginsByEngine,
  referenceDirsByWorkspace,
  userSystemPrompt,
} from "../m3Store";
import { resolveModelUnavailableReason } from "../models/chatErrorsModel";
import { invalidateSessionHistoryHydration } from "./soloSessionHistory";
import {
  describeCommand,
  getAgentBuiltinCommandNames,
  getDesktopCommandNames,
} from "../models/appCommands";
import {
  buildLocalContextUsageEstimate,
  isContextUsageData,
  normalizeClaudeContextUsage,
  type HelpCommandItem,
} from "../models/chatContextUsageModel";
import { setLiveSessionError } from "../chatBannersStore";
import { taskCommand } from "../taskCommandRegistry";
import { clearSessionComposerDraft, draftOfTask } from "../composerDraftStore";
import { tr, trVars } from "../../i18n";
import { showToast } from "../../utils/toast";
import type { ComposerAttachment, SoloSessionItem, SoloWorkspaceItem } from "../../transport/types";
import {
  capabilitiesByEngine,
  connectionMode,
  credentials,
  getAuthEpoch,
  isAuthEpochCurrent,
  messagesBySession,
  refreshCurrentCredentials,
  sessionWorkdir,
  sessions,
  syncRealPersistence,
} from "./coreSignals";
import { captureActiveSavepoint, setSessionGoal, toggleSessionPlanMode } from "./workspaceActions";
import { soloRuntimePrefs } from "./soloLaunchSettings";
import { ensureModelCatalog, modelOfSession, serverModelIds, serverModelWindows } from "../modelCatalogStore";
import { messageOf } from "../../utils/errors";
import {
  activeTurnBySession,
  appendMessage,
  compactTurnSessions,
  isSessionActivelyStreaming,
  ownsSessionOutput,
  patchMessage,
  setActiveTurn,
  setSessionStreamingFlag,
  soloTurnState,
  type SoloSendOptions,
} from "./soloTurnStreamState";
import { applyRealAgentEvent, type SoloTurnEventHooks } from "./soloTurnEventApplier";

export interface SoloSlashCommandContext {
  rawText: string;
  sess: SoloSessionItem;
  ws: SoloWorkspaceItem;
  atts: readonly ComposerAttachment[];
  opts?: SoloSendOptions;
  eventHooks: SoloTurnEventHooks;
  dispatchSend: (text: string, opts: SoloSendOptions) => Promise<void>;
}

/**
 * Handles client-side slash commands before dispatching raw user text to the model.
 * Returns `false` synchronously when unmatched (preserving zero-microtask synchronous send timing),
 * `true` when handled synchronously, or a `Promise<void>` for async commands (`/issue`, `/plan <rest>`, `/savepoint`, `/compact`).
 */
export function tryHandleSoloSlashCommand(ctx: SoloSlashCommandContext): boolean | Promise<void> {
  const { rawText, sess, ws, atts, opts, eventHooks, dispatchSend } = ctx;
  const targetSessionId = sess.id;

  /** The files that wait with it stay. */
  const clearText = () => {
    if (!opts?.independent) draftOfTask(() => targetSessionId).draft.set("");
  };

  const trimmed = rawText.trim();
  const [, rawCommand, rawArgs = ""] = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(trimmed) ?? [];
  const cmd = rawCommand?.toLowerCase() ?? "";
  const args = rawArgs.trim();
  if (!cmd) return false;
  const run = taskCommand(cmd);
  if (run) {
    // What was attached for it goes with a review; anything else leaves it where it is.
    if (!opts?.independent && cmd === "review") clearSessionComposerDraft(sess.id);
    else clearText();
    run(args, sess, atts);
    return true;
  }

  if (cmd === "clear" && !args) {
    clearSessionComposerDraft(sess.id);
    invalidateSessionHistoryHydration(sess.id);
    if (connectionMode() === "real") {
      void closeLiveAgent(sess.id);
    }
    sessions.set(
      sessions().map((item) =>
        item.id === sess.id
          ? { ...item, serverSessionId: null, resumeId: null, pendingBranch: null, updatedAt: Date.now() }
          : item,
      ),
    );
    messagesBySession.set({ ...messagesBySession(), [sess.id]: [] });
    sealSessionTodos(sess.id);
    setPendingAsk(sess.id, undefined);
    setPendingPlan(sess.id, undefined);
    syncRealPersistence(sess.id, true);
    return true;
  }

  if (cmd === "issue") {
    // The agent asks for what is missing and submits it, after the user has seen it (`src/desktop-tools/feedbackTool.ts`).
    const details = args ? trVars("issueAgent.command.detailsPrefix", { details: args }) : "";
    if (!opts?.independent) clearSessionComposerDraft(sess.id);
    return dispatchSend(trVars("issueAgent.command.instruction", { appName: tr("app.title"), details }), {
      sessionId: sess.id,
      attachments: atts,
      independent: true,
      literalText: true,
    });
  }

  if (cmd === "ask" && !args && connectionMode() === "demo") {
    clearText();
    setPendingAsk(sess.id, {
      requestId: `ask-demo-${Date.now()}`,
      sessionId: sess.id,
      questions: [
        {
          id: "scope",
          header: "Scope",
          question: "Which target should this migration batch prioritize?",
          options: [
            { label: "Solo & Right Sidebar", description: "Interactive cards, diff staging, multi-tab terminal" },
            { label: "Team & Settings", description: "Timeline, saved views, project cloud files, keybinding recorder" },
            { label: "Other", description: "Model-emitted Other should be deduplicated automatically" },
          ],
          multiSelect: false,
        },
        {
          id: "checks",
          header: "Verification",
          question: "Select required verification gates (multi-select):",
          options: [
            { label: "Wire contract tests", description: "Verify outgoing REST/RPC/WS payloads" },
            { label: "Cold-restart hydration", description: "Verify per-account SQLite/Storage reload" },
            { label: "Headless browser QA", description: "Verify zero console errors and layout integrity" },
          ],
          multiSelect: true,
        },
      ],
      currentIndex: 0,
      answers: {},
      customDrafts: {},
      viewerState: "expanded",
      isDemo: true,
    });
    return true;
  }

  if (cmd === "todos" && !args && connectionMode() === "demo") {
    clearText();
    const msgIdx = Math.max(0, (messagesBySession()[sess.id]?.length ?? 1) - 1);
    applySessionTodoUpdate(
      sess.id,
      [
        { id: "t1", content: "Inspect reference wire contracts in beatrice/client", status: "completed" },
        {
          id: "t2",
          content: "Implement P1 Solo interactive cards & steering queue",
          status: "in_progress",
          activeForm: "Implementing P1 Solo cards",
        },
        { id: "t3", content: "Run parity-audit --strict-guards & 31+ nsh tests", status: "pending" },
      ],
      "todo_write",
      false,
      msgIdx,
    );
    return true;
  }

  if (cmd === "plan") {
    const prevMode = sess.permissionMode === "plan" ? "acceptEdits" : sess.permissionMode;
    // R05 / Batch 4: toggle orthogonal `planModeEnabled` so Codex enters Plan Mode and Claude keeps `permissionMode`.
    toggleSessionPlanMode(true, sess.id);
    if (!args) {
      clearText();
      if (connectionMode() === "demo") {
        const demoPlan = `# Implementation Plan\n\n## 1. Protocol Alignment\n- Align Claude \`approval/request\` & Codex \`item/tool/requestUserInput\`\n- Support mid-turn \`query/send\` & \`turn/steer\` without interrupt\n\n## 2. UI Verification\n- Verify 4-state Plan Viewer (\`expanded\`, \`half\`, \`minimized\`, \`edit\`)\n- Confirm permission mode restoration before approval\n\n### Risks & Mitigations\n- Always call \`query/setPermissionMode\` before replying \`allow\` to \`plan_review\`.`;
        setPendingPlan(sess.id, {
          requestId: `plan-demo-${Date.now()}`,
          sessionId: sess.id,
          plan: demoPlan,
          editedPlan: demoPlan,
          planFilePath: "docs/plan-p1.md",
          viewerState: "expanded",
          lastExpandedState: "expanded",
          feedbackDraft: "",
          previousPermissionMode: prevMode,
          status: "pending",
          isDemo: true,
        });
      }
      return true;
    }
    return dispatchSend(args, { sessionId: sess.id, attachments: atts, background: opts?.background });
  }

  if (cmd === "savepoint") {
    const label = args || `快捷快照 ${new Date().toLocaleTimeString()}`;
    clearText();
    if (ws.kind === "ssh" || ws.rootUri.startsWith("ssh://")) {
      appendMessage(sess.id, {
        id: `msg-sys-${Date.now()}`,
        sessionId: sess.id,
        role: "assistant",
        content: "SSH 远端工作区不支持本地 Git Savepoint 快照。",
        createdAt: Date.now(),
      });
      return true;
    }
    return (async () => {
      await captureActiveSavepoint(label);
      appendMessage(sess.id, {
        id: `msg-sys-${Date.now()}`,
        sessionId: sess.id,
        role: "assistant",
        content: `已创建工作区快照：${label}`,
        createdAt: Date.now(),
      });
    })();
  }

  if (cmd === "goal") {
    if (!args) {
      clearText();
      openNewGoalDialog({ sessionId: sess.id });
      return true;
    }
    if (/^(clear|stop|off|cancel|reset|none)$/i.test(args)) {
      clearText();
      setSessionGoal(sess.id, null);
      showToast({ title: tr("goal.toast.cleared"), tone: "success" });
      return true;
    }
    clearText();
    setSessionGoal(sess.id, args, "active");
    showToast({ title: tr("goal.toast.set"), tone: "success" });
    return true;
  }

  if (cmd === "help" && !args) {
    clearText();
    const hasSession = !sess.ephemeralDraft;
    const isSideChat = Boolean(sess.sideChat);
    const skillCommands: HelpCommandItem[] = personalSkills()
      .filter((s) => s.enabled)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({
        name: s.name,
        description: s.description?.trim() || tr("solo.slash.personalSkill"),
        source: "skill",
      }));
    const pluginCommands: HelpCommandItem[] = (pluginsByEngine()[sess.engine] ?? [])
      .filter((p) => p.enabled)
      .flatMap((p) => p.commands ?? [{ name: p.name, description: p.description }])
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({
        name: item.name,
        description: item.description?.trim() || item.name,
        source: "plugin",
      }));
    const desktopCommands: HelpCommandItem[] = getDesktopCommandNames({
      engine: sess.engine,
      hasSession,
      isSideChat,
    }).map((name) => ({
      name,
      description: describeCommand(name, "desktop"),
      source: "desktop",
    }));
    const agentBuiltinCommands: HelpCommandItem[] = getAgentBuiltinCommandNames(sess.engine).map((name) => ({
      name,
      description: describeCommand(name, "agent-builtin"),
      source: "agent-builtin",
    }));
    const seen = new Set<string>();
    const commands = [...skillCommands, ...pluginCommands, ...desktopCommands, ...agentBuiltinCommands].filter(
      (item) => {
        const key = item.name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      },
    );
    appendMessage(sess.id, {
      id: `msg-sys-help-${Date.now()}`,
      sessionId: sess.id,
      role: "assistant",
      content: "",
      systemCard: {
        cardType: "help",
        data: { commands },
      },
      createdAt: Date.now(),
    });
    return true;
  }

  if (cmd === "cost" && !args) {
    clearText();
    const existing = messagesBySession()[sess.id] ?? [];
    const totalTokens = existing.reduce((sum, m) => sum + totalUsageTokens(m.usage), 0);
    appendMessage(sess.id, {
      id: `msg-sys-cost-${Date.now()}`,
      sessionId: sess.id,
      role: "assistant",
      content: "",
      systemCard: {
        cardType: "cost",
        data: { tokenUsage: totalTokens },
      },
      createdAt: Date.now(),
    });
    return true;
  }

  if (cmd === "context" && !args) {
    clearText();
    if (sess.engine === "codex") {
      appendMessage(sess.id, {
        id: `msg-sys-context-${Date.now()}-${++soloTurnState.messageIdSeq}`,
        sessionId: sess.id,
        role: "assistant",
        content: "",
        systemCard: {
          cardType: "context",
          data: {
            usage: null,
            error: trVars("chat.systemCard.context.unsupportedAgent", { agent: "Codex" }),
          },
        },
        createdAt: Date.now(),
      });
      return true;
    }
    if (connectionMode() !== "real") {
      const existing = messagesBySession()[sess.id] ?? [];
      const windowSize = serverModelWindows("claude-code")[sess.model] ?? 200_000;
      const usage = buildLocalContextUsageEstimate(existing, sess.model, windowSize);
      appendMessage(sess.id, {
        id: `msg-sys-context-${Date.now()}-${++soloTurnState.messageIdSeq}`,
        sessionId: sess.id,
        role: "assistant",
        content: "",
        systemCard: {
          cardType: "context",
          data: { usage },
        },
        createdAt: Date.now(),
      });
      return true;
    }
    const cardId = `msg-sys-context-${Date.now()}-${++soloTurnState.messageIdSeq}`;
    appendMessage(sess.id, {
      id: cardId,
      sessionId: sess.id,
      role: "assistant",
      content: "",
      systemCard: {
        cardType: "context",
        data: { usage: undefined },
      },
      createdAt: Date.now(),
    });
    const turnEpoch = getAuthEpoch();
    const creds = credentials();
    const stillValid = () =>
      isAuthEpochCurrent(turnEpoch) && sessions().some((item) => item.id === sess.id);
    return (async () => {
      try {
        if (!creds) {
          patchMessage(sess.id, cardId, (m) => ({
            ...m,
            systemCard: { cardType: "context", data: { usage: null } },
          }));
          syncRealPersistence(sess.id);
          return;
        }
        if (!hasLiveAgentRuntime(sess.id)) {
          await ensureModelCatalog("claude-code");
          if (!stillValid()) return;
          const model = modelOfSession(sess);
          if (!model) {
            throw new Error(trVars("settings.awb.catalog.loadFailed", { appTitle: tr("app.title") }));
          }
          const effectiveRootUri = sessionWorkdir(sess, ws);
          await dispatchRealAgentTurn({
            creds,
            session: { ...sess, model },
            workspaceRootUri: effectiveRootUri,
            catalogIds: serverModelIds("claude-code"),
            contextWindows: serverModelWindows("claude-code"),
            text: "",
            mode: "warm",
            userSystemPrompt: appendReferenceDirsToSystemPrompt(
              userSystemPrompt(),
              referenceDirsByWorkspace()[ws.rootUri] ?? [],
            ),
            customMcpServers: customMcpServers(),
            claudeBin: capabilitiesByEngine()["claude-code"]?.claudeBin ?? null,
            runtimePrefs: soloRuntimePrefs(),
            refreshToken: refreshCurrentCredentials,
            isOwned: stillValid,
            onSessionBound: (patch) => {
              if (!stillValid()) return;
              sessions.set(
                sessions().map((item) =>
                  item.id === sess.id
                    ? {
                        ...item,
                        serverSessionId: patch.serverSessionId,
                        resumeId: patch.resumeId,
                        ...(patch.model ? { model: patch.model } : {}),
                      }
                    : item,
                ),
              );
              syncRealPersistence(sess.id, true);
            },
            onEvent: () => {},
          });
        }
        if (!stillValid()) return;
        const raw = await getLiveContextUsage(sess.id);
        if (!stillValid()) return;
        const usage = isContextUsageData(raw) ? normalizeClaudeContextUsage(raw) : null;
        patchMessage(sess.id, cardId, (m) => ({
          ...m,
          systemCard: { cardType: "context", data: { usage } },
        }));
        syncRealPersistence(sess.id);
      } catch (err) {
        if (!stillValid()) return;
        patchMessage(sess.id, cardId, (m) => ({
          ...m,
          systemCard: {
            cardType: "context",
            data: { usage: null, error: messageOf(err) },
          },
        }));
        syncRealPersistence(sess.id);
      }
    })();
  }

  if (cmd === "pwd" && !args) {
    clearText();
    appendMessage(sess.id, {
      id: `msg-sys-pwd-${Date.now()}`,
      sessionId: sess.id,
      role: "assistant",
      content: "",
      systemCard: {
        cardType: "pwd",
        data: { workingDir: ws.rootUri },
      },
      createdAt: Date.now(),
    });
    return true;
  }

  if (cmd === "status" && !args) {
    clearText();
    appendMessage(sess.id, {
      id: `msg-sys-status-${Date.now()}`,
      sessionId: sess.id,
      role: "assistant",
      content: "",
      systemCard: {
        cardType: "status",
        data: {
          model: sess.model,
          effort: sess.effort ?? "medium",
          permissionMode: sess.permissionMode,
          workingDir: ws.rootUri,
          isRunning: isSessionActivelyStreaming(sess.id),
        },
      },
      createdAt: Date.now(),
    });
    return true;
  }

  if (cmd === "compact") {
    if (sess.engine === "codex" && (args.length > 0 || atts.length > 0)) {
      showToast({ title: tr("ccAgent.sidebar.sessionMenu.compactUsage"), tone: "warning" });
      return true;
    }
    if (sess.engine === "codex" && isSessionActivelyStreaming(sess.id)) {
      showToast({ title: tr("ccAgent.sidebar.sessionMenu.compactBusy"), tone: "info" });
      return true;
    }
    const compactInstructions = args;
    clearSessionComposerDraft(sess.id);
    const existing = messagesBySession()[sess.id] ?? [];
    const preTokens = buildLocalContextUsageEstimate(existing, sess.model).totalTokens;
    if (connectionMode() === "real") {
      const creds = credentials();
      if (!creds) return true;
      const assistantId = `msg-a-compact-${Date.now()}-${++soloTurnState.messageIdSeq}`;
      const turnSeq = ++soloTurnState.turnSeqCounter;
      const turnEpoch = getAuthEpoch();
      compactTurnSessions.set(sess.id, { preTokens, sawBoundary: false, startedAt: Date.now() });
      setActiveTurn(sess.id, { turnSeq, assistantId, epoch: turnEpoch });
      setSessionStreamingFlag(sess.id, true);
      appendMessage(sess.id, {
        id: assistantId,
        sessionId: sess.id,
        role: "assistant",
        content: "",
        streaming: true,
        createdAt: Date.now(),
      });
      const effectiveRootUri = sessionWorkdir(sess, ws);
      const isTurnOwned = (): boolean => ownsSessionOutput(sess.id, turnSeq, turnEpoch);
      return (async () => {
        try {
          await ensureModelCatalog(sess.engine);
          if (!isTurnOwned()) {
            compactTurnSessions.delete(sess.id);
            return;
          }
          const model = modelOfSession(sess);
          if (!model) throw new Error(trVars("settings.awb.catalog.loadFailed", { appTitle: tr("app.title") }));
          const dispatched = await dispatchRealAgentTurn({
            creds,
            getCreds: () => credentials(),
            session: { ...sess, model },
            workspaceRootUri: effectiveRootUri,
            catalogIds: serverModelIds(sess.engine),
            contextWindows: serverModelWindows(sess.engine),
            text: rawText,
            mode: "compact",
            compactInstructions,
            userSystemPrompt: appendReferenceDirsToSystemPrompt(
              userSystemPrompt(),
              referenceDirsByWorkspace()[ws.rootUri] ?? [],
            ),
            customMcpServers: customMcpServers(),
            claudeBin: capabilitiesByEngine()["claude-code"]?.claudeBin ?? null,
            runtimePrefs: soloRuntimePrefs(),
            refreshToken: refreshCurrentCredentials,
            isOwned: isTurnOwned,
            onSessionBound: (patch) => {
              if (!isTurnOwned()) return;
              sessions.set(
                sessions().map((item) =>
                  item.id === sess.id
                    ? {
                        ...item,
                        serverSessionId: patch.serverSessionId,
                        resumeId: patch.resumeId,
                        ...(patch.model ? { model: patch.model } : {}),
                      }
                    : item,
                ),
              );
              syncRealPersistence(sess.id, true);
            },
            onEvent: (ev) => applyRealAgentEvent(sess.id, assistantId, turnSeq, turnEpoch, ev, eventHooks),
          });
          if (!dispatched) {
            compactTurnSessions.delete(sess.id);
          }
        } catch (err) {
          compactTurnSessions.delete(sess.id);
          if (!isAuthEpochCurrent(turnEpoch) || activeTurnBySession.get(sess.id)?.turnSeq !== turnSeq) return;
          activeTurnBySession.delete(sess.id);
          const rawMsg = messageOf(err);
          setLiveSessionError(sess.id, { message: rawMsg, reason: resolveModelUnavailableReason(rawMsg, null) });
          patchMessage(sess.id, assistantId, (m) => ({
            ...m,
            streaming: false,
            errorRecord: { rawMessage: rawMsg, reason: resolveModelUnavailableReason(rawMsg, null), kind: "reply-error" },
          }));
          setSessionStreamingFlag(sess.id, false);
          syncRealPersistence(sess.id, true);
        }
      })();
    }
    if (existing.length > 6) {
      const kept = existing.slice(-4);
      const postTokens = buildLocalContextUsageEstimate(kept, sess.model).totalTokens;
      const boundaryTs = Math.min(Date.now(), (kept[0]?.createdAt ?? Date.now()) - 1);
      messagesBySession.set({
        ...messagesBySession(),
        [sess.id]: [
          {
            id: `msg-sys-compact-${Date.now()}`,
            sessionId: sess.id,
            role: "assistant",
            content: "",
            systemCard: {
              cardType: "compact",
              data: {
                trigger: "manual",
                preTokens,
                postTokens,
                durationMs: 400,
              },
            },
            createdAt: boundaryTs,
          },
          ...kept,
        ],
      });
      syncRealPersistence(sess.id);
      return true;
    }
    appendMessage(sess.id, {
      id: `msg-sys-compact-${Date.now()}`,
      sessionId: sess.id,
      role: "assistant",
      content: "",
      systemCard: {
        cardType: "compact",
        data: {
          trigger: "manual",
          preTokens,
          postTokens: preTokens,
        },
      },
      createdAt: Date.now(),
    });
    return true;
  }

  return false;
}
