/**
 * [INPUT]:  Team Skill main file (`SKILL.md`), supporting files (`TeamSkillFile[]`), active path,
 *           dirty state, `canManage`, and create/rename/delete callbacks.
 * [OUTPUT]: Left 224px file-tree sidebar matching Electron `SkillDetailPage.tsx` (`文件` + `file-plus`,
 *           `主文件` -> `SKILL.md`, `支持文件 N` -> collapsible folder tree + per-file actions).
 * [POS]:    Team Skill Detail file tree (`src/features/team/SkillFileTree.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View, computed, linkedSignal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppMenu, AppMenuItem, AppMenuSeparator } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { TeamSkillFile } from "../../transport/types";
import {
  SKILL_MAIN_FILE,
  buildSkillFileTree,
  collectSkillFolderPaths,
  validateSkillFilePath,
  type SkillTreeNode,
} from "./skillTreeModel";

export function SkillFileTree(props: {
  skillId: () => string;
  files: () => TeamSkillFile[];
  activePath: () => string;
  dirtyPath: () => string | null;
  canManage: () => boolean;
  busy: () => boolean;
  onSelectFile: (path: string, openRaw?: boolean) => void;
  onCreateFile: (path: string) => Promise<boolean>;
  onRenameFile: (file: TeamSkillFile, newPath: string) => Promise<boolean>;
  onDeleteFile: (file: TeamSkillFile) => Promise<void>;
}) {
  const tokens = () => activeTheme().tokens;
  /** Only another skill resets what is open and typed, not the same one read again. */
  const shownSkill = computed(() => props.skillId());
  const collapsedDirs = linkedSignal<Record<string, boolean>>(() => {
    void shownSkill();
    return {};
  });
  const addingFile = linkedSignal(() => {
    void shownSkill();
    return false;
  });
  const newFileDraft = linkedSignal(() => {
    void shownSkill();
    return "";
  });
  const newFileError = linkedSignal<string | null>(() => {
    void shownSkill();
    return null;
  });
  const renamingFileId = linkedSignal<string | null>(() => {
    void shownSkill();
    return null;
  });
  const renameDraft = linkedSignal(() => {
    void shownSkill();
    return "";
  });
  const renameError = linkedSignal<string | null>(() => {
    void shownSkill();
    return null;
  });

  const supportFiles = () =>
    props.files().filter((f) => f.path.toLowerCase() !== SKILL_MAIN_FILE.toLowerCase());
  const treeNodes = () => buildSkillFileTree(supportFiles());
  const existingPaths = () => supportFiles().map((f) => f.path);

  function validationMessage(code: "empty" | "invalid" | "reserved" | "exists"): string {
    if (code === "empty") return tr("team.skills.detail.errPathEmpty");
    if (code === "invalid") return tr("team.skills.detail.errPathInvalid");
    if (code === "reserved") return tr("team.skills.detail.errPathReserved");
    return tr("team.skills.detail.errPathExists");
  }

  async function submitNewFile(): Promise<void> {
    const check = validateSkillFilePath(newFileDraft(), existingPaths());
    if (!check.ok) {
      newFileError.set(validationMessage(check.error));
      return;
    }
    newFileError.set(null);
    const ok = await props.onCreateFile(check.path);
    if (ok) {
      addingFile.set(false);
      newFileDraft.set("");
      // Ensure parent folders of newly created file are expanded
      const parts = check.path.split("/").slice(0, -1);
      if (parts.length > 0) {
        const next = { ...collapsedDirs() };
        let acc = "";
        for (const seg of parts) {
          acc = acc ? `${acc}/${seg}` : seg;
          delete next[acc];
        }
        collapsedDirs.set(next);
      }
    }
  }

  async function submitRename(file: TeamSkillFile): Promise<void> {
    if (renameDraft().trim() === file.path) {
      renamingFileId.set(null);
      renameError.set(null);
      return;
    }
    const check = validateSkillFilePath(renameDraft(), existingPaths(), file.path);
    if (!check.ok) {
      renameError.set(validationMessage(check.error));
      return;
    }
    renameError.set(null);
    const ok = await props.onRenameFile(file, check.path);
    if (ok) {
      renamingFileId.set(null);
      renameDraft.set("");
    }
  }

  function toggleDir(dirPath: string): void {
    collapsedDirs.update((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  }

  function renderNodes(nodes: SkillTreeNode[], depth: number): JSX.Element[] {
    return nodes.map((node) => {
      if (node.kind === "folder") {
        const isCollapsed = () => Boolean(collapsedDirs()[node.path]);
        return (
          <View style={{ gap: 2 }}>
            <Button
              testID={`team-skill-tree-dir-${node.path}`}
              onPress={() => toggleDir(node.path)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
                height: 28,
                paddingLeft: SPACE["2"] + depth * 12,
                paddingRight: SPACE["2"],
                borderRadius: RADIUS.md,
              }}
            >
              <Icon
                name={isCollapsed() ? "chevron-right" : "chevron-down"}
                size={12}
                color={themeColor("text-tertiary", tokens().textTertiary)}
              />
              <Icon
                name={isCollapsed() ? "folder" : "folder-open"}
                size={13}
                color={themeColor("text-secondary", tokens().textSecondary)}
              />
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: FONT["13"],
                  color: themeColor("text-primary", tokens().textPrimary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {node.name}
              </Text>
            </Button>
            <If when={!isCollapsed()}>
              <View style={{ gap: 2 }}>{renderNodes(node.children, depth + 1)}</View>
            </If>
          </View>
        );
      }

      const fileKey = node.file.id ?? node.path;
      const isSelected = () => props.activePath() === node.path;
      const isDirty = () => props.dirtyPath() === node.path;
      const isRenaming = () => renamingFileId() === fileKey;

      return (
        <View style={{ gap: 2 }}>
          <If
            when={isRenaming()}
            else={
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  height: 28,
                  paddingLeft: SPACE["2"] + depth * 12 + 12,
                  paddingRight: SPACE["1"],
                  borderRadius: RADIUS.md,
                  backgroundColor: isSelected()
                    ? themeColor("sidebar-item-active", tokens().surfaceChip)
                    : "transparent",
                }}
              >
                <Button
                  testID={`team-skill-tree-file-${node.path}`}
                  onPress={() => props.onSelectFile(node.path)}
                  hoverStyle={
                    isSelected()
                      ? undefined
                      : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
                  }
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 28,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                    borderRadius: RADIUS.md,
                  }}
                >
                  <Icon
                    name="file-text"
                    size={13}
                    color={
                      isSelected()
                        ? themeColor("text-primary", tokens().textPrimary)
                        : themeColor("text-tertiary", tokens().textTertiary)
                    }
                  />
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: FONT["13"],
                      fontWeight: isSelected() ? WEIGHT.medium : WEIGHT.normal,
                      color: themeColor("text-primary", tokens().textPrimary),
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {node.name}
                  </Text>
                  <If when={isDirty()}>
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: RADIUS.full,
                        backgroundColor: themeColor("warning-fg", tokens().warning),
                        flexShrink: 0,
                      }}
                    />
                  </If>
                </Button>
                <If when={props.canManage()}>
                  <AppMenu
                    align="end"
                    trigger={
                      <Button
                        testID={`team-skill-tree-menu-${node.path}`}
                        accessibilityLabel={tr("team.skills.detail.edit")}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: RADIUS.sm,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <Icon
                          name="more-horizontal"
                          size={12}
                          color={themeColor("text-tertiary", tokens().textTertiary)}
                        />
                      </Button>
                    }
                  >
                    <AppMenuItem
                      testID={`team-skill-tree-edit-${node.path}`}
                      icon="pencil"
                      label={tr("team.skills.detail.edit")}
                      onSelect={() => props.onSelectFile(node.path, true)}
                    />
                    <AppMenuItem
                      testID={`team-skill-tree-rename-${node.path}`}
                      icon="square-pen"
                      label={tr("team.skills.detail.renameFile")}
                      onSelect={() => {
                        renamingFileId.set(fileKey);
                        renameDraft.set(node.path);
                        renameError.set(null);
                      }}
                    />
                    <AppMenuSeparator />
                    <AppMenuItem
                      testID={`team-skill-tree-delete-${node.path}`}
                      icon="trash-2"
                      label={tr("team.org.skills.batchDelete")}
                      destructive
                      onSelect={() => void props.onDeleteFile(node.file)}
                    />
                  </AppMenu>
                </If>
              </View>
            }
          >
            <View style={{ paddingLeft: SPACE["2"] + depth * 8, paddingRight: SPACE["1"], gap: 4 }}>
              <Input
                autoCorrect={false}
                testID={`team-skill-tree-rename-input-${node.path}`}
                autoFocus
                value={renameDraft()}
                onChange={({ value }) => {
                  renameDraft.set(value);
                  renameError.set(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitRename(node.file);
                  if (e.key === "Escape") {
                    renamingFileId.set(null);
                    renameError.set(null);
                  }
                }}
                style={{
                  height: 26,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.sm,
                  borderWidth: 1,
                  borderColor: renameError()
                    ? themeColor("error-border", tokens().destructive)
                    : themeColor("accent-cta-bg-pure", tokens().accentBg),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  fontSize: FONT.xs,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              />
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["1"] }}>
                <Button
                  onPress={() => {
                    renamingFileId.set(null);
                    renameError.set(null);
                  }}
                  style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: RADIUS.sm }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("common.cancel")}
                  </Text>
                </Button>
                <Button
                  testID={`team-skill-tree-rename-confirm-${node.path}`}
                  disabled={props.busy()}
                  onPress={() => void submitRename(node.file)}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: RADIUS.sm,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {tr("team.skills.detail.saveChanges")}
                  </Text>
                </Button>
              </View>
              <If when={Boolean(renameError())}>
                <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
                  {renameError() ?? ""}
                </Text>
              </If>
            </View>
          </If>
        </View>
      );
    });
  }

  // Keep reference to folder collector for callers/extensions
  void collectSkillFolderPaths;

  const isMainSelected = () => props.activePath() === SKILL_MAIN_FILE;
  const isMainDirty = () => props.dirtyPath() === SKILL_MAIN_FILE;

  return (
    <View
      testID="team-skill-file-tree"
      style={{
        width: 224,
        flexShrink: 0,
        minHeight: 0,
        borderRightWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: "transparent",
      }}
    >
      {/* Header: 文件 + [file-plus] */}
      <View
        style={{
          height: 40,
          paddingHorizontal: SPACE["3.5"],
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <Text
          style={{
            fontSize: FONT.xs,
            fontWeight: WEIGHT.medium,
            color: themeColor("text-secondary", tokens().textSecondary),
          }}
        >
          {tr("team.skills.detail.files")}
        </Text>
        <If when={props.canManage()}>
          <Button
            testID="team-skill-new-file-btn"
            accessibilityLabel={tr("team.skills.detail.newFile")}
            onPress={() => {
              addingFile.set(!addingFile());
              newFileDraft.set("");
              newFileError.set(null);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 24,
              height: 24,
              borderRadius: RADIUS.sm,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="file-plus" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        </If>
      </View>

      <Scroll style={{ flex: 1, minHeight: 0, paddingHorizontal: SPACE["2.5"], paddingBottom: SPACE["4"] }}>
        <View style={{ gap: SPACE["3"] }}>
          {/* Inline new file form */}
          <If when={addingFile()}>
            <View
              testID="team-skill-new-file-form"
              style={{
                padding: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                gap: SPACE["1.5"],
              }}
            >
              <Input
                autoCorrect={false}
                testID="team-skill-new-file-input"
                autoFocus
                value={newFileDraft()}
                placeholder={tr("team.skills.create.filePathPlaceholder")}
                onChange={({ value }) => {
                  newFileDraft.set(value);
                  newFileError.set(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitNewFile();
                  if (e.key === "Escape") {
                    addingFile.set(false);
                    newFileError.set(null);
                  }
                }}
                style={{
                  height: 28,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.sm,
                  borderWidth: 1,
                  borderColor: newFileError()
                    ? themeColor("error-border", tokens().destructive)
                    : themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("content-area", tokens().surface),
                  fontSize: FONT.xs,
                  color: themeColor("text-primary", tokens().textPrimary),
                  placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                }}
              />
              <If when={Boolean(newFileError())}>
                <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
                  {newFileError() ?? ""}
                </Text>
              </If>
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["1.5"] }}>
                <Button
                  onPress={() => {
                    addingFile.set(false);
                    newFileError.set(null);
                  }}
                  style={{ paddingHorizontal: SPACE["2"], paddingVertical: 3, borderRadius: RADIUS.sm }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("common.cancel")}
                  </Text>
                </Button>
                <Button
                  testID="team-skill-new-file-submit"
                  disabled={props.busy()}
                  onPress={() => void submitNewFile()}
                  style={{
                    paddingHorizontal: SPACE["2.5"],
                    paddingVertical: 3,
                    borderRadius: RADIUS.sm,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {tr("team.skills.detail.newFile")}
                  </Text>
                </Button>
              </View>
            </View>
          </If>

          {/* 主文件 (SKILL.md) */}
          <View style={{ gap: SPACE["1"] }}>
            <Text
              style={{
                paddingHorizontal: SPACE["1.5"],
                fontSize: FONT["11"],
                fontWeight: WEIGHT.medium,
                color: themeColor("text-tertiary", tokens().textTertiary),
              }}
            >
              {tr("team.skills.detail.mainFile")}
            </Text>
            <Button
              testID="team-skill-tree-SKILL.md"
              onPress={() => props.onSelectFile(SKILL_MAIN_FILE)}
              hoverStyle={
                isMainSelected()
                  ? undefined
                  : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
              }
              style={{
                height: 30,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.md,
                backgroundColor: isMainSelected()
                  ? themeColor("sidebar-item-active", tokens().surfaceChip)
                  : "transparent",
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
              }}
            >
              <Icon
                name="file-text"
                size={13}
                color={
                  isMainSelected()
                    ? themeColor("text-primary", tokens().textPrimary)
                    : themeColor("text-tertiary", tokens().textTertiary)
                }
              />
              <Text
                style={{
                  flex: 1,
                  fontSize: FONT["13"],
                  fontWeight: isMainSelected() ? WEIGHT.medium : WEIGHT.normal,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              >
                {SKILL_MAIN_FILE}
              </Text>
              <If when={isMainDirty()}>
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("warning-fg", tokens().warning),
                  }}
                />
              </If>
            </Button>
          </View>

          {/* 支持文件 N */}
          <If when={supportFiles().length > 0}>
            <View testID="team-skill-files" style={{ gap: SPACE["1"] }}>
              <Text
                style={{
                  paddingHorizontal: SPACE["1.5"],
                  fontSize: FONT["11"],
                  fontWeight: WEIGHT.medium,
                  color: themeColor("text-tertiary", tokens().textTertiary),
                }}
              >
                {trVars("team.skills.detail.supportFiles", { count: String(supportFiles().length) })}
              </Text>
              <View style={{ gap: 2 }}>{renderNodes(treeNodes(), 0)}</View>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
