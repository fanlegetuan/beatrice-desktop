/**
 * [INPUT]:  The models of Claude and Codex on the server.
 * [OUTPUT]: The "model providers" page of the settings; the models are only shown, the server decides about them.
 * [POS]:    `src/features/settings/`. Upstream: `AwbModelCatalogSection.tsx`.
 */
import { View, signal, type JSX } from "nsh";
import { tr } from "../../i18n";
import { capabilitiesByEngine } from "../../state/appStore";
import { loadModelCatalog, modelCatalogState } from "../../state/modelCatalogStore";
import { FONT, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentCapabilitiesSummary, AgentEngine } from "../../transport/types";
import { Card, Chip, FullDivider, Hint, PageTitle, PillButton, Table, TableText, Waiting, paint } from "./SettingsKit";
import { SettingsSegmentedControl } from "./settingsRowStyles";

const ENGINES: ReadonlyArray<{ id: AgentEngine; label: string; official: string }> = [
  { id: "claude-code", label: "Claude", official: "Anthropic" },
  { id: "codex", label: "Codex", official: "ChatGPT" },
];

export function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return String(tokens);
}

/** Who provides the models: the app's gateway, or the engine's own subscription; `null` when unknown. */
export function catalogSource(capabilities: Pick<AgentCapabilitiesSummary, "authMode" | "catalogSource"> | null, official: string, app: string): string | null {
  const source = (capabilities?.catalogSource ?? "").toLowerCase();
  if (capabilities?.authMode === "gateway" || source.startsWith("gateway")) return app;
  return capabilities?.authMode || /^(anthropic|chatgpt|subscription|static)/.test(source) ? official : null;
}

export type CatalogHealth = "loading" | "ok" | "stale" | "empty" | "unavailable";

export function catalogHealth(capabilities: Pick<AgentCapabilitiesSummary, "availableModels" | "catalogSource"> | null, loading: boolean): CatalogHealth {
  const source = (capabilities?.catalogSource ?? "").toLowerCase();
  if (!capabilities?.availableModels.length) {
    if (loading) return "loading";
    return !capabilities || source === "unavailable" ? "unavailable" : "empty";
  }
  // An earlier list, or the built-in one while the official list cannot be read.
  return source.endsWith("-stale") || source.startsWith("static") ? "stale" : "ok";
}

export function ModelCatalogPanel(): JSX.Element {
  const engineId = signal<AgentEngine>("claude-code");
  const engine = () => ENGINES.find((item) => item.id === engineId()) ?? ENGINES[0]!;
  const capabilities = () => capabilitiesByEngine()[engineId()] ?? null;
  const models = () => capabilities()?.availableModels ?? [];
  const state = () => modelCatalogState()[engineId()];
  const health = () => catalogHealth(capabilities(), state().loading);
  const source = () => (health() === "unavailable" ? null : catalogSource(capabilities(), engine().official, tr("app.title")));
  const widest = () => Math.max(1, ...models().map((model) => model.contextWindow ?? 0));
  const effort = (id: string) => {
    const key = `effortLevels.${id}`;
    const name = tr(key);
    return name === key ? id : name;
  };
  for (const item of ENGINES) void loadModelCatalog(item.id);

  return (
    <View testID="settings-providers-panel" style={{ gap: SPACE["3.5"] }}>
      <PageTitle title={tr("settings.awb.catalog.title")} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
        <View style={{ flexDirection: "row", gap: SPACE["1"] }}>
          <If when={source()}>
            {(name) => (
              <>
                <Hint text={`${tr("settings.awb.catalog.source")}:`} color={paint.label()} />
                <Hint text={name()} color={paint.title()} />
              </>
            )}
          </If>
        </View>
        <SettingsSegmentedControl
          ariaLabel={tr("settings.awb.catalog.engineLabel")}
          value={engineId()}
          onValueChange={(id) => engineId.set(id)}
          options={ENGINES.map((item) => {
            const count = capabilitiesByEngine()[item.id]?.availableModels.length ?? 0;
            return { value: item.id, label: count > 0 ? `${item.label} ${count}` : item.label, testID: `providers-engine-${item.id}` };
          })}
        />
      </View>

      <Card>
        <If when={health() === "stale" || health() === "unavailable"}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: 18, paddingVertical: SPACE["2.5"] }}>
            <View
              style={{
                width: 6,
                height: 6,
                flexShrink: 0,
                borderRadius: 3,
                backgroundColor: themeColor(
                  health() === "stale" ? "remote-status-progress" : "remote-status-disconnected",
                  activeTheme().tokens.textTertiary,
                ),
              }}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Hint
                testID="settings-catalog-notice"
                color={paint.label()}
                text={
                  health() === "stale"
                    ? tr("settings.awb.catalog.stale")
                    : `${tr("settings.awb.catalog.loadFailed")}${state().error ? `  ${state().error}` : ""}`
                }
              />
            </View>
            <PillButton
              testID="settings-catalog-refresh"
              size="sm"
              icon="refresh-cw"
              label={tr("settings.remote.detail.button.refresh")}
              disabled={state().loading}
              onPress={() => void loadModelCatalog(engineId())}
            />
          </View>
          <FullDivider />
        </If>
        <If
          when={models().length > 0}
          else={
            <If
              when={health() === "loading"}
              else={
                <View style={{ paddingHorizontal: 18, paddingVertical: SPACE["5"] }}>
                  <Hint size={FONT["13"]} text={tr("settings.awb.catalog.empty")} color={paint.label()} />
                </View>
              }
            >
              <Waiting text={tr("settings.awb.catalog.loading")} />
            </If>
          }
        >
          <View style={{ paddingHorizontal: 18, paddingVertical: SPACE["2.5"] }}>
            <Table
              firstWidth={180}
              lastOpen
              columns={[
                { title: tr("settings.awb.catalog.modelColumn") },
                { title: tr("settings.awb.catalog.contextColumn"), width: 130, align: "left" },
                { title: tr("settings.awb.catalog.effortColumn"), width: 330, align: "left" },
              ]}
              rows={models()}
              rowKey={(model) => model.id}
              cells={(model) => [
                <TableText strong text={model().label} />,
                <>
                  <View style={{ width: 48, height: 4, flexShrink: 0, borderRadius: 2, overflow: "hidden", backgroundColor: paint.chip() }}>
                    <View
                      style={{
                        height: 4,
                        borderRadius: 2,
                        width: model().contextWindow ? Math.max(4, Math.round((model().contextWindow! / widest()) * 48)) : 0,
                        backgroundColor: paint.label(),
                      }}
                    />
                  </View>
                  <Hint text={model().contextWindow ? formatContextWindow(model().contextWindow!) : "—"} color={paint.label()} />
                </>,
                <View style={{ flexShrink: 1, flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"] }}>
                  <Each of={model().effortLevels ?? []} key={(id) => id}>
                    {(id) => <Chip text={effort(id())} color={paint.label()} />}
                  </Each>
                </View>,
              ]}
            />
          </View>
        </If>
      </Card>
    </View>
  );
}
