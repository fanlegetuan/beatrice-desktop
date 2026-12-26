import type { Drawing } from "../components/chat/pictureStrokes";

export type AppMode = "solo" | "team";
export type ConnectionMode = "real" | "demo";
export type AgentEngine = "claude-code" | "codex";
export type PermissionMode = "default" | "acceptEdits" | "plan" | "auto" | "bypassPermissions";
export type RightSidebarTab =
  | "terminal"
  | "diff"
  | "files"
  | "savepoints"
  | "webview"
  | "subagents"
  | "tasks"
  | "sidechat"
  | "orca"
  | "resource-usage"
  /** A further side chat of a task; the first one has the plain `sidechat` tab. */
  | `sidechat:${string}`;
export type SoloViewMode = "chat" | "automations" | "plugins" | "workdir-browse" | "feedback";
export type TeamNavPage =
  | "inbox"
  | "my-issues"
  | "chat"
  | "goals"
  | "issues"
  | "projects"
  | "autopilots"
  | "employees"
  | "squads"
  | "skills"
  | "templates"
  | "usage"
  /** The page of one person. */
  | "members";

export type AwbSignedOutReason = "expired" | "account-unavailable" | "session-revoked";

export interface AwbSessionCredentials {
  controlPlaneUrl: string;
  userId: string;
  username: string;
  displayName: string;
  nodeId: string;
  nodeUrl: string;
  nodeAccessToken: string;
  nodeExpiresAt: number;
}

export interface ServerModelPricing {
  currency: "USD" | "CNY";
  inputPerMtok: number;
  outputPerMtok: number;
  cacheReadPerMtok?: number;
  cacheCreatePerMtok?: number;
  effectiveInputPerMtok?: number;
  effectiveOutputPerMtok?: number;
  effectiveCacheReadPerMtok?: number;
  effectiveCacheCreatePerMtok?: number;
  free?: boolean;
  source?: "gateway" | "reference" | "subscription-reference";
  approximate?: boolean;
}

export interface ServerModelInfo {
  id: string;
  label: string;
  engine: AgentEngine;
  isDefault?: boolean;
  supportsFastMode?: boolean;
  effortLevels?: string[];
  defaultEffort?: string | null;
  description?: string;
  contextWindow?: number;
  icon?: string;
  providerId?: string;
  providerName?: string;
  providerAccessKind?: "managed" | "subscription" | "api-key";
  sortOrder?: number;
  pricing?: ServerModelPricing;
}

export interface AgentCapabilitiesSummary {
  engine: AgentEngine;
  availableModels: ServerModelInfo[];
  defaultModel: string;
  permissionModes: PermissionMode[];
  hasFastMode: boolean;
  effortLevels: string[];
  planModeSupported?: boolean;
  authMode?: string;
  catalogSource?: string | null;
  agentVersion?: string | null;
  claudeBin?: string | null;
  error?: string | null;
}

export interface QuotaStatusInfo {
  limit: number | null;
  used: number;
  resetsAt: number | null;
  exceeded: boolean;
}

export interface SshHostItem {
  id: string;
  host: string;
  port: number;
  user: string;
  auth: "key" | "password";
}

export interface WorkspaceFsEntry {
  name: string;
  path: string;
  type: "file" | "dir" | "symlink";
  size: number;
  mtime?: string | number;
}

export interface ReviewWireDiffEntry {
  path: string;
  oldPath: string | null;
  source: "staged" | "unstaged";
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "typechange" | "untracked" | "unknown";
  additions: number;
  deletions: number;
  isBinary: boolean;
  isSubmodule: boolean;
  isTooLarge: boolean;
  rawHeader: string;
  rawPatch: string;
}

export interface ReviewCappedSummary {
  reason: string;
  fileCount: number;
  totalChangedLines: number;
  totalChangedBytes: number;
  files: Array<{
    path: string;
    oldPath: string | null;
    status: string;
    additions: number;
    deletions: number;
    isBinary: boolean;
    isSubmodule: boolean;
  }>;
}

export interface ReviewEvidenceResult {
  isGitRepo: boolean;
  dirty: boolean;
  branch: string;
  headOid?: string | null;
  stagedFiles: string[];
  unstagedFiles: string[];
  untrackedFiles: string[];
  stagedCount?: number;
  unstagedCount?: number;
  untrackedCount?: number;
  stagedDiff: string;
  unstagedDiff: string;
  stagedDiffEntries?: ReviewWireDiffEntry[];
  unstagedDiffEntries?: ReviewWireDiffEntry[];
  cappedStaged?: ReviewCappedSummary | null;
  cappedUnstaged?: ReviewCappedSummary | null;
  sensitiveFilesOmitted?: number;
  disabledReason?: string | null;
  disabledMessage?: string | null;
}

export interface SoloWorkspaceItem {
  id: string;
  name: string;
  kind: "awb" | "ssh";
  rootUri: string;
  /** True when the workspace no longer exists in the current account's AWB catalog (read-only history). */
  missing?: boolean;
  updatedAt: number;
}

/** The arguments of a tool call that the panels read; see `agent/tasks/toolInput.ts`. */
export interface SoloToolInput {
  /** `false` for a command that ran in the foreground; absent when unknown. */
  background?: boolean;
  command?: string;
  description?: string;
  prompt?: string;
  model?: string;
  /** Files an edit names, as the agent wrote them. */
  paths?: string[];
  /** The file a document tool makes. */
  outPath?: string;
}

export interface SoloToolCall {
  id: string;
  name: string;
  summary: string;
  input?: SoloToolInput;
  /** The arguments as the engine gave them, very long ones shortened (`argsCut`). Missing in messages of older versions. */
  args?: Record<string, unknown>;
  argsCut?: boolean;
  output: string;
  /** When its result came (epoch ms). */
  endedAt?: number;
  /** Pictures in the result: a path where the agent works, an address, or a name of `toolImageStore`. */
  images?: ReadonlyArray<{ src: string; delivered?: boolean }>;
}

/** Where a part of a reply began; it goes up to the next one of its kind. `from` counts characters of `content` or `thinking`. */
export type SoloStep =
  | { kind: "text" | "thinking"; from: number; at: number }
  | { kind: "tool"; id: string; at: number };

/** One agent in the engine's own record of a workflow (`workflow_progress_get`). */
export interface WorkflowFileAgentSnapshot {
  agentId?: string;
  label?: string;
  phaseTitle?: string;
  phaseIndex?: number;
  state?: string;
  model?: string;
  attempt?: number;
  lastToolName?: string;
  lastToolSummary?: string;
  resultPreview?: string;
  durationMs?: number;
  error?: string;
}

/** The engine's own record of a workflow. */
export interface WorkflowFileSnapshot {
  status?: string;
  agentCount?: number;
  totalTokens?: number;
  totalToolCalls?: number;
  durationMs?: number;
  logs?: string[];
  phases?: Array<{ title: string; index?: number; detail?: string }>;
  agents?: WorkflowFileAgentSnapshot[];
}

export interface SoloApprovalRequest {
  id: string;
  requestId?: string;
  kind?: "permission" | "ask_user_question" | "plan_review";
  toolName: string;
  commandOrPath: string;
  reason: string;
  status: "pending" | "approved" | "approved_session" | "denied";
}

export interface SoloMessageUsage {
  /** New input only: what was read from or written to the prompt cache is counted below. */
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreateTokens?: number;
  /** Size of the conversation at the turn's last request. */
  contextTokens?: number;
  costUsd?: number;
  costIsEstimate?: boolean;
  /** Time the model itself worked, without tools and waiting. */
  durationMs?: number;
  /** Time from sending the message to the end of the turn. */
  turnDurationMs?: number;
  model?: string;
  /** Speed and reasoning over the turn, for its chart. */
  trace?: GenerationTrace;
}

import type { SoloTodoItem } from "../agent/types";
import type { GenerationTrace } from "../agent/usage/generationTrace";
import type {
  AgentTaskCardData,
  GeneratedFileRef,
  SessionHandoffCardData,
  SystemCardPayload,
} from "../components/chat/chatCardsModel";
import type { SoloErrorRecord } from "../components/chat/chatErrorsModel";
import type { ChatMediaAttachment } from "../components/chat/chatMediaModel";
import type { AgentInputReference } from "../components/chat/inlineChipsModel";

export interface SoloAttachedFile {
  name: string;
  remotePath: string;
  size?: number;
  mimeType?: string;
  /** Kept with a picture that was drawn on, for the user to change it. */
  drawn?: DrawnPicture;
}

export interface DrawnPicture {
  /** The picture without it: a path below the project's folder, or an address. */
  before: string;
  strokes: Drawing["strokes"];
}

export interface SoloMessage {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  /** Trusted cross-source server message/turn UUID when provided by runtime or JSONL transcript. */
  remoteUuid?: string;
  /** Original user-typed prompt text before client-prepended attachment metadata (`[附件: ...]`).
   * Present ONLY when client attachments were prepended on send (empty string `""` for attachment-only
   * sends); undefined for plain/hand-typed messages and legacy server transcripts so hand-typed text
   * is never stripped while forks exclude client-generated attachment prefixes.
   */
  userPromptText?: string;
  /** Structured file attachments uploaded with this user message (rendered as pills above user bubble, `#16`). */
  attachedFiles?: SoloAttachedFile[];
  /** The message is the goal of the task, new or changed. */
  goalObjective?: "set" | "updated";
  /** True when user message contains composer-encoded quote blocks (`<!-- cindy-composer-quote -->` or legacy leading blockquotes). */
  quotesEncoded?: boolean;
  thinking?: string;
  streaming?: boolean;
  toolCalls?: SoloToolCall[];
  /** The order in which text, thinking and tool calls came. Missing in messages of older versions. */
  steps?: SoloStep[];
  approval?: SoloApprovalRequest;
  usage?: SoloMessageUsage;
  /** Structured local/lifecycle system card (help/cost/context/pwd/status/compact/goal/auto-resume/agent-switch/cmd/review/mcp-app). */
  systemCard?: SystemCardPayload;
  /** Clickable cross-session handoff card (upstream SessionHandoffCard). */
  handoff?: SessionHandoffCardData;
  /** Explicit turn-generated file chips & document artifacts (upstream GeneratedFilesCard). */
  generatedFiles?: GeneratedFileRef[];
  /** Inline Subagent / Workflow / Background Bash task cards (upstream AgentTaskCard). */
  agentTasks?: AgentTaskCardData[];
  /** In-stream collapsible plan snapshot (upstream InlinePlanCard). */
  inlinePlanTodos?: SoloTodoItem[];
  /** Persisted turn error record (upstream `role='error'` row rendered via `ErrorMessageCard` / `ErrorTailErrorBanner`). */
  errorRecord?: SoloErrorRecord;
  /** Inline image / video / audio / video-site media attachments rendered in the message stream. */
  mediaItems?: ChatMediaAttachment[];
  /** Persisted Composer agent references rendered as SentAgentReferenceChip (upstream M2 Batch 6b). */
  agentReferences?: AgentInputReference[];
  createdAt: number;
  /**
   * When the assistant turn stopped streaming (epoch ms). Drives the "Worked Xs" summary of the
   * work group (upstream `WorkGroupBlock` durationMs); absent for legacy rows → "Work details".
   */
  completedAt?: number;
}

export type SoloGoalStatus =
  | "active"
  | "paused"
  | "blocked"
  | "complete"
  | "achieved"
  | "budgetLimited"
  | "usageLimited";

export interface SoloGoalInfo {
  objective: string;
  status: SoloGoalStatus;
  updatedAt: number;
  /** Goal start epoch ms (drives live 1s elapsed timer while status === "active"). */
  startedAt?: number;
  /** Number of turns executed under this goal. */
  turnsUsed?: number;
  /** Turns in a row in which nothing was done. */
  noProgressStreak?: number;
  /** Total tokens consumed under this goal. */
  tokensUsed?: number;
  /** Optional safety cap on autonomous turns (`null` = unlimited). */
  maxTurns?: number | null;
  /** Optional safety cap on token budget (`null` = unlimited). */
  budgetTokens?: number | null;
  /** Optional consecutive no-progress turn cap (`null` = unlimited; default 3). */
  noProgressLimit?: number | null;
  /** Unix ms when usage/capacity limit resets or retries (`null` outside usageLimited). */
  usageResetAt?: number | null;
  /** Last status transition reason (used for blocked notice & capacity backoff detection). */
  lastReason?: string | null;
}

export interface SoloSessionItem {
  id: string;
  workspaceId: string;
  title: string;
  engine: AgentEngine;
  model: string;
  permissionMode: PermissionMode;
  /** Orthogonal Plan Mode flag matching Electron `session.planModeEnabled` (independent of `permissionMode`). */
  planModeEnabled?: boolean;
  pinned?: boolean;
  archived?: boolean;
  worktreeBranch?: string | null;
  worktreePath?: string | null;
  goal?: SoloGoalInfo | null;
  effort?: string;
  fastMode?: boolean;
  serverSessionId?: string | null;
  resumeId?: string | null;
  /**
   * The next message continues a copy of conversation `resumeId` cut after `atTurnId` (`null`: uncut).
   * Set by forking and rewinding, cleared once that copy has its own id.
   */
  pendingBranch?: { resumeId: string; atTurnId: string | null } | null;
  notificationsMuted?: boolean;
  /** Unstarted draft placeholder created by "New" or empty login; hidden from sidebar & persistence until a turn/action occurs. */
  ephemeralDraft?: boolean;
  /** True when this session's workspace is missing / owned by another account (view-only history, `#47`). */
  workspaceMissing?: boolean;
  /** Lineage metadata persisted when forked from another session (`#18`). */
  forkOrigin?: {
    parentSessionId: string;
    forkedAtMessageId: string;
    copiedCount: number;
  } | null;
  /**
   * Set on a side chat: the task it was opened beside. It is kept out of every list of tasks until the user
   * saves it to the sidebar.
   */
  sideChat?: { hostSessionId: string; saved?: boolean } | null;
  /**
   * Set on a task the app has made for something of its own: a review, which only its card in `sourceSessionId` leads to
   * and nobody writes in, or a skill being learned from there.
   */
  purpose?: { kind: "review" | "learn"; sourceSessionId: string; ended?: boolean } | null;
  /** What answered last. Another engine has to be told what was said. `resumeId` is its conversation, for when it is chosen again at once. */
  ranWith?: { engine: AgentEngine; model: string; resumeId?: string | null } | null;
  /** The agent's own conversation is gone, or no longer what is on screen: the next message tells it. */
  rebuild?: boolean;
  /** When the turn began that has not ended yet; still there after a start of the app, that turn was cut off. */
  openTurnAt?: number | null;
  /** Pinned as a card: what it is about and how far it is. */
  summary?: string | null;
  /** Optional cumulative USD cost snapshot for the session (fallback when token count is absent, `#47`). */
  totalCostUsd?: number;
  updatedAt: number;
}

export interface ComposerAttachment {
  id: string;
  name: string;
  /** "" for a picture that goes to the folder with the message. */
  remotePath: string;
  size: number;
  mimeType: string;
  /** What the user has drawn on it; it is put into the picture when the message goes out. */
  drawing?: Drawing;
  /** Set then. */
  drawn?: DrawnPicture;
}

export interface WorktreeDetectResult {
  gitInstalled: boolean;
  isGitRepo: boolean;
  isInsideWorktree: boolean;
  repoRel?: string;
}

export interface SavepointEntry {
  commit: string;
  kind: string;
  label: string;
  /** Demo only; the node does not report it. */
  created_at?: string;
  anchor?: string | null;
  /** On `after-edit`: the snapshot from the start of that turn. */
  baselineCommit?: string;
}

export interface SavepointChangedPaths {
  paths: string[];
  insertions: number;
  deletions: number;
}

export interface AwbPluginItem {
  /** Its folder on the server. */
  path?: string;
  /** What can be called of it, by the names the agent knows; missing if the server did not say. */
  commands?: Array<{ name: string; description?: string }>;
  name: string;
  marketplace?: string;
  description?: string;
  version?: string;
  enabled: boolean;
  sourceUrl?: string;
}

export interface AwbSkillItem {
  name: string;
  scope: "user" | "project";
  path?: string;
  description?: string;
  content?: string;
  enabled: boolean;
}

/** What the server is told of a schedule that outside events start (`/me/solo-webhooks`). */
export interface SoloWebhookTrigger {
  /** The schedule's id for the server, which takes UUIDs only. */
  id: string;
  /** Another sender is another connection, with an address and a secret of its own. */
  connectionId: string;
  /** Counts up with every change: the server ignores what is older. */
  revision: number;
  source: "github" | "generic";
  /** None: every event of the sender. */
  events: string[];
}

export interface SoloAutomationItem {
  id: string;
  name: string;
  workspaceUri: string;
  engine: AgentEngine;
  model?: string;
  effort?: string;
  mode: "agent" | "script";
  timeoutSeconds?: number;
  fastMode?: boolean;
  triggerMode?: "automatic" | "manually" | "webhook";
  runOnce?: boolean;
  runSessionMode?: "fresh" | "persistent" | "bound";
  silentIfNoop?: boolean;
  boundSessionId?: string | null;
  cron: string;
  /** The IANA zone `cron` is meant in; without one, wherever this computer is. */
  timezone?: string;
  /** So long after the last run has ended, instead of `cron`. */
  intervalMs?: number;
  /** Since when the interval counts while there was no run yet. */
  intervalFrom?: number;
  webhook?: SoloWebhookTrigger;
  prompt: string;
  enabled: boolean;
  /** From then on it does not start by itself any more. */
  expiresAt?: number;
  lastRunAt?: string | null;
}

export interface SubagentSettings {
  codexSmartSubagentRouting?: boolean;
}

export interface SubscriptionUsageWindow {
  label: string;
  utilization: number;
  resetsAt?: string | null;
}

export interface TeamUsageOverview {
  totalRuns: number;
  completedRuns: number;
  activeEmployees: number;
  avgDurationSec: number;
  employeeActivity: Array<{
    employeeId: string;
    employeeName: string;
    runs: number;
  }>;
}

export interface TeamSpaceItem {
  id: string;
  name: string;
  slug: string;
  role: string;
  issue_prefix: string;
  icon?: string;
  description?: string;
  context?: string;
  settings?: Record<string, unknown>;
  pinned?: boolean;
  unread_count?: number;
}

export interface TeamActorEntry {
  id: string;
  name: string;
  display_name?: string;
  avatar_url?: string | null;
  role?: string;
  status?: string;
  /** Archived or deleted (employees). */
  former?: boolean;
}

export interface TeamSquadEntry {
  id: string;
  name: string;
  member_ids?: string[];
}

export interface TeamStatusEntry {
  id: string;
  key?: string;
  name: string;
  description?: string;
  category?: "unstarted" | "started" | "done" | "closed" | string;
  color?: string;
  is_system?: boolean;
  position?: number;
  archived_at?: string | null;
}

export interface TeamLabelEntry {
  id: string;
  name: string;
  color?: string;
  description?: string;
  resource_type?: "issue" | "skill";
  usage_count?: number;
  updated_at?: string;
}

export interface TeamProjectEntry {
  id: string;
  name: string;
  status?: string;
}

export interface TeamInboxEntry {
  id: string;
  issue_id: string;
  title: string;
  identifier: string;
  status_name: string;
  status_key?: string;
  status_category?: string | null;
  priority: "urgent" | "high" | "medium" | "low" | "none";
  unread: boolean;
  summary: string;
  updated_at: string;
  created_at?: string;
  type?: string;
  actor_type?: string | null;
  actor_id?: string | null;
  actor_name?: string;
  failed?: boolean;
  failure_text?: string;
  snoozed_until?: string | null;
  can_unsubscribe_archive?: boolean;
  /** What a digital employee was asked to create, on `quick_create_failed` entries. */
  quick_create?: { prompt: string; run_id: string; employee_id: string; has_source_context: boolean } | null;
  goal_id?: string | null;
  goal_title?: string | null;
  goal_status?: string | null;
  details?: Record<string, unknown> | null;
  landing?: { kind: "comment" | "run"; id: string } | null;
}

/** Wire shape of `trigger_outcomes[]` (server `triggers.py:_outcome`, upstream `issues/types.ts` `TriggerOutcome`). */
export interface TeamCommentTriggerOutcome {
  target_type: string;
  target_id: string;
  status: "queued" | "coalesced" | "deferred" | "steered" | "blocked";
  reason_code: string;
  /** Local display fallback only; the server sends ids and names come from the space catalog. */
  target_name?: string;
}

export interface TeamCommentEntry {
  id: string;
  issue_id: string;
  author_id?: string;
  author_name: string;
  author_type: "member" | "employee" | "squad" | "system";
  /** `system`: written by the platform, by a digital employee's name when a run of theirs failed. */
  kind?: "comment" | "progress_update" | "system";
  /** The run that wrote it. */
  source_run_id?: string | null;
  content: string;
  revision?: number;
  updated_at?: string;
  parent_id?: string | null;
  thread_root_id?: string | null;
  resolved_at?: string | null;
  resolved_by_type?: string | null;
  resolved_by_id?: string | null;
  conclusion_comment_id?: string | null;
  deleted_at?: string | null;
  reactions?: Record<string, number>;
  reacted_emojis?: string[];
  attachments?: TeamIssueAttachmentItem[];
  created_at: string;
}

export interface TeamIssueAttachmentItem {
  id: string;
  blob_id?: string;
  filename: string;
  content_type?: string;
  size_bytes?: number;
  /** Placed inside the text (`attachment://<blob_id>`), so it is not listed again as a card. */
  embedded?: boolean;
  /** `member:<id>` or `employee:<id>`. */
  uploader?: string;
}

export interface SourceContextAttachment {
  id: string;
  blob_id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  embedded?: boolean;
}

export interface SourceContextIssueSnapshot {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  attachments: SourceContextAttachment[];
}

export interface SourceContextComment {
  id: string;
  parent_id: string | null;
  content: string;
  author: { type: string; id: string; name: string };
  created_at: string;
  attachments: SourceContextAttachment[];
  deleted?: boolean;
}

/** `GET /team/v1/comments/{id}/sub-issue-preview` (`source_context.py`). */
export interface SourceContextPreview {
  source_issue: SourceContextIssueSnapshot;
  comment_thread: SourceContextComment[];
  anchor_comment_id: string;
  capture_token: string;
}

/** `source_context` of an issue created from a comment: the snapshot plus what changed since. */
export interface TeamIssueSourceContext {
  id: string;
  captured_at: string;
  display_state: "unchanged" | "changed" | "unavailable" | "deleted";
  source_issue_state: string;
  can_open_current_source: boolean;
  anchor_comment_state: string;
  change_reasons: string[];
  change_details: {
    changed_comment_ids: string[];
    added_comments: SourceContextComment[];
    removed_comment_ids: string[];
    description_attachment_changes: Array<{ kind: "added" | "removed"; attachment_id: string; filename: string }>;
  };
  snapshot: Omit<SourceContextPreview, "capture_token">;
  current_source: { issue_id: string; anchor_comment_id: string; identifier: string } | null;
  source_author_state: Array<{ type: string; id: string; captured_name: string; current_name?: string; state: string }>;
}

export interface TeamIssueDetail {
  id: string;
  space_id: string;
  identifier: string;
  title: string;
  description: string;
  status_id?: string;
  status_key?: string;
  status_name: string;
  status_category?: string | null;
  priority: "urgent" | "high" | "medium" | "low" | "none";
  assignee_id?: string;
  assignee_type?: "member" | "employee" | "squad";
  assignee_name: string;
  creator_id?: string;
  creator_type?: "member" | "employee" | "system";
  project_id?: string | null;
  goal_id?: string | null;
  parent_issue_id?: string | null;
  /** Step of a sub-issue within its parent, from 1 up. */
  stage?: number | null;
  start_date?: string | null;
  due_date?: string | null;
  label_ids?: string[];
  meta?: Record<string, string>;
  properties?: Record<string, unknown>;
  revision?: number;
  attachments?: TeamIssueAttachmentItem[];
  reactions?: Record<string, number>;
  reacted_emojis?: string[];
  archived_at?: string | null;
  unblock?: {
    owner_type?: string;
    owner_id?: string;
    owner_name?: string;
    ask?: string;
    issues?: Array<{ issue_id: string; identifier: string; title?: string; status?: string }>;
  } | null;
  source_context?: TeamIssueSourceContext | null;
  created_at?: string;
  updated_at: string;
  comments: TeamCommentEntry[];
}

export type TeamIssueViewMode = "board" | "list" | "table" | "swimlanes" | "gantt";

/** One of the merge requests linked to an issue, as lists of issues carry it. */
export interface IssueMergeRequest {
  id: string;
  number: number;
  state: "open" | "draft" | "merged" | "closed";
  title: string;
  html_url: string;
  repo: string;
}

export interface TeamIssueSummary {
  id: string;
  space_id: string;
  identifier: string;
  title: string;
  description?: string;
  status_id?: string;
  status_key?: string;
  status_name: string;
  status_category?: string | null;
  priority: "urgent" | "high" | "medium" | "low" | "none";
  assignee_id?: string;
  assignee_type?: "member" | "employee" | "squad";
  assignee_name: string;
  creator_id?: string;
  creator_type?: "member" | "employee" | "squad";
  /** The member a digital employee created it for. */
  requester_id?: string;
  project_id?: string;
  goal_id?: string | null;
  parent_issue_id?: string | null;
  stage?: number | null;
  label_ids?: string[];
  start_date?: string | null;
  due_date?: string | null;
  created_at?: string;
  updated_at: string;
  position?: number;
  /** Goes up with each change. */
  revision?: number;
  child_progress?: { done: number; total: number } | null;
  archived_at?: string | null;
  subscribed?: boolean;
  unread?: boolean;
  meta?: Record<string, string>;
  /** Values of the custom properties, by their ids. */
  properties?: Record<string, unknown>;
  /** The latest three; how many there are in all, and whether of more than one repository. */
  merge_requests?: IssueMergeRequest[];
  merge_request_count?: number;
  merge_requests_span_repos?: boolean;
}

export interface TeamGoalPauseDetail {
  used?: number;
  budget?: number;
  due_date?: string;
  run_id?: string;
  question?: string;
  employee_id?: string;
  condition?: string;
  detail?: string;
  summary?: string;
  tried?: string;
  options?: string[];
  recommendation?: string;
  partial?: string;
  count?: number;
  failure_reason?: string;
  error?: string;
}

export interface TeamGoalBlocker {
  issue_id: string;
  identifier: string;
  title: string;
  owner_type?: "member" | "employee" | null;
  owner_id?: string | null;
  ask?: string;
  waiting?: string[];
}

export interface TeamGoalEvaluationItem {
  condition: string;
  met: boolean;
  evidence: string;
}

export interface TeamGoalEvaluation {
  verdict: "met" | "not_met" | "stop" | string;
  items: TeamGoalEvaluationItem[];
  summary?: string;
  iteration?: number;
  run_id?: string | null;
  at?: string;
}

export interface TeamGoalLedgerEntry {
  id: string;
  goal_id: string;
  kind: "milestone" | "attempt" | "fact";
  title: string;
  detail: string;
  status: string;
  parent_id: string | null;
  position: number;
  iteration_id: string | null;
  author_type?: string;
  author_id?: string;
  author_name?: string;
  created_at?: string;
  updated_at?: string;
}

export interface TeamGoalLedger {
  milestones: TeamGoalLedgerEntry[];
  attempts: TeamGoalLedgerEntry[];
  facts: TeamGoalLedgerEntry[];
}

export interface TeamGoalNext {
  action: "continue" | "wait";
  issues?: string[];
  until?: string | null;
  reason?: string;
}

export interface TeamGoalIteration {
  id: string;
  seq: number;
  role: "work" | "restart" | "escalate" | string;
  run_id?: string | null;
  evaluation_run_id?: string | null;
  reasons?: string[];
  phase: "running" | "work" | "evaluating" | "done" | "abandoned" | string;
  submission?: string;
  passed?: number;
  total?: number;
  progress?: boolean;
  next?: TeamGoalNext | null;
  tokens?: number;
  started_at?: string;
  finished_at?: string | null;
  verdict?: {
    verdict: string;
    items: TeamGoalEvaluationItem[];
    summary?: string;
  } | null;
}

export interface TeamGoalUsage {
  used_tokens: number;
  budget_limit?: number | null;
  cost_usd?: number;
  run_count?: number;
  /** Tokens of the last 24 hours. */
  burn_per_day?: number;
}

export interface TeamGoalItem {
  id: string;
  title: string;
  status: "waiting" | "active" | "running" | "achieved" | "cancelled" | "paused";
  progress: number;
  owner_name: string;
  owner_type?: "employee" | "squad" | "member";
  owner_id?: string;
  summary: string;
  description?: string;
  done_when?: string;
  scope?: string;
  constraints?: string;
  stop_if?: string;
  token_budget?: number | null;
  paused?: boolean;
  paused_at?: string | null;
  pause_reason?: string | null;
  pause_detail?: TeamGoalPauseDetail | null;
  situation?: "stalled" | "waiting" | null;
  blockers?: TeamGoalBlocker[];
  iteration_count?: number;
  iterations?: TeamGoalIteration[];
  ledger?: TeamGoalLedger | null;
  evaluation?: TeamGoalEvaluation | null;
  usage?: TeamGoalUsage | null;
  evaluated?: { met: number; total: number } | null;
  due_date?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface TeamProjectDetail {
  id: string;
  name: string;
  /** A sign; "" for the folder all projects have at first. */
  icon?: string;
  status: string;
  priority?: "urgent" | "high" | "medium" | "low" | "none";
  lead_name: string;
  lead_type?: "member" | "employee" | null;
  lead_id?: string | null;
  visibility?: "workspace" | "private";
  workflow_id?: string | null;
  open_issues: number;
  issue_count?: number;
  done_count?: number;
  cancelled_count?: number;
  resource_count?: number;
  start_date?: string | null;
  due_date?: string | null;
  created_at?: string;
  last_activity_at?: string;
  archived_at?: string | null;
  summary: string;
}

export interface TeamAutopilotWebhookCondition {
  path: string;
  op: "equals" | "not_equals" | "contains" | "in" | "exists";
  value?: string | number | boolean;
  values?: Array<string | number | boolean>;
  ignore_case?: boolean;
}

export interface TeamAutopilotWebhookEventFilter {
  event: string;
  actions?: string[];
  conditions?: TeamAutopilotWebhookCondition[];
}

export interface TeamAutopilotTrigger {
  id: string;
  kind: "schedule" | "webhook";
  enabled: boolean;
  label?: string | null;
  cron_expression?: string | null;
  timezone?: string | null;
  next_run_at?: string | null;
  webhook_token_hint?: string | null;
  webhook_token?: string | null;
  webhook_path?: string | null;
  webhook_url?: string | null;
  has_signing_secret?: boolean;
  signing_secret_hint?: string | null;
  event_filters?: TeamAutopilotWebhookEventFilter[];
}

export interface TeamAutopilotTriggerCreateInput {
  kind: "schedule" | "webhook";
  enabled?: boolean;
  label?: string;
  cron_expression?: string;
  timezone?: string;
  event_filters?: TeamAutopilotWebhookEventFilter[];
  signing_secret?: string;
}

export interface TeamAutopilotRuleVersion {
  id: string;
  created_at: string;
  actor_type?: string;
  actor_id?: string;
  actor_name: string;
  on_behalf_of_name?: string | null;
  changed: string[];
  config_summary?: {
    assignee_type?: string;
    assignee_id?: string;
    status?: string;
    execution_mode?: string;
  };
}

export interface TeamAutopilotPatchInput {
  title?: string;
  description?: string;
  assignee_type?: "employee" | "squad" | "member";
  assignee_id?: string;
  project_id?: string | null;
  execution_mode?: "create_issue" | "run_only";
  issue_title_template?: string;
  subscriber_ids?: string[];
  enabled?: boolean;
  status?: "active" | "paused";
}

export interface TeamAutopilotItem {
  id: string;
  name: string;
  description?: string;
  schedule: string;
  timezone?: string | null;
  enabled: boolean;
  status?: "active" | "paused" | "archived";
  execution_mode?: "create_issue" | "run_only";
  assignee_type?: "employee" | "squad" | "member";
  assignee_id?: string;
  project_id?: string | null;
  project_title?: string | null;
  issue_title_template?: string | null;
  subscribers?: Array<{ id: string; name: string }>;
  collaborators?: Array<{ id: string; name: string }>;
  pause_reason?: string | null;
  creator_id?: string;
  creator_name?: string;
  trigger_kinds?: Array<"schedule" | "webhook">;
  triggers?: TeamAutopilotTrigger[];
  rule_versions?: TeamAutopilotRuleVersion[];
  last_run_at?: string | null;
  next_run_at?: string | null;
  last_run_status: string;
  last_run_issue_id?: string | null;
  last_run_failure_reason?: string | null;
  last_run_failure_code?: string | null;
  last_run_active?: boolean;
  created_at?: string;
  can_write?: boolean;
  employee_name: string;
  /** One-time plaintext webhook secret returned only on POST `/spaces/:id/autopilots` with a webhook trigger. */
  created_webhook?: {
    trigger_id: string;
    webhook_token: string;
    webhook_path: string;
    webhook_url: string;
  } | null;
}

export interface TeamEmployeeStarter {
  label: string;
  prompt: string;
}

export interface TeamEmployeeDetail {
  id: string;
  name: string;
  display_name: string;
  avatar?: string | null;
  engine: AgentEngine;
  model: string;
  role: string;
  status: "online" | "busy" | "idle" | "archived";
  number?: number;
  owner_id?: string;
  owner_name?: string;
  is_owner?: boolean;
  can_manage?: boolean;
  can_invoke?: boolean;
  is_space_admin?: boolean;
  description?: string;
  instructions?: string;
  effort?: string;
  access?: "private" | "space" | "members";
  access_members?: string[];
  max_concurrent?: number;
  memory_enabled?: boolean;
  ssh_enabled?: boolean;
  docs_enabled?: boolean;
  host_enabled?: boolean;
  allow_manage_employees?: boolean;
  system_key?: "beatrice" | null;
  starters?: TeamEmployeeStarter[];
  /** The skills of the space it was given. */
  skills?: Array<{ id: string; name: string; enabled: boolean }>;
  /** Its own MCP servers; `null` for those who may not see them. */
  mcp_config?: Record<string, unknown> | null;
  /** There are some, but they are not shown to this user. */
  mcp_config_redacted?: boolean;
  archived_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface TeamSquadDetail {
  id: string;
  name: string;
  description: string;
  member_ids: string[];
  leader_id?: string;
  leader_name?: string;
  creator_id?: string;
  creator_name?: string;
  member_count?: number;
  /** The first three, the leader before the others; `member_ids` may hold only these. */
  member_preview?: Array<{ member_type: "employee" | "member"; member_id: string; name: string }>;
  collaboration_mode?: "leader" | "direct";
  instructions?: string;
  avatar?: string;
  can_manage?: boolean;
  archived_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface TeamSquadMemberDetail {
  member_type: "employee" | "member";
  member_id: string;
  name: string;
  role: string;
  avatar?: string | null;
}

export interface TeamSkillEmployeeBinding {
  id: string;
  name: string;
  enabled: boolean;
  can_manage: boolean;
}

export interface TeamSkillOrigin {
  type: "manual" | "github" | "skills_sh" | "clawhub" | "runtime_local" | "solo";
  source_url?: string;
  employee_id?: string;
  provider?: string;
  source_path?: string;
}

export interface TeamSkillItem {
  id: string;
  space_id?: string;
  name: string;
  description: string;
  content: string;
  version?: number;
  origin?: TeamSkillOrigin | null;
  created_by?: string;
  created_by_name?: string;
  created_at?: string;
  employee_count?: number;
  can_manage?: boolean;
  labels?: Array<{ id: string; name: string; color?: string }>;
  updated_at: string;
}

export interface TeamSkillDetail extends TeamSkillItem {
  files: TeamSkillFile[];
  employees: TeamSkillEmployeeBinding[];
}

export interface TeamChatSession {
  id: string;
  employee_id: string;
  employee_name: string;
  employee_archived?: boolean;
  can_invoke?: boolean;
  title: string;
  project_id?: string | null;
  issue_id?: string | null;
  status?: "active" | "archived";
  unread_count: number;
  has_unread?: boolean;
  pinned?: boolean;
  pinned_at?: string | null;
  archived?: boolean;
  last_message?: {
    role: string;
    content: string;
    failure_reason?: string | null;
    created_at?: string;
  } | null;
  created_at?: string;
  updated_at: string;
}

export interface TeamChatMessage {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  author_name: string;
  content: string;
  run_id?: string | null;
  wakeup_id?: string | null;
  file_snapshot?: string | null;
  file_snapshot_end?: string | null;
  native_output?: boolean;
  failure_reason?: string | null;
  failure_dismissed?: boolean;
  elapsed_ms?: number | null;
  quick_actions?: Array<{ label: string; prompt: string; primary?: boolean }>;
  attachments?: TeamIssueAttachmentItem[];
  created_at: string;
}

export interface TeamSpaceMember {
  user_id: string;
  username: string;
  display_name: string;
  role: "owner" | "admin" | "member" | "guest";
  kind?: "human" | "ai";
  avatar?: string | null;
  created_at?: string;
}

export interface TeamWorkflowItem {
  id: string;
  space_id: string;
  name: string;
  description: string;
  is_default?: boolean;
  owner_id?: string | null;
  project_ids?: string[];
  steps: Array<{
    status_key: string;
    handler_type?: string;
    handler?: { type: "none" | "employee" | "member" | "squad" | "project_lead"; id?: string };
    instructions?: string;
    next_status_key?: string;
    back_status_key?: string;
  }>;
}

export type QuickActionVisibility = "private" | "public";
export type QuickActionTargetType = "" | "employee" | "squad";

export interface TeamQuickActionItem {
  id: string;
  space_id: string;
  name: string;
  description: string;
  visibility: QuickActionVisibility;
  target_type: QuickActionTargetType;
  target_id: string;
  target_name?: string;
  target_missing?: boolean;
  target_public?: boolean;
  created_by?: string;
  use_count?: number;
  updated_at?: string;
  prompt: string;
  status?: "active" | "archived";
}

export interface TeamMcpServerItem {
  id: string;
  space_id: string;
  name: string;
  transport: string;
  config?: Record<string, unknown>;
  enabled?: boolean;
  employee_count?: number;
}

export interface TeamIssueWakeup {
  id: string;
  issue_id: string;
  schedule: string;
  instruction: string;
  enabled: boolean;
  kind?: "at" | "cron" | "every" | "event" | string;
  mode?: "once" | "continuous" | string;
  status?: string;
  revision?: number;
  at?: string | null;
  next_fire_at?: string | null;
  cron_expression?: string | null;
  timezone?: string | null;
  interval_seconds?: number | null;
  event_types?: string[];
  condition?: Record<string, unknown> | null;
  expires_at?: string | null;
  expires_in_seconds?: number | null;
  expiry_seconds?: number | null;
  on_timeout?: "wake" | "end" | string;
  max_fires?: number | null;
  fire_count?: number;
  employee_id?: string | null;
  employee_name?: string | null;
  filter_actor_type?: string | null;
  filter_actor_id?: string | null;
  filter_actor_name?: string;
  filter_employee_id?: string | null;
  filter_employee_name?: string;
  filter_run_id?: string | null;
  disabled_at?: string | null;
  timed_out_at?: string | null;
  paused_reason?: "max_fires" | "loop" | "rate" | string | null;
  last_run_id?: string | null;
  last_run_status?: string | null;
  last_error?: string | null;
  last_checkin_note?: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  /** A digital employee made it, for whoever is named above. */
  created_by_employee?: boolean;
  source?: string | null;
  source_employee_name?: string;
}

/** What only GitLab knows is left out until it was asked. */
export interface TeamIssuePullRequest {
  id: string;
  title: string;
  url: string;
  state: "open" | "draft" | "merged" | "closed" | string;
  number?: number;
  /** `group/name`, and the name by itself. */
  repo?: string;
  repo_name?: string;
  author_login?: string;
  ci_state?: "passed" | "failed" | "pending";
  ci_url?: string;
  /** Text: it may be `1000+`. */
  changed_files?: string;
  line_stats?: { additions: number; deletions: number };
  merge_status?: "mergeable" | "conflict" | "behind" | "blocked";
  link_source?: "manual" | "title" | "branch" | "auto";
}

export interface TeamIssuePrAutoComplete {
  state?: string;
  pull_request_ids?: string[];
  pull_requests?: string;
  issue_disabled: boolean;
  workspace_enabled: boolean;
  target_status?: string;
  target_status_name?: string;
}

export interface TeamIssuePullRequestsBundle {
  pull_requests: TeamIssuePullRequest[];
  auto_complete?: TeamIssuePrAutoComplete;
}

export interface TeamGoalRun extends TeamIssueRunItem {
  created_at: string;
}

export interface TeamGoalComment {
  id: string;
  author_name: string;
  content: string;
  created_at: string;
}

export interface TeamProjectProgressHistoryPoint {
  date: string;
  scope: number;
  completed: number;
  started: number;
}

export interface TeamProjectDistributionItem {
  key: string;
  count: number;
  completed: number;
}

export interface TeamProjectProgress {
  total: number;
  scope?: number;
  completed: number;
  in_progress: number;
  started?: number;
  cancelled?: number;
  percent: number;
  history?: TeamProjectProgressHistoryPoint[];
  completion_date?: string | null;
  assignees?: TeamProjectDistributionItem[];
  labels?: TeamProjectDistributionItem[];
}

export interface TeamProjectActivityIssueRef {
  id: string;
  identifier?: string;
  title?: string;
  status?: string;
  status_category?: string | null;
}

export interface TeamProjectActivity {
  id: string;
  actor_name: string;
  actor_id?: string | null;
  actor_type?: string | null;
  action?: string;
  details?: Record<string, unknown> | null;
  issue?: TeamProjectActivityIssueRef | null;
  summary: string;
  created_at: string;
}

export interface TeamAutopilotRunAttempt {
  run_id: string;
  status: string;
  at: string;
  completed_at: string | null;
  failure_code: string | null;
  failure_reason: string | null;
}

export interface TeamAutopilotPayloadConditionFailure {
  filter_index: number;
  condition_index: number;
  condition: Record<string, unknown>;
  actual_values: string[];
  missing: boolean;
  truncated: boolean;
}

export interface TeamAutopilotDeliveryDetail {
  selected_headers: Record<string, string | boolean> | null;
  payload_condition_failure?: TeamAutopilotPayloadConditionFailure | null;
  raw_body: string | null;
  response_body: string | null;
}

export interface TeamAutopilotRun {
  id: string;
  status: "running" | "succeeded" | "failed" | "stopped" | "skipped" | "rejected" | "issue_created" | "completed" | "ignored" | string;
  started_at: string;
  summary: string;
  source?: "schedule" | "webhook" | "manual" | string;
  run_id?: string | null;
  run_status?: string | null;
  issue_id?: string | null;
  issue_identifier?: string | null;
  issue_title?: string | null;
  retry_run_id?: string | null;
  failure_code?: string | null;
  failure_reason?: string | null;
  reason_code?: string | null;
  result?: string | null;
  event?: string | null;
  dedupe_key?: string | null;
  replayed_from?: string | null;
  triggered_at?: string | null;
  completed_at?: string | null;
  last_attempt_at?: string | null;
  attempts?: TeamAutopilotRunAttempt[];
  trigger_payload?: unknown;
  signature_status?: "not_required" | "valid" | "invalid" | "missing" | null;
  response_status?: number | null;
  attempt_count?: number | null;
  last_received_at?: string | null;
  active?: boolean;
}

export interface TeamSkillFile {
  id?: string;
  path: string;
  size: number;
  content?: string;
  updated_at?: string;
}

export interface TeamSkillVersion {
  version: number;
  name?: string;
  description?: string;
  summary: string;
  author_name?: string;
  created_by_type?: "member" | "employee" | "system";
  restored_from_version?: number | null;
  content_size?: number;
  file_count?: number;
  created_at: string;
  content: string;
  files?: Array<{ path: string; content: string }>;
}

export interface TeamTemplateItem {
  id: string;
  name: string;
  description: string;
  category: string;
  employees_count: number;
  skills_count: number;
  version?: number;
  source_space_id?: string;
  source_space_name?: string;
  published_by?: string;
  published_by_name?: string;
  can_withdraw?: boolean;
  install_count?: number;
  summary?: Partial<Record<string, number>>;
}

export interface TeamTemplatePreviewBinding {
  key: string;
  kind: string;
  name: string;
  required?: boolean;
  workflow_key?: string;
}

export interface TeamTemplatePreviewItem {
  kind: string;
  key: string;
  name: string;
  new_name?: string;
  conflict?: boolean;
  existing_id?: string | null;
  needs?: string[];
  bindings?: TeamTemplatePreviewBinding[];
  engine?: "claude" | "codex";
  env_keys?: string[];
}

export interface TeamTemplatePreview {
  template_id: string;
  version?: number;
  items: TeamTemplatePreviewItem[];
  existing?: Record<string, Array<{ id: string; name: string }>>;
}

export interface TeamTemplateUndoResult {
  id: string;
  status: string;
  removed: Array<{ kind: string; id: string; name: string }>;
  kept: Array<{ kind: string; id: string; name: string; reason: string }>;
}

export interface TeamTemplateInstallRecord {
  id: string;
  template_id: string;
  template_name: string;
  template_version?: number;
  latest_version?: number | null;
  installed_by_name?: string;
  installed_at: string;
  undone?: boolean;
  items?: Array<{ kind: string; id: string; name: string; present: boolean }>;
}

export interface WorkspaceGrepMatch {
  path: string;
  line: number;
  text: string;
}

export type GitStatusDecorationKind = "untracked" | "added" | "modified" | "deleted" | "renamed";

export interface WorkspaceGitStatusFile {
  path: string;
  kind: GitStatusDecorationKind;
}

export interface TeamPinRecord {
  id: string;
  pin_id?: string;
  item_type?: "issue" | "project" | "view";
  identifier: string;
  title: string;
  unread?: boolean;
  status?: string;
  status_category?: string | null;
  status_color?: string;
  icon?: string;
  visibility?: "workspace" | "private";
  view_scope?: "issues" | "my";
}

export interface TeamRunUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cost_usd: number;
  /** `null` for a model without a price. */
  cost_breakdown: { input_usd: number; output_usd: number; cache_read_usd: number; cache_write_usd: number; cache_savings_usd: number } | null;
}

export interface TeamIssueRunItem {
  id: string;
  issue_id: string;
  employee_id?: string;
  employee_name: string;
  status: "queued" | "running" | "dispatched" | "completed" | "failed" | "cancelled" | string;
  started_at: string;
  dispatched_at?: string;
  completed_at?: string;
  duration_ms?: number;
  tokens?: number;
  cost_usd?: number;
  /** What `tokens` and `cost_usd` are made of; none for a run that left no record. */
  usage?: TeamRunUsage;
  model?: string;
  branch_name?: string | null;
  trigger_source?: string;
  /** The beginning of what set it off. */
  trigger_summary?: string | null;
  trigger_actor?: { id: string; type: string };
  /** Of a run for a sub-issue, where those are asked for too. */
  source_issue?: { id: string; title: string; identifier: string };
  trigger_comment_id?: string | null;
  coalesced_comment_ids?: string[];
  wait_reason?: string | null;
  failure_reason?: string | null;
  error?: string | null;
  timeline_output?: string | null;
  summary?: string;
}

