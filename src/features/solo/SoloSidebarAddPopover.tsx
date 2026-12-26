/**
 * [INPUT]:  Workspace creation/import actions from `state/appStore`, `addRemoteProjectModalOpen`,
 *           `pendingDirectoryImportRetry`, `Picker`.
 * [OUTPUT]: `SoloSidebarFolderImportRetryBar` (partial directory-import retry banner) and
 *           `SoloSidebarAddPopover` (`+` project menu: new workspace, open local folder,
 *           add remote SSH project, import files/ZIP + demo import).
 * [POS]:    Add-project popover & import-retry bar extracted from `SoloSidebarContent.tsx`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Picker, Text, View, signal, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, beatriceTooltip, requestConfirm, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import {
  connectionMode,
  createWorkspace,
  importWorkspaceFromFilesAction,
  pendingDirectoryImportRetry,
  pickAndImportLocalFolderAction,
  retryImportWorkspaceDirectoryFilesAction,
} from "../../state/appStore";
import { addRemoteProjectModalOpen } from "../../state/m3Store";
import { stay } from "../../state/windowState";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { messageOf } from "../../utils/errors";
import { reportSilentError } from "../../utils/diagnostics";

export function SoloSidebarFolderImportRetryBar(props: {
  importBusy: Signal<boolean>;
}) {
  const tokens = () => activeTheme().tokens;

  async function handleRetryFolderImport(): Promise<void> {
    if (props.importBusy()) return;
    props.importBusy.set(true);
    try {
      const res = await stay(retryImportWorkspaceDirectoryFilesAction({
        confirmOverwrite: (collisionPaths) =>
          requestConfirm({
            testID: "solo-folder-import-overwrite-confirm",
            title: tr("rsb.files.uploadOverwriteTitle"),
            description: `${tr("rsb.files.uploadOverwriteDesc")}\n${collisionPaths.join(", ")}`,
            confirmLabel: tr("rsb.files.uploadOverwriteConfirm"),
            cancelLabel: tr("rsb.files.uploadOverwriteSkip"),
            destructive: true,
          }),
      }));
      if (res && res.uploadedCount > 0 && res.failedEntries.length === 0 && (res.skippedCount ?? 0) === 0) {
        showToast({
          id: "ws-imported",
          title: `${tr("importWs.openFolderSuccess")}: ${res.workspace}`,
          tone: "success",
        });
      }
    } finally {
      props.importBusy.set(false);
    }
  }

  return (
    <If when={pendingDirectoryImportRetry() !== null}>
      <View
        testID="solo-folder-import-retry-bar"
        style={{
          marginHorizontal: SPACE["2"],
          marginBottom: SPACE["1.5"],
          padding: SPACE["2"],
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: tokens().destructive,
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          gap: SPACE["1.5"],
        }}
      >
        <Text style={{ fontSize: FONT.xs, color: tokens().destructive }}>
          {`${tr("importWs.openFolderPartial")} (${pendingDirectoryImportRetry()?.entries.length ?? 0})`}
        </Text>
        <If when={Boolean(pendingDirectoryImportRetry()?.reason)}>
          <Text style={{ fontSize: FONT.xs, color: tokens().textSecondary, numberOfLines: 2, textOverflow: "ellipsis" }}>
            {pendingDirectoryImportRetry()?.reason ?? ""}
          </Text>
        </If>
        <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
          <Button
            testID="solo-folder-import-retry-btn"
            disabled={props.importBusy()}
            onPress={() => {
              void handleRetryFolderImport();
            }}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: 4,
              borderRadius: RADIUS.sm,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
              {tr("importWs.openFolderRetry")}
            </Text>
          </Button>
          <Button
            testID="solo-folder-import-dismiss-btn"
            onPress={() => pendingDirectoryImportRetry.set(null)}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: 4,
              borderRadius: RADIUS.sm,
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("common.cancel")}
            </Text>
          </Button>
        </View>
      </View>
    </If>
  );
}

export function SoloSidebarAddPopover(props: {
  addMenuOpen: Signal<boolean>;
  importOpen: Signal<boolean>;
  importBusy: Signal<boolean>;
}) {
  const tokens = () => activeTheme().tokens;
  const newWsDraft = signal("");
  const importWsDraft = signal("");

  async function handleCreateWorkspace(): Promise<void> {
    const name = newWsDraft().trim();
    if (!name) return;
    newWsDraft.set("");
    await stay(createWorkspace(name));
    props.addMenuOpen.set(false);
    showToast({ title: `${tr("toast.workspaceCreated")}: ${name}`, tone: "success" });
  }

  async function handleOpenLocalFolder(): Promise<void> {
    if (props.importBusy()) return;
    props.importBusy.set(true);
    try {
      const res = await stay(pickAndImportLocalFolderAction(importWsDraft().trim() || undefined));
      if (res) {
        importWsDraft.set("");
        props.importOpen.set(false);
        props.addMenuOpen.set(false);
      }
    } finally {
      props.importBusy.set(false);
    }
  }

  async function handlePickWorkspaceFiles(): Promise<void> {
    if (props.importBusy()) return;
    const picked = await stay(
      Picker.pickFiles({ multiple: true }).catch((err) => {
        reportSilentError("sidebar.pickWorkspaceFiles", err);
        showToast({ title: tr("common.pickFilesFailed"), description: messageOf(err), tone: "error" });
        return [];
      }),
    );
    if (!picked.length) return;
    props.importBusy.set(true);
    try {
      const files: Array<{ name: string; bytes: Uint8Array; mimeType?: string }> = [];
      for (const item of picked) {
        if (!item.file || item.status === "tooLarge") continue;
        const buf = new Uint8Array(await stay(item.file.arrayBuffer()));
        files.push({ name: item.name, bytes: buf, mimeType: item.file.type || undefined });
      }
      if (!files.length) return;
      const firstBase = files[0].name.replace(/\.zip$/i, "");
      const desired = importWsDraft().trim() || firstBase || "imported-workspace";
      const res = await stay(importWorkspaceFromFilesAction(desired, files));
      importWsDraft.set("");
      props.importOpen.set(false);
      props.addMenuOpen.set(false);
      showToast({
        id: "ws-imported",
        title: `${tr("toast.workspaceImported")}: ${res.workspace}`,
        tone: "success",
      });
    } catch (err) {
      showToast({
        id: "ws-imported",
        title: messageOf(err),
        tone: "error",
      });
    } finally {
      props.importBusy.set(false);
    }
  }

  async function handleDemoWorkspaceImport(): Promise<void> {
    if (props.importBusy()) return;
    props.importBusy.set(true);
    try {
      const desired = importWsDraft().trim() || "demo-archive-kit";
      const sample = new TextEncoder().encode("PK\x05\x06demo-kit");
      const res = await stay(importWorkspaceFromFilesAction(desired, [
        { name: `${desired}.zip`, bytes: sample, mimeType: "application/zip" },
      ]));
      importWsDraft.set("");
      props.importOpen.set(false);
      props.addMenuOpen.set(false);
      showToast({
        id: "ws-imported",
        title: `${tr("toast.workspaceImported")}: ${res.workspace}`,
        tone: "success",
      });
    } finally {
      props.importBusy.set(false);
    }
  }

  return (
    <AppPopover
      testID="solo-projects-add-popover"
      open={props.addMenuOpen()}
      onOpenChange={({ open: next }) => props.addMenuOpen.set(next)}
      placement="bottom"
      align="end"
      popupStyle={{ width: 244, padding: SPACE["3"] }}
      trigger={
        <Button
          testID="solo-projects-add-btn"
          tooltip={beatriceTooltip(tr("solo.addProject"))}
          accessibilityLabel={tr("solo.addProject")}
          hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().sidebarItemHover) }}
          style={{
            width: 24,
            height: 24,
            borderRadius: RADIUS.full,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name="plus"
            size={14}
            color={themeColor("sidebar-list-muted", tokens().textTertiary)}
          />
        </Button>
      }
    >
      <View style={{ gap: SPACE["2.5"] }}>
        <Text
          style={{
            fontSize: FONT.xs,
            fontWeight: WEIGHT.medium,
            color: themeColor("text-secondary", tokens().textSecondary),
          }}
        >
          {tr("solo.projects")}
        </Text>
        <View style={{ flexDirection: "row", gap: SPACE["1.5"], alignItems: "center" }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Input
              autoCorrect={false}
              testID="solo-new-ws-input"
              value={newWsDraft()}
              placeholder={tr("solo.createWsPlaceholder")}
              onChange={({ value }) => newWsDraft.set(value)}
              onSubmit={() => {
                void handleCreateWorkspace();
              }}
              style={{
                paddingHorizontal: SPACE["2.5"],
                paddingVertical: 6,
                borderRadius: RADIUS.lg,
                borderWidth: 1,
                borderColor: themeColor("chat-input-border", tokens().chatInputBorder),
                backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
                placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                caretColor: themeColor("caret-accent", tokens().accentBg),
              }}
            />
          </View>
          <Button
            testID="solo-new-ws-btn"
            onPress={() => {
              void handleCreateWorkspace();
            }}
            hoverStyle={{ opacity: 0.9 }}
            style={{
              width: 28,
              height: 28,
              borderRadius: RADIUS.lg,
              backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name="plus"
              size={14}
              color={themeColor("accent-pure-cta-fg", tokens().accentFg)}
            />
          </Button>
        </View>

        <View
          style={{
            height: 1,
            backgroundColor: themeColor("border-default", tokens().borderDefault),
          }}
        />

        <Button
          testID="solo-open-folder-btn"
          disabled={props.importBusy()}
          onPress={() => {
            void handleOpenLocalFolder();
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <Icon name="folder" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("importWs.openFolder")}
          </Text>
        </Button>

        <Button
          testID="solo-add-remote-project-btn"
          onPress={() => {
            props.addMenuOpen.set(false);
            addRemoteProjectModalOpen.set(true);
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <Icon name="cloud" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("importWs.addRemoteProject")}
          </Text>
        </Button>

        <Button
          testID="solo-import-ws-btn"
          onPress={() => props.importOpen.set(!props.importOpen())}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2"],
            borderRadius: RADIUS.md,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <Icon name="folder-up" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("importWs.title")}
          </Text>
        </Button>

        <If when={props.importOpen()}>
          <View testID="solo-import-ws-popover" style={{ gap: SPACE["2"] }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("importWs.desc")}
            </Text>
            <Input
              autoCorrect={false}
              testID="solo-import-ws-name"
              value={importWsDraft()}
              placeholder={tr("importWs.namePlaceholder")}
              onChange={({ value }) => importWsDraft.set(value)}
              style={{
                paddingHorizontal: SPACE["2"],
                paddingVertical: 6,
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("chat-input-border", tokens().chatInputBorder),
                backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
                placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                caretColor: themeColor("caret-accent", tokens().accentBg),
              }}
            />
            <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
              <Button
                testID="solo-import-ws-pick-btn"
                onPress={() => {
                  void handlePickWorkspaceFiles();
                }}
                disabled={props.importBusy()}
                hoverStyle={{ opacity: 0.9 }}
                style={{
                  flex: 1,
                  height: 28,
                  borderRadius: RADIUS.md,
                  backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  alignItems: "center",
                  justifyContent: "center",
                  paddingHorizontal: SPACE["2"],
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: WEIGHT.medium,
                    color: themeColor("accent-pure-cta-fg", tokens().accentFg),
                  }}
                >
                  {tr("importWs.pickBtn")}
                </Text>
              </Button>
              <If when={connectionMode() === "demo"}>
                <Button
                  testID="solo-import-ws-demo-btn"
                  onPress={() => {
                    void handleDemoWorkspaceImport();
                  }}
                  disabled={props.importBusy()}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 28,
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: SPACE["2"],
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("importWs.demoBtn")}
                  </Text>
                </Button>
              </If>
            </View>
          </View>
        </If>
      </View>
    </AppPopover>
  );
}
