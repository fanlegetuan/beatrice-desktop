/**
 * [INPUT] `SessionImport` (`beatrice-native`), `nodeClient` (`fetchWhoami`, `getNodeWorkspace`, `createNodeWorkspace`, `createNodeSession`, `setNodeSessionResume`), `workspaceFsApi` (`buildServerTranscriptPath`, `operatorPutFile`, `importDirectoryIntoNewWorkspace`), `coreSignals`
 * [OUTPUT] Account-epoch-guarded local Claude Code / Codex session scan & AWB import store + helpers (`buildImportListItems`, `scanLocalAgentSessionsAction`, `importSelectedSessionsAction`)
 * [POS] `src/state/` — mirrors upstream Electron `SessionImportSection.tsx`, `main/localDb/ipc/session-import.ts`, and `main/awb/importedSessionResume.ts`
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal } from "nsh";
import { SessionImport } from "beatrice-native";
import {
  capabilitiesByEngine,
  connectionMode,
  credentials,
  messagesBySession,
  realPersister,
  refreshCurrentCredentials,
  registerAccountResetHook,
  sessions,
  workspaces,
} from "./app/coreSignals";
import {
  captureAccountOwnership,
  getAuthEpoch,
  isAccountOwnershipCurrent,
  isAuthEpochCurrent,
} from "./authEpoch";
import { reportSilentError } from "./diagnosticsStore";
import { ensureModelCatalog } from "./modelCatalogStore";
import {
  createNodeSession,
  createNodeWorkspace,
  fetchWhoami,
  getNodeWorkspace,
  setNodeSessionResume,
} from "../transport/nodeClient";
import {
  buildServerTranscriptPath,
  importDirectoryIntoNewWorkspace,
  operatorPutFile,
} from "../transport/nodeM3/workspaceFsApi";
import type { AgentEngine, SoloMessage, SoloSessionItem, SoloWorkspaceItem } from "../transport/types";
import { base64ToBytes } from "../utils/base64";
import { messageOf } from "../utils/errors";

export type ImportSource = "codex" | "claude";
export type SourceFilter = "all" | ImportSource;
export type PlacementFilter = "all" | "project" | "dialogue";

export interface ImportCandidate {
  key: string;
  source: ImportSource;
  id: string;
  title: string;
  cwd: string;
  updatedAt: string;
  archived: boolean;
  sidebarBucket: "project" | "dialogue";
  projectDir: string | null;
  sourceFile: string;
}

export interface SessionImportScanResult {
  sources: {
    codexHomes: string[];
    claudeRoots: string[];
  };
  candidates: ImportCandidate[];
  rejected: {
    codex: number;
    claude: number;
    existing: number;
  };
}

export interface ExtractedLocalSessionMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: number;
}

export interface LocalSessionPayload {
  source: ImportSource;
  sourceFile: string;
  rawJsonl: string;
  messages: ExtractedLocalSessionMessage[];
}

export interface CollectedLocalProjectFiles {
  uploadable: boolean;
  dirName: string;
  files: Array<{ relPath: string; dataB64: string; size: number }>;
  skippedCount: number;
  truncated: boolean;
}

export interface ImportUploadFailure {
  dir: string;
  count: number;
  message: string;
}

export interface ImportProgress {
  name: string;
  index: number;
  total: number;
}

export interface SessionImportOutcome {
  inserted: number;
  updated: number;
  failures: ImportUploadFailure[];
}

export type ImportListItem =
  | { type: "project"; key: string; items: ImportCandidate[]; updatedAtMs: number }
  | { type: "dialogue"; key: string; item: ImportCandidate; updatedAtMs: number };

export const sessionImportScan = signal<SessionImportScanResult | null>(null);
export const sessionImportScanning = signal(false);
export const sessionImportImporting = signal(false);
export const sessionImportProgress = signal<ImportProgress | null>(null);

export interface SessionImportNativeBridge {
  scan: () => SessionImportScanResult;
  readPayload: (source: ImportSource, sourceFile: string) => LocalSessionPayload;
  collectProjectFiles: (dirPath: string) => CollectedLocalProjectFiles;
}

let nativeBridgeOverride: SessionImportNativeBridge | null = null;

/** Injects deterministic local filesystem fixtures during protocol/UI tests (`null` restores `beatrice-native`). */
export function setSessionImportBridgeForTesting(bridge: SessionImportNativeBridge | null): void {
  nativeBridgeOverride = bridge;
}

export function resetSessionImportState(): void {
  sessionImportScan.set(null);
  sessionImportScanning.set(false);
  sessionImportImporting.set(false);
  sessionImportProgress.set(null);
}

registerAccountResetHook(resetSessionImportState);

export function pathBasename(raw: string): string {
  const cleaned = raw.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

function projectCompareKey(dir: string): string {
  return dir.trim().replace(/[\\/]+$/, "").toLowerCase();
}

export function buildImportListItems(candidates: ReadonlyArray<ImportCandidate>): ImportListItem[] {
  const projectGroups = new Map<string, ImportCandidate[]>();
  const listItems: ImportListItem[] = [];

  for (const item of candidates) {
    if (item.sidebarBucket !== "project" || !item.projectDir) {
      listItems.push({
        type: "dialogue",
        key: `dialogue:${item.key}`,
        item,
        updatedAtMs: Date.parse(item.updatedAt) || 0,
      });
      continue;
    }
    const key = `project:${item.projectDir}`;
    const group = projectGroups.get(key);
    if (group) group.push(item);
    else projectGroups.set(key, [item]);
  }

  for (const [key, items] of projectGroups.entries()) {
    items.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
    listItems.push({
      type: "project",
      key,
      items,
      updatedAtMs: Date.parse(items[0]?.updatedAt ?? "") || 0,
    });
  }

  return listItems.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

async function defaultNativeScan(): Promise<SessionImportScanResult> {
  if (nativeBridgeOverride) return nativeBridgeOverride.scan();
  const raw = await SessionImport.scanLocalSessionsAsync();
  return JSON.parse(raw) as SessionImportScanResult;
}

async function defaultNativeReadPayload(
  source: ImportSource,
  sourceFile: string,
): Promise<LocalSessionPayload> {
  if (nativeBridgeOverride) return nativeBridgeOverride.readPayload(source, sourceFile);
  const raw = await SessionImport.readLocalSessionPayloadAsync(source, sourceFile);
  return JSON.parse(raw) as LocalSessionPayload;
}

async function defaultNativeCollectProjectFiles(
  dirPath: string,
): Promise<CollectedLocalProjectFiles> {
  if (nativeBridgeOverride) return nativeBridgeOverride.collectProjectFiles(dirPath);
  const raw = await SessionImport.collectLocalProjectFilesAsync(dirPath);
  return JSON.parse(raw) as CollectedLocalProjectFiles;
}

function alreadyImportedIdSet(): Set<string> {
  const set = new Set<string>();
  for (const s of sessions()) {
    set.add(s.id);
    if (s.resumeId) {
      set.add(`${s.engine === "codex" ? "codex" : "claude"}-${s.resumeId}`);
      set.add(s.resumeId);
    }
  }
  return set;
}

function defaultModelForEngine(engine: AgentEngine): string {
  const models = capabilitiesByEngine()[engine]?.availableModels ?? [];
  const preferred = models.find((m) => m.isDefault) ?? models[0];
  return preferred?.id ?? "";
}

function utf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text);
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) out.push(code);
    else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(out);
}

/** Read-only local Claude Code & Codex session scan (never mutates DB or sidebar). */
export async function scanLocalAgentSessionsAction(): Promise<SessionImportScanResult> {
  const startEpoch = getAuthEpoch();
  const liveCreds = credentials();
  const ownership = liveCreds ? captureAccountOwnership(liveCreds) : null;
  const stillOwned = () =>
    ownership ? isAccountOwnershipCurrent(ownership) : isAuthEpochCurrent(startEpoch);
  sessionImportScanning.set(true);
  try {
    const raw = await defaultNativeScan();
    if (!stillOwned()) {
      return {
        sources: { codexHomes: [], claudeRoots: [] },
        candidates: [],
        rejected: { codex: 0, claude: 0, existing: 0 },
      };
    }
    const existingIds = alreadyImportedIdSet();
    let skippedExisting = raw.rejected?.existing ?? 0;
    const filtered: ImportCandidate[] = [];
    for (const cand of raw.candidates ?? []) {
      const localId = `${cand.source}-${cand.id}`;
      if (existingIds.has(localId) || existingIds.has(cand.id)) {
        skippedExisting += 1;
        continue;
      }
      filtered.push(cand);
    }
    const result: SessionImportScanResult = {
      sources: {
        codexHomes: raw.sources?.codexHomes ?? [],
        claudeRoots: raw.sources?.claudeRoots ?? [],
      },
      candidates: filtered,
      rejected: {
        codex: raw.rejected?.codex ?? 0,
        claude: raw.rejected?.claude ?? 0,
        existing: skippedExisting,
      },
    };
    if (stillOwned()) {
      sessionImportScan.set(result);
    }
    return result;
  } finally {
    if (stillOwned()) {
      sessionImportScanning.set(false);
    }
  }
}

function ensureWorkspaceInStore(ws: SoloWorkspaceItem): void {
  const list = workspaces();
  if (list.some((item) => item.id === ws.id)) return;
  workspaces.set([ws, ...list]);
}

function uniqueWorkspaceName(baseName: string): string {
  const existing = new Set(workspaces().map((w) => w.id.toLowerCase()));
  const cleaned = baseName
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "imported-project";
  if (!existing.has(cleaned.toLowerCase())) return cleaned;
  for (let i = 2; i <= 99; i++) {
    const candidate = `${cleaned}-${i}`;
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
  return `${cleaned}-${Date.now().toString(36).slice(-4)}`;
}

/**
 * Imports user-checked Claude Code / Codex sessions into Beatrice:
 * - In Real mode: uploads existing local project folders as AWB workspaces (falling back to `default`),
 *   uploads native JSONL transcripts via `POST /fs/operator/put`, creates AWB sessions + binds `session_set_resume`,
 *   and hydrates local session/messages into SQLite.
 * - In Demo mode: imports locally into Demo workspaces/sessions cleanly.
 */
export async function importSelectedSessionsAction(
  items: ReadonlyArray<ImportCandidate>,
): Promise<SessionImportOutcome> {
  if (items.length === 0) return { inserted: 0, updated: 0, failures: [] };

  const startEpoch = getAuthEpoch();
  const mode = connectionMode();
  const creds = credentials();
  const ownership = creds ? captureAccountOwnership(creds) : null;
  const stillOwned = () =>
    ownership ? isAccountOwnershipCurrent(ownership) : isAuthEpochCurrent(startEpoch);
  const failures: ImportUploadFailure[] = [];
  let inserted = 0;
  let updated = 0;

  sessionImportImporting.set(true);
  sessionImportProgress.set(null);

  try {
    // 1. Group project dirs and map each item to its target workspaceId
    const targetWorkspaceByKey = new Map<string, string>();
    const projectGroups = new Map<string, { dir: string; items: ImportCandidate[] }>();

    for (const item of items) {
      if (item.sidebarBucket !== "project" || !item.projectDir) {
        targetWorkspaceByKey.set(item.key, "default");
        continue;
      }
      const key = projectCompareKey(item.projectDir);
      const group = projectGroups.get(key) ?? { dir: item.projectDir, items: [] };
      group.items.push(item);
      projectGroups.set(key, group);
    }

    let groupIndex = 0;
    const totalGroups = projectGroups.size;
    for (const group of projectGroups.values()) {
      groupIndex += 1;
      const baseName = pathBasename(group.dir);
      if (stillOwned()) {
        sessionImportProgress.set({ name: baseName, index: groupIndex, total: totalGroups });
      }
      if (mode === "real" && creds) {
        try {
          const collected = await defaultNativeCollectProjectFiles(group.dir);
          if (!stillOwned()) break;
          if (!collected.uploadable || collected.files.length === 0) {
            for (const it of group.items) targetWorkspaceByKey.set(it.key, "default");
          } else {
            const wsName = uniqueWorkspaceName(collected.dirName || baseName);
            const entries = collected.files.map((f) => ({
              relPath: f.relPath,
              bytes: base64ToBytes(f.dataB64),
            }));
            const res = await importDirectoryIntoNewWorkspace(
              creds,
              wsName,
              entries,
              async (name) => {
                const created = await createNodeWorkspace(creds, name, refreshCurrentCredentials);
                if (stillOwned()) {
                  ensureWorkspaceInStore(created);
                }
              },
              refreshCurrentCredentials,
              { shouldContinue: stillOwned },
            );
            for (const it of group.items) targetWorkspaceByKey.set(it.key, res.workspace);
          }
        } catch (err) {
          const message = messageOf(err);
          reportSilentError("sessionImport.uploadProject", err);
          failures.push({ dir: group.dir, count: group.items.length, message });
        }
      } else {
        const wsId = uniqueWorkspaceName(baseName);
        ensureWorkspaceInStore({
          id: wsId,
          name: baseName,
          kind: "awb",
          rootUri: `awb://${wsId}`,
          updatedAt: Date.now(),
        });
        for (const it of group.items) targetWorkspaceByKey.set(it.key, wsId);
      }
    }

    if (!stillOwned()) {
      return { inserted, updated, failures };
    }

    // 2. Fetch operator root + workspace paths once in Real mode for transcript placement
    let personalRoot = "";
    const workspacePathCache = new Map<string, string>();
    if (mode === "real" && creds && targetWorkspaceByKey.size > 0) {
      const who = await fetchWhoami(creds, refreshCurrentCredentials);
      personalRoot = typeof who?.personal_root === "string" ? who.personal_root : "";
    }

    if (mode === "real") await Promise.all([ensureModelCatalog("claude-code"), ensureModelCatalog("codex")]);

    // 3. Import each candidate with valid target workspace
    const nextSessions = [...sessions()];
    const nextMessages = { ...messagesBySession() };

    for (const item of items) {
      if (!stillOwned()) break;
      const targetWs = targetWorkspaceByKey.get(item.key);
      if (!targetWs) continue; // Project upload failed; skip cleanly (same fail-closed rule as Electron)

      const engine: AgentEngine = item.source === "codex" ? "codex" : "claude-code";
      const localSessionId = `${item.source}-${item.id}`;
      let payload: LocalSessionPayload | null = null;
      try {
        payload = await defaultNativeReadPayload(item.source, item.sourceFile);
        if (!stillOwned()) break;
      } catch (err) {
        if (mode === "real") {
          const message = messageOf(err);
          failures.push({ dir: item.projectDir ?? item.id, count: 1, message });
          continue;
        }
      }

      let serverSessionId: string | null = null;
      if (mode === "real" && creds) {
        try {
          if (!workspacePathCache.has(targetWs)) {
            const wsInfo = await getNodeWorkspace(creds, targetWs, refreshCurrentCredentials);
            workspacePathCache.set(targetWs, (wsInfo?.path ?? "").replace(/\/+$/, ""));
          }
          const workspacePath = workspacePathCache.get(targetWs) ?? "";
          if (!personalRoot || !workspacePath) {
            throw new Error("Server did not report the operator root or workspace path");
          }
          if (payload?.rawJsonl) {
            const targetTranscriptPath = buildServerTranscriptPath({
              engine: item.source === "codex" ? "codex" : "claude",
              personalRoot,
              workspacePath,
              nativeId: item.id,
              localPath: item.sourceFile,
            });
            await operatorPutFile(
              creds,
              targetTranscriptPath,
              utf8Bytes(payload.rawJsonl),
              false,
              refreshCurrentCredentials,
            );
          }
          const created = await createNodeSession(
            creds,
            {
              workspace: targetWs,
              title: item.title || item.id,
              engine,
            },
            refreshCurrentCredentials,
          );
          serverSessionId = created.id;
          await setNodeSessionResume(creds, created.id, item.id, refreshCurrentCredentials);
        } catch (err) {
          const message = messageOf(err);
          reportSilentError("sessionImport.convertToAwb", err);
          failures.push({ dir: item.projectDir ?? item.id, count: 1, message });
          continue;
        }
      }

      const updatedAt = Date.parse(item.updatedAt) || Date.now();
      const sessionObj: SoloSessionItem = {
        id: localSessionId,
        workspaceId: targetWs,
        title: item.title || item.id,
        engine,
        model: defaultModelForEngine(engine),
        permissionMode: "default",
        archived: item.archived,
        serverSessionId,
        resumeId: item.id,
        updatedAt,
      };
      const existingIdx = nextSessions.findIndex((s) => s.id === localSessionId);
      if (existingIdx >= 0) {
        nextSessions[existingIdx] = { ...nextSessions[existingIdx], ...sessionObj };
        updated += 1;
      } else {
        nextSessions.unshift(sessionObj);
        inserted += 1;
      }

      if (payload && payload.messages.length > 0) {
        const mapped: SoloMessage[] = payload.messages.map((m, idx) => ({
          id: `imp-${item.source}-${item.id}-${idx}`,
          sessionId: localSessionId,
          role: m.role === "user" ? "user" : "assistant",
          content: m.content,
          createdAt: m.createdAt || updatedAt + idx,
        }));
        nextMessages[localSessionId] = mapped;
      }
    }

    if (stillOwned()) {
      sessions.set(nextSessions);
      messagesBySession.set(nextMessages);
      if (mode === "real") {
        realPersister.flush();
      }
    }
    return { inserted, updated, failures };
  } finally {
    if (stillOwned()) {
      sessionImportProgress.set(null);
      sessionImportImporting.set(false);
    }
  }
}
