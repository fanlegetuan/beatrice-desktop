import { Scroll, Text, View, effect, signal } from "nsh";
import { Button, Input, Tab, Tabs } from "nsh/base";
import { Icon } from "../../components/Icon";
import { requestConfirm, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSession,
  activeWorkspace,
  connectionMode,
  credentials,
  refreshCurrentCredentials,
} from "../../state/appStore";
import { authEpochVersion } from "../../state/authEpoch";
import {
  isSamePluginIdentity,
  pluginsByEngine,
  refreshPersonalSkillsAction,
  refreshPluginsAction,
  togglePluginAction,
  uninstallPluginAction,
  uninstallSkillAction,
} from "../../state/m3Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine, AwbPluginItem } from "../../transport/types";
import { PluginAddDialog, PluginDetailView, SkillsTabSection } from "./PluginsSubpanels";
import { messageOf } from "../../utils/errors";

type ContentTypeTab = "plugins" | "skills";

function pairRows<T>(items: T[]): Array<[T, T | null]> {
  const rows: Array<[T, T | null]> = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push([items[i], items[i + 1] ?? null]);
  }
  return rows;
}

/**
 * Dedicated Plugins & Personal Skills page mirroring upstream `PluginManagementLayout`
 * (`插件 | Skills` top switcher + search pill) and `AwbClaudePluginPage` (`Claude Code | Codex`
 * text engine switcher, `已安装 N`, `+ 添加插件`, empty card, and 2-column installed card grid).
 */
export function PluginsSkillsView() {
  const tokens = () => activeTheme().tokens;
  const contentType = signal<ContentTypeTab>("plugins");
  const activeEngine = signal<AgentEngine>("claude-code");
  const filterQuery = signal("");
  const addDialogOpen = signal(false);
  const viewWidth = signal(920);
  const narrowPlugins = () => viewWidth() < 640;
  const selectedPlugin = signal<{ engine: AgentEngine; name: string; marketplace?: string } | null>(null);

  // Sync plugins & personal/workspace skills on mount, tab re-entry, engine/workspace/account change (D-51 / X02).
  let lastRefreshKey = "";
  effect(() => {
    const authVer = authEpochVersion();
    const mode = connectionMode();
    const creds = credentials();
    const wsUri = activeWorkspace()?.rootUri ?? "";
    const tab = contentType();
    const eng = activeEngine();
    const sessEng = activeSession()?.engine ?? eng;
    const key = `${authVer}|${mode}|${creds?.userId ?? ""}|${wsUri}|${tab}|${eng}|${sessEng}`;
    if (key === lastRefreshKey) return;
    lastRefreshKey = key;
    if (mode !== "real" || !creds) return;
    if (tab === "skills") {
      void refreshPersonalSkillsAction(mode, creds, sessEng, wsUri, refreshCurrentCredentials);
    } else {
      void refreshPluginsAction(mode, creds, refreshCurrentCredentials);
    }
  });

  // Reset open detail view on account switch so Account A's plugin detail never lingers in Account B.
  let lastAuthVer = authEpochVersion();
  effect(() => {
    const ver = authEpochVersion();
    if (ver !== lastAuthVer) {
      lastAuthVer = ver;
      selectedPlugin.set(null);
      addDialogOpen.set(false);
    }
  });

  const visiblePlugins = () => {
    const q = filterQuery().trim().toLowerCase();
    return (pluginsByEngine()[activeEngine()] ?? []).filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q) ||
        (p.marketplace ?? "").toLowerCase().includes(q),
    );
  };

  const detailPlugin = (): AwbPluginItem | null => {
    const sel = selectedPlugin();
    if (!sel) return null;
    return (
      (pluginsByEngine()[sel.engine] ?? []).find((p) =>
        isSamePluginIdentity(p, sel.name, sel.marketplace),
      ) ?? null
    );
  };

  async function handleConfirmUninstallPlugin(
    engine: AgentEngine,
    name: string,
    marketplace?: string,
  ): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("dialog.removePluginTitle"),
      description: name,
      destructive: true,
    });
    if (!ok) return;
    try {
      await uninstallPluginAction(
        connectionMode(),
        credentials(),
        engine,
        name,
        marketplace,
        refreshCurrentCredentials,
      );
      const sel = selectedPlugin();
      if (sel && sel.engine === engine && isSamePluginIdentity(sel, name, marketplace)) {
        selectedPlugin.set(null);
      }
      showToast({ title: tr("toast.pluginRemoved"), description: name, tone: "info" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  async function handleConfirmUninstallSkill(name: string): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("dialog.removeSkillTitle"),
      description: name,
      destructive: true,
    });
    if (!ok) return;
    try {
      await uninstallSkillAction(connectionMode(), credentials(), name, refreshCurrentCredentials);
      showToast({ title: tr("toast.skillRemoved"), description: name, tone: "info" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  function renderPluginCard(getPlugin: () => AwbPluginItem) {
    const engine = () => activeEngine();
    const metaLabel = () => {
      const plugin = getPlugin();
      const rawMarket = plugin.marketplace?.trim();
      const source = rawMarket && rawMarket !== "beatrice-local" ? rawMarket : tr("plugins.sourceRemotePersonal");
      return plugin.version ? `v${plugin.version} · ${source}` : source;
    };
    const suffixForId = () => {
      const p = getPlugin();
      const sameNameCount = (pluginsByEngine()[engine()] ?? []).filter((x) => x.name === p.name).length;
      if (sameNameCount > 1 && p.marketplace?.trim()) {
        return `${p.name}@${p.marketplace.trim()}`;
      }
      return p.name;
    };

    return (
      <View
        testID={`plugin-card-${suffixForId()}`}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 100,
          padding: SPACE["3"],
          borderRadius: 12,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
          gap: SPACE["2"],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: SPACE["2"] }}>
          <Button
            testID={`plugin-open-${suffixForId()}`}
            accessibilityLabel={getPlugin().name}
            onPress={() => {
              const p = getPlugin();
              selectedPlugin.set({ engine: engine(), name: p.name, marketplace: p.marketplace });
            }}
            style={{ flex: 1, minWidth: 0, alignItems: "flex-start", gap: SPACE["1"] }}
          >
            <Text
              style={{
                fontSize: FONT.sm,
                fontWeight: WEIGHT.medium,
                color: themeColor("msg-assistant-text", tokens().textPrimary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {getPlugin().name}
            </Text>
            <If when={Boolean(getPlugin().description)}>
              <Text
                style={{
                  fontSize: FONT.xs,
                  lineHeight: 16,
                  color: themeColor("cmd-palette-item-meta", tokens().textSecondary),
                  numberOfLines: 2,
                  textOverflow: "ellipsis",
                }}
              >
                {getPlugin().description ?? ""}
              </Text>
            </If>
          </Button>
          <Button
            testID={`plugin-uninstall-${getPlugin().name}`}
            accessibilityLabel={`${tr("plugins.uninstall")} ${getPlugin().name}`}
            onPress={() => {
              const plugin = getPlugin();
              void handleConfirmUninstallPlugin(engine(), plugin.name, plugin.marketplace);
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 26,
              height: 26,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon name="trash-2" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Text
            style={{
              fontSize: FONT["11"],
              color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {metaLabel()}
          </Text>
          <If when={!getPlugin().enabled}>
            <View
              style={{
                paddingHorizontal: SPACE["2"],
                paddingVertical: 1,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
              }}
            >
              <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {tr("common.disabled")}
              </Text>
            </View>
          </If>
        </View>
      </View>
    );
  }

  return (
    <View
      testID="solo-plugins-view"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - viewWidth()) > 4) {
          viewWidth.set(bounds.size.width);
        }
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0 }}
    >
      {/* Upstream PluginManagementHeader: 64px top bar, left `[ 插件 | Skills ]` frosted pill + right search pill */}
      <If when={!detailPlugin()}>
        <View
          testID="plugins-top-header"
          style={{
            height: 64,
            flexShrink: 0,
            paddingHorizontal: SPACE["3"],
            alignItems: "center",
          }}
        >
          <View
            style={{
              width: "100%",
              maxWidth: 920,
              height: "100%",
              paddingHorizontal: narrowPlugins() ? 12 : 48,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: narrowPlugins() ? SPACE["2"] : SPACE["4"],
            }}
          >
            <Tabs
              testID="plugins-content-tabs"
              orientation="horizontal"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 0,
                padding: 2,
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                flexShrink: 0,
              }}
            >
              <Tab
                testID="plugins-top-tab-plugins"
                selected={contentType() === "plugins"}
                onPress={() => contentType.set("plugins")}
                style={{
                  height: 32,
                  minWidth: 88,
                  paddingHorizontal: SPACE["4"],
                  borderRadius: RADIUS.full,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor:
                    contentType() === "plugins"
                      ? themeColor("surface-elevated", tokens().surfaceElevated)
                      : "transparent",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT["13"],
                    fontWeight: WEIGHT.medium,
                    color:
                      contentType() === "plugins"
                        ? themeColor("text-primary", tokens().textPrimary)
                        : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {tr("solo.nav.plugins")}
                </Text>
              </Tab>

              <Tab
                testID="plugins-tab-skills"
                selected={contentType() === "skills"}
                onPress={() => contentType.set("skills")}
                style={{
                  height: 32,
                  minWidth: 88,
                  paddingHorizontal: SPACE["4"],
                  borderRadius: RADIUS.full,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor:
                    contentType() === "skills"
                      ? themeColor("surface-elevated", tokens().surfaceElevated)
                      : "transparent",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT["13"],
                    fontWeight: WEIGHT.medium,
                    color:
                      contentType() === "skills"
                        ? themeColor("text-primary", tokens().textPrimary)
                        : themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  Skills
                </Text>
              </Tab>
            </Tabs>

            <View
              style={{
                width: narrowPlugins() ? 180 : 260,
                flexShrink: 1,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
                paddingHorizontal: SPACE["3"],
                height: 36,
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              }}
            >
              <Icon name="search" size={15} color={themeColor("text-tertiary", tokens().textTertiary)} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Input
                  autoCorrect={false}
                  testID="plugins-search-input"
                  value={filterQuery()}
                  placeholder={
                    contentType() === "plugins"
                      ? tr("plugins.searchPluginsPlaceholder")
                      : tr("plugins.searchSkillsPlaceholder")
                  }
                  onChange={({ value }) => filterQuery.set(value)}
                  style={{
                    backgroundColor: "transparent",
                    borderWidth: 0,
                    paddingVertical: 2,
                    fontSize: FONT["13"],
                    color: themeColor("text-primary", tokens().textPrimary),
                    placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                  }}
                />
              </View>
              <If when={filterQuery().trim().length > 0}>
                <Button
                  testID="plugins-search-clear-btn"
                  accessibilityLabel={tr("sidebar.searchClear")}
                  onPress={() => filterQuery.set("")}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: RADIUS.full,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="x" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                </Button>
              </If>
            </View>
          </View>
        </View>
      </If>

      <Scroll
        style={{ flex: 1, minHeight: 0, minWidth: 0 }}
        contentStyle={{ alignItems: "center", paddingHorizontal: SPACE["3"] }}
      >
        <View
          style={{
            width: "100%",
            maxWidth: 920,
            paddingHorizontal: narrowPlugins() ? 12 : 48,
            paddingTop: SPACE["8"],
            paddingBottom: 64,
            gap: 40,
          }}
        >
          <If when={detailPlugin()}>
            {(plug) => (
              <PluginDetailView
                plugin={plug}
                onBack={() => selectedPlugin.set(null)}
                onToggleEnabled={(checked) => {
                  const sel = selectedPlugin();
                  if (!sel) return;
                  void togglePluginAction(
                    connectionMode(),
                    credentials(),
                    sel.engine,
                    plug().name,
                    checked,
                    plug().marketplace,
                    refreshCurrentCredentials,
                  ).catch((err) => {
                    showToast({ title: messageOf(err), tone: "error" });
                  });
                }}
                onUninstall={() => {
                  const sel = selectedPlugin();
                  if (!sel) return;
                  void handleConfirmUninstallPlugin(sel.engine, plug().name, plug().marketplace);
                }}
              />
            )}
          </If>

          <If when={!detailPlugin() && contentType() === "plugins"}>
            <View style={{ gap: 40 }}>
              {/* Upstream AwbClaudePluginPage hero header: title + subtitle left, text-only engine switcher right */}
              <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: SPACE["4"] }}>
                <View style={{ flex: 1, minWidth: 0, paddingTop: SPACE["1"] }}>
                  <Text
                    testID="plugins-page-title"
                    style={{
                      fontSize: FONT["28"],
                      fontWeight: WEIGHT.medium,
                      lineHeight: 35,
                      color: themeColor("text-primary", tokens().textPrimary),
                    }}
                  >
                    {tr("solo.nav.plugins")}
                  </Text>
                  <Text
                    style={{
                      marginTop: SPACE["2"],
                      fontSize: FONT.sm,
                      lineHeight: 24,
                      maxWidth: 672,
                      color: themeColor("text-secondary", tokens().textSecondary),
                    }}
                  >
                    {trVars("plugins.subtitle", { appName: tr("app.title") })}
                  </Text>
                </View>

                <View
                  testID="plugins-engine-switcher"
                  style={{
                    marginTop: SPACE["2"],
                    flexShrink: 0,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["4"],
                  }}
                >
                  <Button
                    testID="plugins-tab-claude"
                    accessibilityState={{ selected: activeEngine() === "claude-code" }}
                    onPress={() => activeEngine.set("claude-code")}
                    style={{ paddingVertical: 2 }}
                  >
                    <Text
                      style={{
                        fontSize: FONT["13"],
                        fontWeight: WEIGHT.medium,
                        color:
                          activeEngine() === "claude-code"
                            ? themeColor("text-primary", tokens().textPrimary)
                            : themeColor("text-tertiary", tokens().textTertiary),
                      }}
                    >
                      Claude Code
                    </Text>
                  </Button>
                  <Button
                    testID="plugins-tab-codex"
                    accessibilityState={{ selected: activeEngine() === "codex" }}
                    onPress={() => activeEngine.set("codex")}
                    style={{ paddingVertical: 2 }}
                  >
                    <Text
                      style={{
                        fontSize: FONT["13"],
                        fontWeight: WEIGHT.medium,
                        color:
                          activeEngine() === "codex"
                            ? themeColor("text-primary", tokens().textPrimary)
                            : themeColor("text-tertiary", tokens().textTertiary),
                      }}
                    >
                      Codex
                    </Text>
                  </Button>
                </View>
              </View>

              {/* Upstream AwbPluginEngineSection: `已安装 N` + `+ 添加插件` toolbar, then empty card or 2-col grid */}
              <View style={{ gap: SPACE["3"] }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["4"] }}>
                  <Text
                    testID="plugins-installed-count"
                    style={{
                      fontSize: FONT["13"],
                      fontWeight: WEIGHT.medium,
                      color: themeColor("text-secondary", tokens().textSecondary),
                    }}
                  >
                    {trVars("plugins.installedCount", { count: visiblePlugins().length })}
                  </Text>

                  <Button
                    testID="plugins-add-btn"
                    onPress={() => addDialogOpen.set(true)}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 32,
                      paddingHorizontal: SPACE["3"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["1.5"],
                      flexShrink: 0,
                    }}
                  >
                    <Icon name="plus" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("plugins.addPlugin")}
                    </Text>
                  </Button>
                </View>

                <If
                  when={visiblePlugins().length > 0}
                  else={
                    <View
                      testID="plugins-empty-card"
                      style={{
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: themeColor("border-default", tokens().borderDefault),
                        paddingHorizontal: SPACE["4"],
                        paddingVertical: SPACE["5"],
                      }}
                    >
                      <Text
                        style={{
                          fontSize: FONT["13"],
                          lineHeight: 20,
                          color: themeColor("text-secondary", tokens().textSecondary),
                        }}
                      >
                        {activeEngine() === "codex" ? tr("plugins.emptyCodex") : tr("plugins.emptyClaude")}
                      </Text>
                    </View>
                  }
                >
                  <View testID="plugins-installed-grid" style={{ gap: SPACE["3"] }}>
                    <Each
                      of={pairRows(visiblePlugins())}
                      key={([first, second]) =>
                        `${activeEngine()}|${first.name}@${first.marketplace ?? ""}|${second ? `${second.name}@${second.marketplace ?? ""}` : ""}`
                      }
                    >
                      {(pair) => (
                        <View style={{ flexDirection: "row", gap: SPACE["3"] }}>
                          {renderPluginCard(() => pair()[0])}
                          <If
                            when={pair()[1]}
                            else={<View style={{ flex: 1, minWidth: 0 }} />}
                          >
                            {(second) => renderPluginCard(second)}
                          </If>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>
              </View>
            </View>
          </If>

          <If when={!detailPlugin() && contentType() === "skills"}>
            <SkillsTabSection
              filterQuery={filterQuery}
              onConfirmUninstallSkill={(name) => {
                void handleConfirmUninstallSkill(name);
              }}
            />
          </If>
        </View>
      </Scroll>

      <PluginAddDialog
        open={addDialogOpen}
        engine={activeEngine}
        onClose={() => addDialogOpen.set(false)}
      />
    </View>
  );
}
