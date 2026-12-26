import { View, effect } from "nsh";
import { buildSessionDeepLink } from "../../components/chat/inlineChipsModel";
import { describeCommand } from "../../components/new-chat/appCommands";
import type { AtMentionPanelProps } from "../../components/new-chat/AtMentionPanel";
import { SlashCommandPalette } from "../../components/new-chat/SlashCommandPalette";
import { createLazyComponent } from "../../components/LazyMount";

const AtMentionPanel = createLazyComponent<AtMentionPanelProps>("AtMentionPanel", async () => {
  const mod = await import("../../components/new-chat/AtMentionPanel");
  return mod.AtMentionPanel;
});
import { ComposerTaskOf, type ComposerTask } from "../../components/new-chat/composerTask";
import {
  consumeComposerSlashTrigger,
  insertComposerMentionChip,
} from "../../components/new-chat/composerEditorCommands";
import { detectComposerTriggers } from "../../components/new-chat/composerEditorNodesModel";
import {
  buildAtMentionView,
  buildSlashCommandCatalog,
  filterAndGroupSlashCommands,
  isAtMentionEntryDisabled,
  MAX_EXTRA_DIRS,
  nextEnabledMentionIndex,
  nextSlashCommandIndex,
  type AtMentionEntry,
  type SlashCommandItem,
} from "../../components/new-chat/composerPalettesModel";
import { tr, trVars } from "../../i18n";
import {
  attachFilesToComposer,
  connectionMode,
  credentials,
  filesEntries,
  refreshCurrentCredentials,
  listedSessions,
  sessions,
  toggleSessionPlanMode,
} from "../../state/appStore";
import { openNewSideChat } from "../right-sidebar/sidechat/sideChatActions";
import {
  personalSkills,
  pluginsByEngine,
  referenceDirsByWorkspace,
  refreshPersonalSkillsAction,
} from "../../state/m3Store";

const engineOf = (task: ComposerTask) => task.session()?.engine ?? "claude-code";

function getSlashQuery(task: ComposerTask): string {
  const doc = task.docJson();
  if (doc) {
    const t = detectComposerTriggers(doc);
    if (t.slashOpen) return t.slashQuery;
  }
  const m = task.draft().trimStart().match(/^\/([^\s]*)/);
  return m?.[1] ?? "";
}

function getMentionQuery(task: ComposerTask): string {
  const doc = task.docJson();
  if (doc) {
    const t = detectComposerTriggers(doc);
    if (t.mentionOpen) return t.mentionQuery;
  }
  const m = task.draft().match(/(?:^|\s)@([^\s@]*)$/);
  return m?.[1] ?? "";
}

function getSlashCatalog(task: ComposerTask): SlashCommandItem[] {
  const sess = task.session();
  return buildSlashCommandCatalog({
    skills: personalSkills(),
    plugins: pluginsByEngine()[engineOf(task)] ?? [],
    personalSkillFallback: tr("solo.slash.personalSkill"),
    describe: describeCommand,
    engine: engineOf(task),
    hasSession: Boolean(sess && !sess.ephemeralDraft),
    isSideChat: Boolean(sess?.sideChat),
  });
}

function getStandaloneMentionView(task: ComposerTask) {
  const engine = engineOf(task);
  const root = task.workspace()?.rootUri ?? "";
  return buildAtMentionView({
    query: getMentionQuery(task),
    embedded: false,
    files: filesEntries(),
    plugins: pluginsByEngine()[engine] ?? [],
    sessions: listedSessions(),
    activeSessionId: task.id(),
    referenceDirsCount: root ? (referenceDirsByWorkspace()[root]?.length ?? 0) : 0,
    disabledPluginsLabel: tr("extraDirs.pluginDisabled"),
    atLimitLabel: trVars("extraDirs.atLimit", { max: MAX_EXTRA_DIRS }),
  });
}

function applySlashCommand(task: ComposerTask, cmd: SlashCommandItem): void {
  task.slashOpen.set(false);
  task.focusIndex.set(0);
  if (cmd.name === "/clear") {
    task.send("/clear");
    return;
  }
  if (cmd.name === "/plan") {
    consumeComposerSlashTrigger(task);
    toggleSessionPlanMode(true, task.id());
    return;
  }
  if (cmd.name === "/side") {
    consumeComposerSlashTrigger(task);
    openNewSideChat();
    return;
  }
  const cleanName = cmd.name.replace(/^\/+/, "");
  insertComposerMentionChip(
    { kind: "slash", label: cleanName, path: cleanName },
    "/",
    task,
  );
}

function applyMentionFile(task: ComposerTask, relPath: string): void {
  task.mentionOpen.set(false);
  task.focusIndex.set(0);
  const cleanPath = relPath.replace(/\/+$/, "");
  const base = cleanPath.split(/[\\/]/).filter(Boolean).pop() || cleanPath;
  insertComposerMentionChip(
    { kind: relPath.endsWith("/") ? "dir" : "file", label: base, path: cleanPath },
    "@",
    task,
  );
}

function applyMentionSession(task: ComposerTask, sessionId: string, title?: string): void {
  task.mentionOpen.set(false);
  task.focusIndex.set(0);
  insertComposerMentionChip(
    {
      kind: "session",
      label: title || sessionId,
      path: buildSessionDeepLink(sessionId),
      titled: Boolean(title),
    },
    "@",
    task,
  );
}

function applyMentionPlugin(task: ComposerTask, name: string): void {
  task.mentionOpen.set(false);
  task.focusIndex.set(0);
  const cleanName = name.replace(/^\/+/, "");
  insertComposerMentionChip(
    { kind: "slash", label: cleanName, path: cleanName },
    "@",
    task,
  );
}

function applyStandaloneMentionEntry(task: ComposerTask, entry: AtMentionEntry): void {
  if (isAtMentionEntryDisabled(entry)) return;
  if (entry.kind === "action" && entry.id === "add-files") {
    task.mentionOpen.set(false);
    task.focusIndex.set(0);
    void attachFilesToComposer(task.main ? undefined : task.id());
    return;
  }
  if (entry.kind === "file") {
    applyMentionFile(task, entry.relPath);
    return;
  }
  if (entry.kind === "session") {
    applyMentionSession(task, entry.sessionId, entry.title);
    return;
  }
  if (entry.kind === "plugin") {
    applyMentionPlugin(task, entry.name);
  }
}

/** Moves keyboard focus inside an open standalone `/` or `@` composer palette. Returns true if consumed. */
export function stepOpenComposerPalette(task: ComposerTask, delta: 1 | -1): boolean {
  if (task.slashOpen()) {
    const flat = filterAndGroupSlashCommands(getSlashCatalog(task), getSlashQuery(task)).flat;
    if (flat.length === 0) return false;
    task.focusIndex.set(
      nextSlashCommandIndex(task.focusIndex(), delta, flat.length),
    );
    return true;
  }
  if (task.mentionOpen()) {
    const flat = getStandaloneMentionView(task).flatNavigable;
    if (flat.length === 0) return false;
    task.focusIndex.set(
      nextEnabledMentionIndex(flat, task.focusIndex(), delta),
    );
    return true;
  }
  return false;
}

/** Accepts the focused item of an open standalone `/` or `@` palette on Enter. Returns true if consumed. */
export function acceptOpenComposerPalette(task: ComposerTask): boolean {
  if (task.slashOpen()) {
    const flat = filterAndGroupSlashCommands(getSlashCatalog(task), getSlashQuery(task)).flat;
    if (flat.length === 0) return false;
    const idx = Math.max(0, Math.min(task.focusIndex(), flat.length - 1));
    const target = flat[idx];
    if (!target) return false;
    applySlashCommand(task, target);
    return true;
  }
  if (task.mentionOpen()) {
    const flat = getStandaloneMentionView(task).flatNavigable;
    if (flat.length === 0) return false;
    const idx = Math.max(0, Math.min(task.focusIndex(), flat.length - 1));
    const target = flat[idx];
    if (!target || isAtMentionEntryDisabled(target)) return false;
    applyStandaloneMentionEntry(task, target);
    return true;
  }
  return false;
}

/** Popover palettes for Slash commands (`/`) and `@` workspace resource mentions inside BeatriceComposer. */
export function ComposerPalettes() {
  const task = ComposerTaskOf();
  // Upstream `skilltoggle.test.mjs:29`: refresh skills whenever `/` slash menu opens in Real mode (`D-50`/`D-51`).
  let wasSlashOpen = false;
  effect(() => {
    const isOpen = task.slashOpen();
    const eng = engineOf(task);
    const wsUri = task.workspace()?.rootUri ?? "";
    const mode = connectionMode();
    const creds = credentials();
    if (isOpen && !wasSlashOpen && mode === "real" && creds) {
      void refreshPersonalSkillsAction(mode, creds, eng, wsUri, refreshCurrentCredentials);
    }
    wasSlashOpen = isOpen;
  });

  return (
    <View style={{ gap: 6 }}>
      <If when={task.slashOpen()}>
        <SlashCommandPalette
          commands={() => getSlashCatalog(task)}
          query={() => getSlashQuery(task)}
          focusedIndex={task.focusIndex}
          onFocusedIndexChange={(idx) => task.focusIndex.set(idx)}
          onSelect={(cmd) => applySlashCommand(task, cmd)}
        />
      </If>

      <If when={task.mentionOpen()}>
        <AtMentionPanel
          query={() => getMentionQuery(task)}
          files={filesEntries}
          plugins={() => pluginsByEngine()[engineOf(task)] ?? []}
          sessions={sessions}
          activeSessionId={task.id}
          workingDir={() => task.workspace()?.rootUri ?? ""}
          focusedIndex={task.focusIndex}
          onFocusedIndexChange={(idx) => task.focusIndex.set(idx)}
          onAttachFiles={() => void attachFilesToComposer(task.main ? undefined : task.id())}
          onSelectFile={(relPath) => applyMentionFile(task, relPath)}
          onSelectSession={({ sessionId, title }) => applyMentionSession(task, sessionId, title)}
          onSelectPlugin={(name) => applyMentionPlugin(task, name)}
          onClose={() => {
            task.mentionOpen.set(false);
            task.focusIndex.set(0);
          }}
        />
      </If>
    </View>
  );
}
