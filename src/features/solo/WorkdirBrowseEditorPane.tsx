/**
 * [INPUT]:  Active WorkdirBrowse tabs, `fileEditorDraftStore` view states, and save/conflict/reload/close handlers.
 * [OUTPUT]: Center multi-tab Editor/Preview pane (`WorkdirBrowseEditorPane`) + shared browse tab helpers for `WorkdirBrowseView.tsx`.
 * [POS]:    Solo full-page workspace browser (`src/features/solo/`, deferred `WorkdirBrowseView` chunk).
 */
import { Image, Scroll, Text, View } from "nsh";
import { Button, Editor, TextView } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import {
  getFileEditorViewState,
  recordFileEditorInput,
  type FileEditorScope,
} from "../../state/fileEditorDraftStore";
import { openImageLightbox } from "../../state/lightboxStore";
import { codeFontSize, resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { activeTheme } from "../../theme/themeStore";

export type BrowseTabLoadState = "loading" | "ready" | "error" | "truncated" | "binary";

export interface OpenBrowseTab {
  key: string;
  workspaceId: string;
  workspaceRootUri: string;
  path: string;
  size?: number;
  mode: "edit" | "preview";
  loadState: BrowseTabLoadState;
  loadError: string | null;
  readOnlyContent: string;
  readOnlyMessage: string | null;
  fetchingLarge: boolean;
}

export const BROWSE_SURFACE_ID = "browse";

export function makeBrowseTabKey(workspaceId: string, workspaceRootUri: string, relPath: string): string {
  return `${workspaceId || "default"}\0${workspaceRootUri}\0${relPath}`;
}

export function scopeForTab(tab: Pick<OpenBrowseTab, "workspaceId" | "workspaceRootUri" | "path">): FileEditorScope {
  return {
    workspaceId: tab.workspaceId || "default",
    rootUri: tab.workspaceRootUri,
    relPath: tab.path,
    surfaceId: BROWSE_SURFACE_ID,
  };
}

export function isMarkdownFile(path: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(path);
}

export function isImageFile(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i.test(path);
}

export function tabEditorView(tab: OpenBrowseTab | null) {
  if (!tab || tab.loadState !== "ready") {
    return {
      baseline: "",
      draft: "",
      dirty: false,
      saving: false,
      saveDisabled: true,
      saveError: null,
      conflict: null,
      editVersion: 0,
      instanceId: 0,
      hasRecord: false,
    };
  }
  return getFileEditorViewState(scopeForTab(tab), "");
}

export function WorkdirBrowseEditorPane(props: {
  visibleTabs: () => OpenBrowseTab[];
  activeTabKey: () => string;
  activeTab: () => OpenBrowseTab | null;
  chatRailOpen: () => boolean;
  onSelectTab: (key: string) => void;
  onCloseTab: (key: string) => void;
  onTogglePreview: (tab: OpenBrowseTab) => void;
  onSaveActive: (opts?: { forceOverwrite?: boolean; expectedConflictDetectedAt?: number }) => void;
  onReloadConflict: () => void;
  onRetryLoad: (path: string) => void;
  onToggleRail: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const activeView = () => tabEditorView(props.activeTab());
  const isTabDirty = (tab: OpenBrowseTab | null) => tabEditorView(tab).dirty;

  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      <View
        style={{
          height: 36,
          paddingHorizontal: 8,
          borderBottomWidth: 1,
          borderColor: tokens().borderSubtle,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <Scroll horizontal style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Each of={props.visibleTabs()} key={(t) => t.key}>
              {(t) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 6,
                    backgroundColor:
                      props.activeTabKey() === t().key ? tokens().accentSoft : tokens().surfaceCard,
                  }}
                >
                  <Button testID={`browse-tab-${t().path}`} onPress={() => props.onSelectTab(t().key)}>
                    <Text style={{ fontSize: 12, color: tokens().textPrimary }}>
                      {`${t().path.split("/").pop() ?? t().path}${isTabDirty(t()) ? " •" : ""}`}
                    </Text>
                  </Button>
                  <Button
                    testID={`browse-tab-close-${t().path}`}
                    accessibilityLabel={`${tr("common.close")} ${t().path}`}
                    onPress={() => props.onCloseTab(t().key)}
                    style={{ padding: 1 }}
                  >
                    <Icon name="x" size={10} color={tokens().textTertiary} />
                  </Button>
                </View>
              )}
            </Each>
          </View>
        </Scroll>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 0 }}>
          <If when={Boolean(props.activeTab() && props.activeTab()!.loadState === "ready" && isMarkdownFile(props.activeTab()!.path))}>
            <Button
              testID="browse-toggle-preview-btn"
              onPress={() => {
                const cur = props.activeTab();
                if (cur) props.onTogglePreview(cur);
              }}
              style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: tokens().surfaceCard }}
            >
              <Text style={{ fontSize: 12, color: tokens().textSecondary }}>
                {props.activeTab()?.mode === "preview" ? tr("solo.plan.mode.edit") : tr("browse.preview")}
              </Text>
            </Button>
          </If>
          <If when={Boolean(props.activeTab()?.loadState === "ready" && activeView().dirty)}>
            <Button
              testID="browse-save-btn"
              disabled={activeView().saveDisabled}
              onPress={() => props.onSaveActive()}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: tokens().accentBg,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Icon name="save" size={11} color={tokens().accentFg} />
              <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().accentFg }}>
                {activeView().saveDisabled ? "…" : tr("common.save")}
              </Text>
            </Button>
          </If>
          <Button
            testID="browse-toggle-rail-btn"
            onPress={props.onToggleRail}
            style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: tokens().surfaceCard }}
          >
            <Text style={{ fontSize: 12, color: tokens().textSecondary }}>
              {props.chatRailOpen() ? tr("browse.hideRail") : tr("browse.showRail")}
            </Text>
          </Button>
        </View>
      </View>

      <If
        when={props.activeTab()}
        else={
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontSize: 13, color: tokens().textTertiary }}>{tr("browse.selectFile")}</Text>
          </View>
        }
      >
        {(tab) => {
          const view = () => tabEditorView(tab());
          return (
            <View style={{ flex: 1, minHeight: 0 }}>
              <If when={view().saveError}>
                {(errText) => (
                  <View
                    testID="browse-save-error"
                    role="alert"
                    style={{
                      marginHorizontal: 8,
                      marginTop: 6,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: tokens().destructive,
                      backgroundColor: tokens().surfaceElevated,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <Icon name="circle-alert" size={12} color={tokens().destructive} />
                    <Text style={{ flex: 1, minWidth: 0, fontSize: 11, color: tokens().destructive }}>
                      {errText()}
                    </Text>
                  </View>
                )}
              </If>

              <If when={view().conflict}>
                {(conflictInfo) => (
                  <View
                    testID="browse-conflict-banner"
                    role="alert"
                    style={{
                      marginHorizontal: 8,
                      marginTop: 6,
                      paddingHorizontal: 8,
                      paddingVertical: 6,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: tokens().warning,
                      backgroundColor: tokens().surfaceElevated,
                      gap: 6,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Icon name="triangle-alert" size={12} color={tokens().warning} />
                      <Text style={{ flex: 1, minWidth: 0, fontSize: 11, color: tokens().textPrimary }}>
                        {conflictInfo().message}
                      </Text>
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Button
                        testID="browse-conflict-reload-btn"
                        onPress={props.onReloadConflict}
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 6,
                          backgroundColor: tokens().surfaceCard,
                          borderWidth: 1,
                          borderColor: tokens().borderSubtle,
                        }}
                      >
                        <Text style={{ fontSize: 11, color: tokens().textPrimary }}>
                          {tr("rsb.files.conflictReload")}
                        </Text>
                      </Button>
                      <Button
                        testID="browse-conflict-overwrite-btn"
                        disabled={view().saving}
                        onPress={() => {
                          props.onSaveActive({
                            forceOverwrite: true,
                            expectedConflictDetectedAt: conflictInfo().detectedAt,
                          });
                        }}
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 6,
                          backgroundColor: tokens().warning,
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().accentFg }}>
                          {tr("rsb.files.conflictOverwrite")}
                        </Text>
                      </Button>
                    </View>
                  </View>
                )}
              </If>

              <If
                when={tab().loadState === "loading"}
                else={
                  <If
                    when={tab().loadState === "error"}
                    else={
                      <If
                        when={tab().loadState === "truncated" || tab().loadState === "binary"}
                        else={
                          <If
                            when={tab().mode === "preview"}
                            else={
                              <Editor
                                testID="browse-code-editor"
                                value={view().draft}
                                language={tab().path}
                                lineNumbers
                                fontFamily={resolvedCodeFontFamily()}
                                fontSize={codeFontSize()}
                                onChange={({ value }) => {
                                  recordFileEditorInput(scopeForTab(tab()), value);
                                }}
                                style={{ flex: 1 }}
                              />
                            }
                          >
                            <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16 }}>
                              <If
                                when={isImageFile(tab().path)}
                                else={<TextView markdown={view().draft} options={{ math: true, alerts: true }} selectable />}
                              >
                                <Button
                                  onPress={() => {
                                    const uri = tab().path.toLowerCase().endsWith(".svg")
                                      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(view().draft)}`
                                      : view().draft;
                                    openImageLightbox(uri, tab().path);
                                  }}
                                >
                                  <Image
                                    src={
                                      tab().path.toLowerCase().endsWith(".svg")
                                        ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(view().draft)}`
                                        : view().draft
                                    }
                                    style={{ width: 400, height: 280, objectFit: "contain" }}
                                  />
                                </Button>
                              </If>
                            </Scroll>
                          </If>
                        }
                      >
                        <View style={{ flex: 1, minHeight: 0, padding: 8, gap: 6 }}>
                          <View
                            testID="browse-truncated-banner"
                            role="status"
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: tokens().warning,
                              backgroundColor: tokens().surfaceElevated,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 6,
                            }}
                          >
                            <Icon name="info" size={12} color={tokens().warning} />
                            <Text style={{ flex: 1, minWidth: 0, fontSize: 11, color: tokens().textPrimary }}>
                              {tab().readOnlyMessage || tr("rsb.files.truncatedReadOnly")}
                            </Text>
                          </View>
                          <If when={tab().loadState === "truncated"}>
                            <Scroll style={{ flex: 1, minHeight: 0 }}>
                              <Text
                                testID="browse-truncated-preview"
                                style={{ fontSize: 12, color: tokens().textPrimary, padding: 6 }}
                              >
                                {tab().readOnlyContent}
                              </Text>
                            </Scroll>
                          </If>
                        </View>
                      </If>
                    }
                  >
                    <View
                      testID="browse-load-error"
                      role="alert"
                      style={{
                        flex: 1,
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 8,
                        padding: 16,
                      }}
                    >
                      <Icon name="circle-alert" size={20} color={tokens().destructive} />
                      <Text style={{ fontSize: 13, fontWeight: "600", color: tokens().destructive }}>
                        {`${tr("rsb.files.openFailed")}: ${tab().path}`}
                      </Text>
                      <Text style={{ fontSize: 12, color: tokens().textSecondary }}>
                        {tab().loadError ?? ""}
                      </Text>
                      <Button
                        testID="browse-load-retry-btn"
                        onPress={() => props.onRetryLoad(tab().path)}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 5,
                          borderRadius: 6,
                          backgroundColor: tokens().accentBg,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().accentFg }}>
                          {tr("rsb.files.retryLoad")}
                        </Text>
                      </Button>
                    </View>
                  </If>
                }
              >
                <View
                  testID={tab().fetchingLarge ? "browse-fetching-large" : "browse-loading-file"}
                  style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16 }}
                >
                  <Text style={{ fontSize: 12, color: tokens().textSecondary }}>
                    {tab().fetchingLarge ? tr("rsb.files.fetchingLarge") : tr("rsb.files.loading")}
                  </Text>
                </View>
              </If>

              <View
                style={{
                  height: 24,
                  paddingHorizontal: 10,
                  borderTopWidth: 1,
                  borderColor: tokens().borderSubtle,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text style={{ fontSize: 11, color: tokens().textTertiary }}>{tab().path}</Text>
                <Text style={{ fontSize: 11, color: tokens().textTertiary }}>
                  {`${tab().size ?? (tab().loadState === "ready" ? view().draft.length : tab().readOnlyContent.length)} B`}
                </Text>
              </View>
            </View>
          );
        }}
      </If>
    </View>
  );
}
