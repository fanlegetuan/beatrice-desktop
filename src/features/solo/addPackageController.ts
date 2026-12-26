/**
 * [INPUT]:  `AddPackageDialogProps` (open state, package kind, target engine, callbacks).
 * [OUTPUT]: `createAddPackageController` managing method navigation, modal Escape registration,
 *           ZIP/folder/URL/manual installation flows, conflict overwrite state, and pure `isValidSkillName`.
 * [POS]:    `src/features/solo/`, controller for `AddPackageDialog.tsx`.
 */
import { Picker, cleanup, effect, signal, type Signal } from "nsh";
import type { IconName } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { pushModalEscape } from "../../components/ui/modalEscapeRegistry";
import { tr, trVars } from "../../i18n";
import { activeSession, activeWorkspace, connectionMode, credentials } from "../../state/app/coreShellSignals";
import { refreshCurrentCredentials } from "../../state/app/coreSignals";
import {
  installSkillAction,
  refreshPersonalSkillsAction,
  refreshPluginsAction,
} from "../../state/m3Store";
import {
  buildManualSkillMd,
  installPackageFromUrlAction,
  installPluginPackageAction,
  installSkillPackageAction,
  isPackageConflictError,
} from "../../state/p2NodeStore";
import type { AgentEngine } from "../../transport/types";
import { bytesToBase64 } from "../../utils/base64";
import { reportSilentError } from "../../utils/diagnostics";
import { messageOf } from "../../utils/errors";
import { pickFolderFiles } from "../../utils/folderPicker";
import { buildStoreZip } from "../../utils/zipStore";

export type AddPackageKind = "plugin" | "skill";
export type AddPackageMethod = "chooser" | "manual" | "local" | "url" | "machine";

/** Exact Electron SKILL.md 5-section skeleton (`AddPackageDialog.tsx:24-25`, `#09`). */
export const DEFAULT_SKILL_MD_TEMPLATE =
  "## 适用场景\n\n什么时候用这个 Skill。\n\n## 开始前检查\n\n- \n\n## 执行步骤\n\n1. \n\n## 交付形式\n\n结果以什么形式提交。\n\n## 何时停下确认\n\n遇到哪些情况先停下来问人。\n";

const VALID_SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Validate a manual skill slug (`lowercase alphanumeric + hyphens`, starting with alphanumeric). */
export function isValidSkillName(raw: string): boolean {
  return VALID_SKILL_NAME_RE.test(raw.trim());
}

export interface AddPackageDialogProps {
  open: () => boolean;
  kind: AddPackageKind;
  engine?: () => AgentEngine;
  initialMethod?: AddPackageMethod;
  onClose: () => void;
  onAdded?: (name?: string) => void;
}

export interface AddPackageChooserItem {
  key: Exclude<AddPackageMethod, "chooser">;
  testID: string;
  icon: IconName;
  title: string;
  hint: string;
}

export interface AddPackageConflictState {
  name: string;
  overwrite: () => void;
}

export interface AddPackageController {
  props: AddPackageDialogProps;
  method: Signal<AddPackageMethod>;
  busy: Signal<boolean>;
  errorText: Signal<string>;
  conflict: Signal<AddPackageConflictState | null>;
  folderHint: Signal<string>;
  urlDraft: Signal<string>;
  urlFocused: Signal<boolean>;
  skillNameDraft: Signal<string>;
  skillNameFocused: Signal<boolean>;
  skillDescDraft: Signal<string>;
  skillDescFocused: Signal<boolean>;
  skillContentDraft: Signal<string>;
  resolvedEngine: () => AgentEngine;
  isSkill: () => boolean;
  noun: () => string;
  chooserTitle: () => string;
  chooserSubtitle: () => string;
  localDesc: () => string;
  urlHint: () => string;
  urlPlaceholder: () => string;
  subTitle: () => string;
  validSkillName: () => boolean;
  canSubmitManual: () => boolean;
  chooserItems: () => AddPackageChooserItem[];
  selectMethod: (next: Exclude<AddPackageMethod, "chooser">) => void;
  handleBack: () => void;
  handleClose: () => void;
  refreshList: () => void;
  finishMachineInstall: () => void;
  handleZipImport: () => Promise<void>;
  handleFolderPick: () => Promise<void>;
  handleUrlSubmit: () => Promise<void>;
  handleManualSubmit: () => Promise<void>;
}

export function createAddPackageController(props: AddPackageDialogProps): AddPackageController {
  const method = signal<AddPackageMethod>(props.initialMethod ?? "chooser");
  const busy = signal(false);
  const errorText = signal("");
  const conflict = signal<AddPackageConflictState | null>(null);
  const folderHint = signal("");

  const urlDraft = signal("");
  const urlFocused = signal(false);

  const skillNameDraft = signal("");
  const skillNameFocused = signal(false);
  const skillDescDraft = signal("");
  const skillDescFocused = signal(false);
  const skillContentDraft = signal(DEFAULT_SKILL_MD_TEMPLATE);

  function resetDialogDrafts(): void {
    method.set(props.initialMethod ?? "chooser");
    busy.set(false);
    errorText.set("");
    conflict.set(null);
    folderHint.set("");
    urlDraft.set("");
    skillNameDraft.set("");
    skillDescDraft.set("");
    skillContentDraft.set(DEFAULT_SKILL_MD_TEMPLATE);
  }

  function handleClose(): void {
    if (busy()) return;
    resetDialogDrafts();
    props.onClose();
  }

  let releaseEscape: (() => void) | null = null;
  effect(() => {
    const isOpen = props.open();
    if (releaseEscape) {
      releaseEscape();
      releaseEscape = null;
    }
    if (isOpen) {
      releaseEscape = pushModalEscape(`add-package-${props.kind}`, () => {
        if (!props.open()) return false;
        handleClose();
        return true;
      });
    }
  });
  cleanup(() => {
    if (releaseEscape) {
      releaseEscape();
      releaseEscape = null;
    }
  });

  const resolvedEngine = (): AgentEngine => props.engine?.() ?? "claude-code";
  const engineLabel = () => (resolvedEngine() === "codex" ? "Codex" : "Claude Code");
  const manifestPath = () =>
    resolvedEngine() === "codex" ? ".codex-plugin/plugin.json" : ".claude-plugin/plugin.json";
  const isSkill = () => props.kind === "skill";
  const noun = () => (isSkill() ? "Skill" : tr("addPkg.nounPlugin"));

  const chooserTitle = () =>
    isSkill() ? tr("addPkg.skillTitle") : trVars("addPkg.pluginTitle", { engine: engineLabel() });
  const chooserSubtitle = () =>
    isSkill()
      ? tr("addPkg.skillSubtitle")
      : trVars("addPkg.pluginSubtitle", { engine: engineLabel() });
  const localDesc = () =>
    isSkill()
      ? tr("addPkg.skillLocal")
      : trVars("addPkg.pluginLocal", { manifest: manifestPath() });
  const urlDesc = () =>
    isSkill()
      ? tr("addPkg.skillUrl")
      : trVars("addPkg.pluginUrl", { manifest: manifestPath() });
  const urlHint = () => (isSkill() ? tr("addPkg.skillUrlHint") : tr("addPkg.pluginUrlHint"));
  const urlPlaceholder = () =>
    isSkill()
      ? "https://github.com/owner/repo/tree/main/skills/my-skill"
      : "https://github.com/owner/repo/tree/main/plugins/my-plugin";
  const machineDesc = () =>
    isSkill()
      ? tr("addPkg.skillMachine")
      : trVars("addPkg.pluginMachine", { engine: engineLabel() });

  const subTitle = () => {
    const m = method();
    if (m === "manual") return tr("addPkg.methodManual");
    if (m === "local") return tr("addPkg.methodLocal");
    if (m === "url") return tr("addPkg.methodUrl");
    if (m === "machine") return tr("addPkg.methodMachine");
    return chooserTitle();
  };

  function clearFeedback(): void {
    errorText.set("");
    conflict.set(null);
    folderHint.set("");
  }

  function selectMethod(next: Exclude<AddPackageMethod, "chooser">): void {
    clearFeedback();
    method.set(next);
  }

  function handleBack(): void {
    clearFeedback();
    method.set("chooser");
  }

  function refreshList(): void {
    const mode = connectionMode();
    const creds = credentials();
    if (isSkill()) {
      const engine = activeSession()?.engine ?? resolvedEngine();
      const wsUri = activeWorkspace()?.rootUri ?? "awb://default";
      void refreshPersonalSkillsAction(mode, creds, engine, wsUri, refreshCurrentCredentials);
    } else {
      void refreshPluginsAction(mode, creds, refreshCurrentCredentials);
    }
  }

  function finishMachineInstall(): void {
    refreshList();
    props.onAdded?.();
    resetDialogDrafts();
    props.onClose();
  }

  /** Installs one package and closes; if one of that name is there already, asks before replacing it. */
  async function install(
    name: string,
    run: (overwrite: boolean) => Promise<{ name?: string; conflict?: boolean }>,
    overwrite = false,
  ): Promise<void> {
    busy.set(true);
    errorText.set("");
    conflict.set(null);
    const askFirst = (existing: string) =>
      conflict.set({ name: existing, overwrite: () => void install(name, run, true) });
    try {
      const res = await run(overwrite);
      if (res.conflict) {
        askFirst(res.name || name);
        return;
      }
      refreshList();
      const finalName = res.name || name;
      showToast({ title: trVars("addPkg.installed", { noun: noun(), name: finalName }), tone: "success" });
      props.onAdded?.(finalName);
      resetDialogDrafts();
      props.onClose();
    } catch (err) {
      if (isPackageConflictError(err)) askFirst(name);
      else errorText.set(messageOf(err));
    } finally {
      busy.set(false);
    }
  }

  /** The node takes the package's name from its own SKILL.md / plugin.json, not from the file name. */
  function installArchive(name: string, archiveBytes: Uint8Array): Promise<void> {
    const agent = resolvedEngine();
    return install(name, (overwrite) =>
      isSkill()
        ? installSkillPackageAction(connectionMode(), credentials(), { archiveBytes, overwrite }, refreshCurrentCredentials)
        : installPluginPackageAction(
            connectionMode(),
            credentials(),
            { agent, archiveBase64: bytesToBase64(archiveBytes), overwrite },
            refreshCurrentCredentials,
          ),
    );
  }

  async function handleZipImport(): Promise<void> {
    if (busy()) return;
    if (connectionMode() !== "real") {
      await installArchive(isSkill() ? "zip-skill" : "zip-plugin", new Uint8Array([80, 75, 5, 6]));
      return;
    }
    const picked = await Picker.pickFiles({ multiple: false }).catch((err) => {
      reportSilentError("addPkg.pickFiles", err);
      errorText.set(messageOf(err) || tr("common.pickFilesFailed"));
      return [];
    });
    const first = picked.find((p) => p.file && p.status !== "tooLarge");
    if (!first?.file) {
      if (picked.length > 0) errorText.set(tr("addPkg.tooLarge"));
      return;
    }
    await installArchive(first.name.replace(/\.zip$/i, ""), new Uint8Array(await first.file.arrayBuffer()));
  }

  async function handleFolderPick(): Promise<void> {
    if (busy()) return;
    const picked = await pickFolderFiles().catch((err) => {
      errorText.set(messageOf(err));
      return [];
    });
    if (picked.length === 0) return;
    errorText.set("");
    folderHint.set("");
    const segments = (item: (typeof picked)[number]) =>
      (item.relativePath || item.name || "").replace(/\\/g, "/").split("/").filter(Boolean);
    const rootName = segments(picked[0]!)[0] ?? "";
    const wanted = picked.filter(
      (item) => !segments(item).some((s) => s === ".git" || s === "node_modules" || s === ".."),
    );
    // Leaving a file out would install a package that is quietly broken.
    if (wanted.some((item) => item.status === "tooLarge")) {
      errorText.set(tr("addPkg.tooLarge"));
      return;
    }
    const entries: Array<{ path: string; bytes: Uint8Array }> = [];
    for (const item of wanted) {
      const parts = segments(item);
      const path = (parts.length > 1 && parts[0] === rootName ? parts.slice(1) : parts).join("/");
      if (item.file && path) entries.push({ path, bytes: new Uint8Array(await item.file.arrayBuffer()) });
    }
    if (entries.length === 0) {
      folderHint.set(tr("addPkg.folderZipHint"));
      return;
    }
    await installArchive(rootName, buildStoreZip(entries));
  }

  async function handleUrlSubmit(): Promise<void> {
    const url = urlDraft().trim();
    if (!url || busy()) return;
    const agent = isSkill() ? undefined : resolvedEngine();
    await install(url, (overwrite) =>
      installPackageFromUrlAction(
        connectionMode(),
        credentials(),
        { kind: props.kind, agent, url, overwrite },
        refreshCurrentCredentials,
      ),
    );
  }

  const validSkillName = () => isValidSkillName(skillNameDraft());
  const canSubmitManual = () => validSkillName() && skillContentDraft().trim().length > 0 && !busy();

  async function handleManualSubmit(): Promise<void> {
    if (!canSubmitManual()) return;
    const name = skillNameDraft().trim();
    const skillMd = buildManualSkillMd(name, skillDescDraft(), skillContentDraft());
    await install(name, async (overwrite) => {
      await installSkillAction(connectionMode(), credentials(), name, skillMd, overwrite, refreshCurrentCredentials);
      return { name };
    });
  }

  const chooserItems = (): AddPackageChooserItem[] => [
    ...(isSkill()
      ? [
          {
            key: "manual" as const,
            testID: "add-pkg-method-manual",
            icon: "plus" as IconName,
            title: tr("addPkg.methodManual"),
            hint: tr("addPkg.manualHint"),
          },
        ]
      : []),
    {
      key: "local",
      testID: isSkill() ? "skill-p2-zip-install-btn" : "plugin-p2-zip-install-btn",
      icon: "folder-open",
      title: tr("addPkg.methodLocal"),
      hint: localDesc(),
    },
    {
      key: "url",
      testID: "add-pkg-method-url",
      icon: "download",
      title: tr("addPkg.methodUrl"),
      hint: urlDesc(),
    },
    {
      key: "machine",
      testID: "add-pkg-method-machine",
      icon: "hard-drive",
      title: tr("addPkg.methodMachine"),
      hint: machineDesc(),
    },
  ];

  return {
    props,
    method,
    busy,
    errorText,
    conflict,
    folderHint,
    urlDraft,
    urlFocused,
    skillNameDraft,
    skillNameFocused,
    skillDescDraft,
    skillDescFocused,
    skillContentDraft,
    resolvedEngine,
    isSkill,
    noun,
    chooserTitle,
    chooserSubtitle,
    localDesc,
    urlHint,
    urlPlaceholder,
    subTitle,
    validSkillName,
    canSubmitManual,
    chooserItems,
    selectMethod,
    handleBack,
    handleClose,
    refreshList,
    finishMachineInstall,
    handleZipImport,
    handleFolderPick,
    handleUrlSubmit,
    handleManualSubmit,
  };
}
