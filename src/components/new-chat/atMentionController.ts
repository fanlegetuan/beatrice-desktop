/**
 * [INPUT]:  `AtMentionPanelProps` (query, files, plugins, sessions, quick actions, reference dirs, load state).
 * [OUTPUT]: `createAtMentionController` (view derivation, keyboard focus navigation, entry activation,
 *           reference-dir validation & submission) plus pure `isPanelNavDisabled` / `nextEnabledPanelNavIndex`.
 * [POS]:    `src/components/new-chat/`, controller for `AtMentionPanel.tsx`.
 */
import { signal, type Signal } from "nsh";
import { tr, trVars } from "../../i18n";
import type { AwbPluginItem, SoloSessionItem, WorkspaceFsEntry } from "../../transport/types";
import type { IconName } from "../Icon";
import { bindListKeys, requestConfirm } from "../ui";
import {
  buildAtMentionView,
  classifyExtraDirRelation,
  isAtMentionEntryDisabled,
  MAX_EXTRA_DIRS,
  type AtMentionEntry,
} from "./composerPalettesModel";

export type AtMentionLoadState =
  | { kind: "ready"; searching?: boolean; truncated?: boolean }
  | { kind: "loading" }
  | { kind: "error"; message: string };

export interface ComposerPlusQuickAction {
  id: string;
  testID: string;
  icon: IconName;
  label: string;
  checked?: boolean;
  emphasized?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onSelect: () => void;
}

export interface AtMentionPanelProps {
  embedded?: boolean;
  query: () => string;
  onQueryChange?: (next: string) => void;
  files: () => readonly WorkspaceFsEntry[];
  plugins: () => readonly AwbPluginItem[];
  sessions: () => readonly SoloSessionItem[];
  activeSessionId?: () => string | null;
  workingDir?: () => string;
  loadState?: () => AtMentionLoadState;
  referenceDirs?: () => readonly string[];
  onAddReferenceDir?: (dirPath: string) => void;
  onRemoveReferenceDir?: (dirPath: string) => void;
  quickActions?: () => readonly ComposerPlusQuickAction[];
  onAttachFiles: () => void;
  onSelectFile: (relPath: string) => void;
  onSelectSession?: (session: { sessionId: string; title: string }) => void;
  onSelectPlugin?: (pluginName: string) => void;
  onRetry?: () => void;
  onClose: () => void;
  /** Optional controlled focus index (shared with standalone Composer keyboard navigation). */
  focusedIndex?: () => number;
  onFocusedIndexChange?: (index: number) => void;
  maxHeight?: number;
  testID?: string;
}

export type PanelNavItem =
  | { kind: "mention"; entry: AtMentionEntry }
  | { kind: "quick-action"; action: ComposerPlusQuickAction };

export type AtMentionViewModel = ReturnType<typeof buildAtMentionView>;

/** Return whether a flat keyboard-navigable item is disabled. */
export function isPanelNavDisabled(item: PanelNavItem | undefined): boolean {
  if (!item) return true;
  return item.kind === "quick-action"
    ? Boolean(item.action.disabled)
    : isAtMentionEntryDisabled(item.entry);
}

/** Step forward or backward to the next enabled item in `items`, wrapping around; returns `-1` if none. */
export function nextEnabledPanelNavIndex(
  items: readonly PanelNavItem[],
  cur: number,
  delta: 1 | -1,
): number {
  const n = items.length;
  if (n === 0) return -1;
  for (let step = 1; step <= n; step += 1) {
    const idx = (((cur < 0 ? (delta > 0 ? -1 : 0) : cur) + delta * step) % n + n) % n;
    if (!isPanelNavDisabled(items[idx])) return idx;
  }
  return -1;
}

export interface AtMentionController {
  props: AtMentionPanelProps;
  embedded: () => boolean;
  refDirs: () => readonly string[];
  quickActions: () => readonly ComposerPlusQuickAction[];
  loadState: () => AtMentionLoadState;
  focusedIndex: () => number;
  setFocusedIndex: (idx: number) => void;
  imeComposing: Signal<boolean>;
  dirImeComposing: Signal<boolean>;
  addingDirMode: Signal<boolean>;
  dirDraft: Signal<string>;
  hoveredRefDir: Signal<string | null>;
  view: () => AtMentionViewModel;
  panelNavItems: () => PanelNavItem[];
  showSkeleton: () => boolean;
  showError: () => boolean;
  showInlineError: () => boolean;
  showInlineLoading: () => boolean;
  showEmpty: () => boolean;
  handleActivateNavItem: (item: PanelNavItem | undefined) => void;
  handleSelectEntry: (entry: AtMentionEntry) => void;
  submitNewReferenceDir: () => Promise<void>;
  cancelAddDir: () => void;
}

export function createAtMentionController(props: AtMentionPanelProps): AtMentionController {
  const localFocusedIndex = signal(0);
  const imeComposing = signal(false);
  const dirImeComposing = signal(false);
  const addingDirMode = signal(false);
  const dirDraft = signal("");
  const hoveredRefDir = signal<string | null>(null);

  const focusedIndex = () => (props.focusedIndex ? props.focusedIndex() : localFocusedIndex());
  const setFocusedIndex = (idx: number) => {
    if (props.onFocusedIndexChange) {
      props.onFocusedIndexChange(idx);
    } else {
      localFocusedIndex.set(idx);
    }
  };

  const embedded = () => Boolean(props.embedded);
  const refDirs = () => props.referenceDirs?.() ?? [];
  const quickActions = () => (embedded() ? (props.quickActions?.() ?? []) : []);
  const loadState = (): AtMentionLoadState => props.loadState?.() ?? { kind: "ready" };

  const view = () =>
    buildAtMentionView({
      query: props.query(),
      embedded: embedded(),
      files: props.files(),
      plugins: props.plugins(),
      sessions: props.sessions(),
      activeSessionId: props.activeSessionId?.() ?? null,
      referenceDirsCount: refDirs().length,
      disabledPluginsLabel: tr("extraDirs.pluginDisabled"),
      atLimitLabel: trVars("extraDirs.atLimit", { max: MAX_EXTRA_DIRS }),
    });

  const panelNavItems = (): PanelNavItem[] => {
    const v = view();
    if (!v.isEmptyRootQuery) {
      return v.searchEntries.map((entry) => ({ kind: "mention", entry }));
    }
    const items: PanelNavItem[] = [];
    for (const entry of v.addEntries) items.push({ kind: "mention", entry });
    for (const action of quickActions()) items.push({ kind: "quick-action", action });
    for (const entry of v.pluginEntries) items.push({ kind: "mention", entry });
    if (embedded() && Boolean(props.onAddReferenceDir) && v.addDirEntry) {
      items.push({ kind: "mention", entry: v.addDirEntry });
    }
    return items;
  };

  function cancelAddDir(): void {
    addingDirMode.set(false);
    dirDraft.set("");
  }

  async function submitNewReferenceDir(): Promise<void> {
    if (dirImeComposing()) return;
    const raw = dirDraft().trim();
    if (!raw || !props.onAddReferenceDir) {
      cancelAddDir();
      return;
    }
    const cwd = props.workingDir?.() ?? "";
    const relation = cwd ? classifyExtraDirRelation(raw, cwd) : "disjoint";
    if (relation === "same-or-descendant") {
      // Upstream extraDirsActions.ts: workspace itself or a subdirectory is already readable — skip quietly.
      cancelAddDir();
      return;
    }
    if (relation === "strict-ancestor") {
      const ok = await requestConfirm({
        testID: "extra-dirs-parent-confirm",
        title: tr("extraDirs.parentConfirmTitle"),
        description: trVars("extraDirs.parentConfirmDescription", { path: raw }),
        confirmLabel: tr("extraDirs.parentConfirmAccept"),
        cancelLabel: tr("extraDirs.parentConfirmCancel"),
      });
      if (!ok) return;
    }
    props.onAddReferenceDir(raw);
    cancelAddDir();
  }

  function handleSelectEntry(entry: AtMentionEntry): void {
    if (isAtMentionEntryDisabled(entry)) return;
    if (entry.kind === "action") {
      if (entry.id === "add-files") {
        props.onClose();
        props.onAttachFiles();
        return;
      }
      if (entry.id === "add-ref-dir") {
        addingDirMode.set(true);
        return;
      }
    }
    if (entry.kind === "file") {
      props.onSelectFile(entry.relPath);
      return;
    }
    if (entry.kind === "session") {
      props.onSelectSession?.({ sessionId: entry.sessionId, title: entry.title });
      return;
    }
    if (entry.kind === "plugin") {
      props.onSelectPlugin?.(entry.name);
    }
  }

  function handleActivateNavItem(item: PanelNavItem | undefined): void {
    if (!item || isPanelNavDisabled(item)) return;
    if (item.kind === "quick-action") {
      item.action.onSelect();
      return;
    }
    handleSelectEntry(item.entry);
  }

  // Where the composer has the focus instead, it walks this list itself.
  bindListKeys(() => embedded() && Boolean(props.onQueryChange), {
    composing: imeComposing,
    step: (by) => setFocusedIndex(nextEnabledPanelNavIndex(panelNavItems(), focusedIndex(), by)),
  });

  const showSkeleton = () => loadState().kind === "loading" && view().flatNavigable.length === 0;
  const showError = () => loadState().kind === "error" && view().flatNavigable.length === 0;
  const showInlineError = () => loadState().kind === "error" && view().flatNavigable.length > 0;
  const showInlineLoading = () => loadState().kind === "loading" && view().flatNavigable.length > 0;
  const showEmpty = () => !showSkeleton() && !showError() && view().flatNavigable.length === 0;

  return {
    props,
    embedded,
    refDirs,
    quickActions,
    loadState,
    focusedIndex,
    setFocusedIndex,
    imeComposing,
    dirImeComposing,
    addingDirMode,
    dirDraft,
    hoveredRefDir,
    view,
    panelNavItems,
    showSkeleton,
    showError,
    showInlineError,
    showInlineLoading,
    showEmpty,
    handleActivateNavItem,
    handleSelectEntry,
    submitNewReferenceDir,
    cancelAddDir,
  };
}
