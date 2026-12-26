/**
 * [INPUT]:  `/learn` in a task: what is to become a skill, or nothing for the conversation itself.
 * [OUTPUT]: `startLearning`: a task in a project of its own writes the skill; what the user goes on saying there changes it. `reviewSkill`,
 *           `applySkill`, `discardSkill`, `cancelLearning`; `settleLearnTurn` after its turns, `resumeLearning` when the app starts.
 *           Nothing is installed before the user has seen it.
 * [POS]:    `src/state/app/`, driven by `soloTurnActions.ts` and `afterTurn.ts`; shown by `features/solo/LearnCard.tsx`.
 *           Upstream: `main/learn-host/{controller,awbLearn,evidence,profile}.ts`.
 */
import { closeLiveAgent } from "../../agent/agentManager";
import { compareSkill, isLeftOut, MOST_FILES, readProposal, type Proposal, type SkillFileChange } from "../../agent/skillProposal";
import { memoryScope, readMemories } from "../../agent/serverMemory";
import { CONVERSATION_MESSAGE_LIMIT, EVIDENCE_CONTEXT_RADIUS, EVIDENCE_HIT_LIMIT, formatConversationBlock, formatEvidenceBlock, truncateEvidence } from "../../agent/upstream/learnEvidence";
import { buildLearnPrompt } from "../../agent/upstream/learnPrompt";
import { redactSensitive } from "../../agent/upstream/learnRedaction";
import { showToast } from "../../utils/toast";
import { currentLocale, tr } from "../../i18n";
import { createNodeWorkspace, deleteNodeWorkspace } from "../../transport/nodeClient";
import { listNodeSkills } from "../../transport/nodeM3/skillsPluginsApi";
import { downloadWorkspaceFile, fetchWorkspaceTree } from "../../transport/nodeM3/workspaceFsApi";
import { installSkillPackage, listSkillFiles, readSkillFile } from "../../transport/nodeP2Client";
import type { AwbSessionCredentials, SoloMessage, SoloSessionItem } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { buildStoreZip } from "../../utils/zipStore";
import { reportSilentError } from "../diagnosticsStore";
import { learnRuns, loadLearnRuns, saveLearnRuns, type LearnRun } from "../learnStore";
import { memoryEnabled } from "../m3Store";
import { activeSessionId, connectionMode, credentials, getAuthEpoch, isAuthEpochCurrent, messagesBySession, refreshCurrentCredentials, registerAccountResetHook, sessions, syncRealPersistence, workspaces } from "./coreSignals";
import { finalAnswer } from "./replySteps";
import { appendMessage, sendSoloMessage, stopStreaming, type TurnEnd } from "./soloTurnActions";
import { selectSoloSession } from "./workspaceActions";

const LONGEST_MS = 15 * 60_000;
const MOST_SKILLS = 100;
const LANGUAGES = { "zh-CN": "zh-CN", "zh-TW": "zh-TW", "en-US": "en" } as const;

const timeouts = new Map<string, ReturnType<typeof setTimeout>>();
let made = 0;
registerAccountResetHook(() => {
  for (const timer of timeouts.values()) clearTimeout(timer);
  timeouts.clear();
  learnRuns.set([]);
});

export const learnRunOf = (id: string): LearnRun | undefined => learnRuns().find((run) => run.id === id);
const busy = (run: LearnRun): boolean => run.status === "collecting" || run.status === "distilling";
const patchRun = (id: string, patch: Partial<LearnRun>): void => saveLearnRuns(learnRuns().map((run) => (run.id === id ? { ...run, ...patch, updatedAt: Date.now() } : run)));
const messagesOf = (sessionId: string): SoloMessage[] => messagesBySession()[sessionId] ?? [];

function account(): AwbSessionCredentials {
  const creds = credentials();
  if (connectionMode() !== "real" || !creds) throw new Error("not signed in");
  return creds;
}

/* What the skill is made of. */

const said = (message: SoloMessage): string => (message.systemCard ? "" : message.role === "user" ? (message.userPromptText ?? message.content) : finalAnswer(message)).trim();
const turnsOf = (messages: readonly SoloMessage[]) => messages.map((message) => ({ role: message.role, text: redactSensitive(said(message)).text })).filter((item) => item.text);

const conversationBlock = (sessionId: string): string => formatConversationBlock(turnsOf(messagesOf(sessionId)).slice(-CONVERSATION_MESSAGE_LIMIT));

/** Earlier conversations about the same thing: those that name the most of what was asked for. */
function evidenceBlock(query: string): string {
  const words = [...new Set(query.toLowerCase().match(/[a-z0-9][a-z0-9._-]{2,}|[一-鿿]{2}/g) ?? [])];
  if (words.length === 0) return "";
  const hits = sessions()
    .filter((session) => !session.purpose)
    .flatMap((session) => {
      const messages = messagesOf(session.id);
      return messages.flatMap((message, index) => {
        const text = said(message).toLowerCase();
        const score = words.filter((word) => text.includes(word)).length;
        return score > 0 ? [{ session, messages, message, index, score }] : [];
      });
    })
    .filter((hit) => hit.score >= Math.min(2, words.length))
    .sort((a, b) => b.score - a.score || b.message.createdAt - a.message.createdAt)
    .slice(0, EVIDENCE_HIT_LIMIT);
  const items = hits.map(({ session, messages, message, index }) => ({
    sessionId: session.id,
    createdAt: message.createdAt,
    text: turnsOf(messages.slice(Math.max(0, index - EVIDENCE_CONTEXT_RADIUS), index + EVIDENCE_CONTEXT_RADIUS + 1))
      .map((item) => `${item.role === "user" ? "User" : "Assistant"}: ${item.text}`)
      .join("\n"),
  }));
  return formatEvidenceBlock(truncateEvidence(items));
}

/** What is remembered of the user everywhere, and of the project they asked in. */
async function profileBlock(rootUri: string | undefined): Promise<string> {
  if (!memoryEnabled()) return "";
  const parts = await readMemories(account(), refreshCurrentCredentials).catch((err) => {
    reportSilentError("learn.profile", err);
    return [];
  });
  const own = rootUri ? memoryScope(rootUri) : "";
  const records = parts.flatMap((part) =>
    part.records.flatMap((record) => {
      const { type } = record.frontmatter;
      if (type !== "user" && !(part.scope === own && (type === "feedback" || type === "project"))) return [];
      return [{ ...record, type, project: type === "user" ? "" : `, project: ${rootUri!.split("/").at(-1)}` }];
    }),
  );
  records.sort((a, b) => Number(b.type === "user") - Number(a.type === "user") || (Date.parse(b.frontmatter.updatedAt) || 0) - (Date.parse(a.frontmatter.updatedAt) || 0));
  let left = 6_000;
  const sections: string[] = [];
  for (const record of records.slice(0, 12)) {
    const body = record.body.trim();
    const section = redactSensitive(`--- ${record.frontmatter.title} (${record.type}${record.project}) ---\n${body.length > 1_200 ? `${body.slice(0, 1_200)}\n[...truncated]` : body}`).text;
    if (section.length > left) break;
    left -= section.length;
    sections.push(section);
  }
  return sections.join("\n\n");
}

async function skillsBlock(): Promise<string> {
  const skills = await listNodeSkills(account(), "claude-code", undefined, refreshCurrentCredentials).catch((err) => {
    reportSilentError("learning.listSkills", err);
    return [];
  });
  const clean = (text: string) => redactSensitive(text).text.replace(/\s+/g, " ").trim();
  const lines = skills.slice(0, MOST_SKILLS).map((skill) => `- ${clean(skill.name)}: ${clean(skill.description ?? "").slice(0, 160) || "(no description)"}`);
  return [...lines, ...(skills.length > MOST_SKILLS ? [`(${skills.length - MOST_SKILLS} more installed skill(s) omitted.)`] : [])].join("\n");
}

/* The run. */

/** The card stands where the conversation is now, in both tasks. */
function showCard(run: LearnRun): void {
  for (const sessionId of new Set([run.sourceSessionId, run.sessionId])) {
    if (!sessionId || !sessions().some((session) => session.id === sessionId)) continue;
    const id = `learn:${run.id}:${sessionId}`;
    const list = messagesOf(sessionId);
    if (list.some((message) => message.id === id)) messagesBySession.set({ ...messagesBySession(), [sessionId]: list.filter((message) => message.id !== id) });
    appendMessage(sessionId, { id, sessionId, role: "assistant", content: "", systemCard: { cardType: "learn", data: { runId: run.id } }, createdAt: Date.now() });
  }
}

export async function startLearning(source: SoloSessionItem, input: string): Promise<void> {
  // Upstream refuses this too for a task on the server: there is no market of skills to take it from.
  if (connectionMode() !== "real" || input.startsWith("hub:")) return void showToast({ title: tr("learn.toast.failed"), tone: "error" });
  if (!input && !conversationBlock(source.id)) return void showToast({ title: tr("learn.toast.usage"), tone: "warning" });
  if (learnRuns().some(busy)) return void showToast({ title: tr("learn.toast.busy"), tone: "warning" });
  const id = `${Date.now().toString(36)}${(made += 1)}`;
  saveLearnRuns([{ id, status: "collecting", input, sourceSessionId: source.id, updatedAt: Date.now() }, ...learnRuns()]);
  showCard(learnRunOf(id)!);
  const epoch = getAuthEpoch();
  const wanted = (): boolean => isAuthEpochCurrent(epoch) && learnRunOf(id)?.status === "collecting";
  try {
    const [userProfileBlock, installedSkillsIndex] = await Promise.all([profileBlock(workspaces().find((entry) => entry.id === source.workspaceId)?.rootUri), skillsBlock()]);
    if (!wanted()) return;
    const prompt = buildLearnPrompt({
      userRequest: input || "Distill the repeatable workflow(s) from the current conversation below into a reusable skill.",
      appLocale: LANGUAGES[currentLocale()],
      evidenceBlock: input ? evidenceBlock(input) : "",
      userProfileBlock,
      conversationBlock: input ? "" : conversationBlock(source.id),
      installedSkillsIndex,
    });
    const workspace = await createNodeWorkspace(account(), `learn-${id}`.slice(0, 40), refreshCurrentCredentials);
    if (!wanted()) return void deleteNodeWorkspace(account(), workspace.name, refreshCurrentCredentials).catch((err) => reportSilentError("learn.cleanup", err));
    workspaces.set([...workspaces().filter((entry) => entry.id !== workspace.id), workspace]);
    const session: SoloSessionItem = {
      id: `sess-learn-${id}`,
      workspaceId: workspace.id,
      title: `[Learn] ${input || source.title}`.slice(0, 48),
      engine: source.engine,
      model: source.model,
      effort: source.effort,
      fastMode: source.fastMode,
      // It may write in its own project and has to ask for anything else.
      permissionMode: "acceptEdits",
      purpose: { kind: "learn", sourceSessionId: source.id },
      updatedAt: Date.now(),
    };
    sessions.set([session, ...sessions()]);
    messagesBySession.set({ ...messagesBySession(), [session.id]: [] });
    patchRun(id, { status: "distilling", sessionId: session.id, workspaceId: workspace.id, rootUri: workspace.rootUri });
    if (activeSessionId() === source.id) selectSoloSession(session.id);
    timeouts.set(id, setTimeout(() => stopFor(id, "failed", `distillation timed out after ${LONGEST_MS / 1000}s`), LONGEST_MS));
    await sendSoloMessage(`/learn ${input || "(distill current conversation)"}`, { sessionId: session.id, modelText: prompt, literalText: true, independent: true, background: true, attachments: [], origin: "auto" });
    showCard(learnRunOf(id)!);
  } catch (err) {
    reportSilentError("learn.start", err);
    if (learnRunOf(id) && busy(learnRunOf(id)!)) end(id, "failed", messageOf(err));
  }
}

function stopFor(id: string, status: "failed" | "cancelled", error?: string): void {
  const run = learnRunOf(id);
  if (!run || !busy(run)) return;
  end(id, status, error);
}
export const cancelLearning = (id: string): void => stopFor(id, "cancelled");

/** Its project goes, the conversation stays: with the project it was asked in. */
function end(id: string, status: "applied" | "discarded" | "failed" | "cancelled", error?: string): void {
  clearTimeout(timeouts.get(id));
  timeouts.delete(id);
  patchRun(id, { status, error });
  const run = learnRunOf(id)!;
  const { sessionId, workspaceId } = run;
  if (!sessionId || !workspaceId) return;
  const name = workspaces().find((entry) => entry.id === workspaceId)?.name;
  stopStreaming(sessionId);
  void closeLiveAgent(sessionId);
  const home = sessions().find((session) => session.id === run.sourceSessionId)?.workspaceId ?? workspaces().find((entry) => entry.id !== workspaceId)?.id;
  sessions.set(
    sessions().map((session) =>
      session.id === sessionId ? { ...session, workspaceId: home ?? session.workspaceId, serverSessionId: null, resumeId: null, purpose: { kind: "learn", sourceSessionId: run.sourceSessionId, ended: true } } : session,
    ),
  );
  workspaces.set(workspaces().filter((entry) => entry.id !== workspaceId));
  syncRealPersistence(sessionId, true);
  if (activeSessionId() === sessionId) selectSoloSession(sessionId);
  if (name) void deleteNodeWorkspace(account(), name, refreshCurrentCredentials).catch((err) => reportSilentError("learn.cleanup", err));
}

async function proposalOf(run: LearnRun): Promise<Proposal | { reason: string }> {
  const creds = account();
  const { items, truncated } = await fetchWorkspaceTree(creds, run.rootUri!, "", 2_000, refreshCurrentCredentials);
  const paths = items.filter((item) => item.type === "file" && item.relPath.includes("/") && !isLeftOut(item.relPath)).map((item) => item.relPath);
  if (truncated || paths.length > MOST_FILES) return { reason: `too many files (limit ${MOST_FILES})` };
  const files = await Promise.all(paths.map(async (path) => ({ path, bytes: (await downloadWorkspaceFile(creds, run.rootUri!, path, refreshCurrentCredentials)).bytes })));
  return readProposal(files);
}

const keyOf = (proposal: Proposal): string => {
  let hash = 5381;
  const add = (code: number) => (hash = ((hash << 5) + hash + code) >>> 0);
  for (const file of proposal.files) {
    for (const char of `${file.path}\n${file.bytes.length}\n`) add(char.charCodeAt(0));
    for (const byte of file.bytes) add(byte);
  }
  return `${proposal.name}:${hash.toString(36)}`;
};

/** After each turn in the task of a skill: what it has written is the proposal. */
export function settleLearnTurn(turn: TurnEnd): void {
  const run = learnRuns().find((entry) => entry.sessionId === turn.sessionId);
  if (!run || (run.status !== "distilling" && run.status !== "awaiting-review")) return;
  const first = run.status === "distilling";
  if (turn.status !== "success") {
    if (first) end(run.id, turn.status === "aborted" ? "cancelled" : "failed", turn.error?.message);
    return;
  }
  void proposalOf(run)
    .catch((err: unknown) => ({ reason: messageOf(err) }))
    .then((proposal) => {
      const now = learnRunOf(run.id);
      if (!now || now.status !== run.status) return;
      if ("reason" in proposal) {
        // A later turn that spoils it leaves what was there before to look at, and says so.
        if (first) end(run.id, "failed", proposal.reason);
        else patchRun(run.id, { error: proposal.reason });
        return;
      }
      clearTimeout(timeouts.get(run.id));
      patchRun(run.id, { status: "awaiting-review", skillName: proposal.name, proposalKey: keyOf(proposal), warnings: proposal.warnings, error: undefined });
      showCard(learnRunOf(run.id)!);
    });
}

async function installedFiles(name: string): Promise<Map<string, string>> {
  const creds = account();
  const skill = (await listNodeSkills(creds, "claude-code", undefined, refreshCurrentCredentials)).find((entry) => entry.name === name && entry.scope === "user");
  const root = skill?.path?.replace(/\/SKILL\.md$/, "").replace(/\/+$/, "");
  const files = new Map<string, string>();
  const folders = root ? [root] : [];
  for (let folder = folders.shift(); folder !== undefined; folder = folders.shift()) {
    for (const entry of await listSkillFiles(creds, folder, refreshCurrentCredentials)) {
      const path = `${folder}/${entry.name}`;
      if (entry.kind === "dir") folders.push(path);
      else files.set(path.slice(root!.length + 1), await readSkillFile(creds, path, false, refreshCurrentCredentials).then((file) => file.content, () => "(binary)"));
    }
  }
  return files;
}

export interface SkillReview {
  /** What `applySkill` installs, and nothing else. */
  key: string;
  replaces: boolean;
  changes: SkillFileChange[];
}

export async function reviewSkill(id: string): Promise<SkillReview> {
  const run = learnRunOf(id);
  if (run?.status !== "awaiting-review") throw new Error(tr("learn.ipcError.LEARN_INVALID_STATE"));
  const proposal = await proposalOf(run);
  if ("reason" in proposal) throw new Error(proposal.reason);
  const installed = await installedFiles(proposal.name);
  const key = keyOf(proposal);
  if (run.proposalKey !== key) patchRun(id, { skillName: proposal.name, proposalKey: key, warnings: proposal.warnings, error: undefined });
  return { key, replaces: installed.size > 0, changes: compareSkill(installed, proposal) };
}

export async function applySkill(id: string, seen: SkillReview): Promise<string> {
  const run = learnRunOf(id);
  if (run?.status !== "awaiting-review") throw new Error(tr("learn.ipcError.LEARN_INVALID_STATE"));
  const proposal = await proposalOf(run);
  if ("reason" in proposal || keyOf(proposal) !== seen.key) throw new Error(tr("learn.ipcError.LEARN_INVALID_STATE"));
  await installSkillPackage(account(), { archiveBytes: buildStoreZip(proposal.files), overwrite: true, name: proposal.name }, refreshCurrentCredentials);
  end(id, "applied");
  return proposal.name;
}

export function discardSkill(id: string): void {
  if (learnRunOf(id)?.status === "awaiting-review") end(id, "discarded");
}

/** What was under way when the app was closed is lost; what waits to be looked at still does. */
export function resumeLearning(): void {
  void loadLearnRuns().then(() => {
    for (const run of learnRuns()) {
      if (busy(run)) end(run.id, "failed", "interrupted by app restart");
    }
  });
}

