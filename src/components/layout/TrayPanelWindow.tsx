/**
 * [INPUT]:  `trayPanel` (`app/trayPanelController.ts`) and `state/trayPanelStore.ts`.
 * [OUTPUT]: The panel beside the tray icon: allowances, tasks and today's usage, the usage of the last days, and its
 *           own settings.
 * [POS]:    `src/components/layout/`, mounted beside the main window in `App.tsx`.
 *           Upstream: `components/tray-panel/{WindowsTrayPanelHost,TrayPanel}.tsx`, `trayPanel.css`.
 */
import { Image, Scroll, Text, View, effect, signal, untracked, type JSX, type TextStyle, type ViewStyle } from "nsh";
import { Button } from "nsh/base";
import { Window, isAvailable as isDesktopWindowAvailable } from "nsh/desktop";
import { inMain } from "../../state/windowState";
import { restoreMainWindowFromTray } from "../../state/trayBridge";
import { closeTrayPanel, trayPanel } from "../../state/trayPanelController";
import { buildPreviewFontFamily, uiFontFamily } from "../../theme/fontPreferences";
import { findLocalSessionForUsageTask } from "../../state/models/usageHistoryModel";
import { tr, trVars } from "../../i18n";
import { credentials, openSettingsAt, sessions } from "../../state/appStore";
import {
  TRAY_SOURCES,
  changeTrayOptions,
  loadTrayRanking,
  moveTraySource,
  openTraySession,
  refreshTrayPanel,
  trayActivity,
  trayAllowances,
  trayHistory,
  trayOptions,
  trayRanking,
  type TrayAllowance,
  type TraySource,
} from "../../state/trayPanelStore";
import { FONT_UI, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { BRAND_ASSETS } from "../BrandLockup";
import { Icon } from "../Icon";
import { formatCompactTokens } from "../chat/messageActionBarModel";
import { quotaSeverity } from "../sidebar/quotaCardModel";
import { AppSelect, AppSwitch } from "../ui";
import {
  TrayIconButton,
  TrayPageHeader,
  TrayPill,
  TraySourceIcon,
  TrayText,
  trayColor,
  traySourceLabel,
} from "./TrayPanelKit";
import { TrayQuotaDetail } from "./TrayQuotaDetail";

/** Leaves the panel for the app. */
function leaveTrayPanel(then?: () => void): void {
  closeTrayPanel();
  restoreMainWindowFromTray();
  if (then) inMain(then);
}

const openUsage = (): void => leaveTrayPanel(() => openSettingsAt("usage"));

type Page = "overview" | "settings" | TraySource;

export function TrayPanelWindowHost(): JSX.Element {
  return (
    <If when={isDesktopWindowAvailable ? trayPanel() : null}>
      {(panel) => {
        const { bounds, interactive } = untracked(panel);
        return (
          <Window
            id="tray-panel-window"
            kind="popup"
            title={tr("app.title")}
            transparent
            backdrop="none"
            shadow={false}
            resizable={false}
            movable={false}
            activate={interactive}
            closeOnEscape
            closeOnBlur
            taskbar={false}
            defaultSize={{ width: bounds.width, height: bounds.height }}
            defaultPosition={{ x: bounds.x, y: bounds.y }}
            onOpenChange={({ open }) => {
              if (!open) closeTrayPanel();
            }}
          >
            <TrayPanelView />
          </Window>
        );
      }}
    </If>
  );
}

export function TrayPanelView(): JSX.Element {
  const page = signal<Page>("overview");
  effect(() => untracked(() => void refreshTrayPanel()));
  const back = (): void => page.set("overview");
  const source = (): TraySource | null => TRAY_SOURCES.find((s) => s === page()) ?? null;
  return (
    <View
      testID="tray-panel"
      style={
        {
        width: "100%",
        height: "100%",
        gap: 10,
        paddingTop: 13,
        paddingHorizontal: 14,
        paddingBottom: 11,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: trayColor.line(),
        backgroundColor: trayColor.panel(),
        fontFamily: buildPreviewFontFamily(uiFontFamily(), FONT_UI),
        overflow: "hidden",
        } as ViewStyle & Pick<TextStyle, "fontFamily">
      }
    >
      <If when={Boolean(credentials())} else={<Footer />}>
        <If when={page() === "overview"}>
          <Overview onDetails={(next) => page.set(next)} onSettings={() => page.set("settings")} />
        </If>
        <If when={page() === "settings"}>
          <TraySettings onBack={back} />
        </If>
        <If when={source()}>{(shown) => <TrayQuotaDetail source={shown()} onBack={back} onUsage={openUsage} />}</If>
      </If>
    </View>
  );
}

function Footer(props: { onSettings?: () => void }): JSX.Element {
  return (
    <View style={{ flexShrink: 0, minHeight: 28, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <TrayPill testID="tray-open-app" label={tr("trayPanel.open")} icon="arrow-up-right" onPress={() => leaveTrayPanel()} />
      <If when={props.onSettings}>
        <TrayIconButton testID="tray-settings-btn" icon="settings" size={17} label={tr("trayPanel.settings")} onPress={() => props.onSettings?.()} />
      </If>
    </View>
  );
}

type Tab = "unread" | "running" | "today";

function Overview(props: { onDetails: (source: TraySource) => void; onSettings: () => void }): JSX.Element {
  const tab = signal<Tab>("unread");
  const allowances = () => trayAllowances();
  const low = () =>
    trayOptions().lowWarning &&
    allowances().some(({ account }) => account.windows.some((window) => quotaSeverity(window.utilization) === "crit"));
  const updated = () => {
    const at = trayHistory().value?.at;
    if (trayHistory().loading) return tr("trayPanel.loading");
    if (!at) return "";
    const time = new Date(at);
    return trVars("trayPanel.updated", {
      time: `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`,
    });
  };
  const show = (next: Tab): void => {
    tab.set(next);
    if (next === "today") void loadTrayRanking();
  };

  return (
    <>
      <View style={{ flexShrink: 0, minHeight: 28, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Image
          src={activeTheme().type === "dark" ? BRAND_ASSETS.logoDark : BRAND_ASSETS.logoLight}
          style={{ width: 72, height: 18, objectFit: "contain" }}
        />
        <TrayText grow text={updated()} size={11} color={trayColor.muted()} />
        <TrayIconButton
          testID="tray-refresh-btn"
          icon="refresh-cw"
          label={tr("trayPanel.refresh")}
          onPress={() => {
            void refreshTrayPanel();
            if (tab() === "today") void loadTrayRanking();
          }}
        />
      </View>

      <View style={{ flexShrink: 0 }}>
        <Text
          style={{ marginTop: 3, marginBottom: 11, marginHorizontal: 1, fontSize: 20, fontWeight: WEIGHT.semibold, color: trayColor.text() }}
        >
          {tr("trayPanel.quota")}
        </Text>
        <View style={{ minHeight: 174, flexDirection: "row", justifyContent: "space-around", gap: 5 }}>
          <Each of={allowances()} key={(entry) => entry.source}>
            {(entry) => <AllowanceColumn entry={entry()} onPress={() => props.onDetails(entry().source)} />}
          </Each>
          <If when={allowances().length === 0}>
            <Hint text={tr(trayOptions().hidden.length === TRAY_SOURCES.length ? "trayPanel.sourcesHidden" : "trayPanel.noQuota")} />
          </If>
        </View>
        <If when={allowances().some(({ source }) => source !== "mine")}>
          <Text style={{ marginTop: 2, fontSize: 11, textAlign: "center", color: trayColor.muted() }}>{tr("trayPanel.shared")}</Text>
        </If>
        <If when={low()}>
          <Text testID="tray-low-warning" style={{ marginTop: 4, fontSize: 11, color: trayColor.quota("crit") }}>
            {tr("trayPanel.lowWarningMessage")}
          </Text>
        </If>
      </View>

      <View style={{ flexShrink: 0, flexDirection: "row", gap: 13, borderBottomWidth: 1, borderColor: trayColor.line() }}>
        <Each of={["unread", "running", "today"] as Tab[]} key={(key) => key}>
          {(key) => (
            <Button
              testID={`tray-tab-${key()}`}
              accessibilityState={{ selected: tab() === key() }}
              onPress={() => show(key())}
              style={{
                paddingTop: 6,
                paddingBottom: 5,
                paddingHorizontal: 2,
                borderBottomWidth: 2,
                borderColor: tab() === key() ? trayColor.text() : "transparent",
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: tab() === key() ? WEIGHT.semibold : WEIGHT.normal,
                  color: tab() === key() ? trayColor.text() : trayColor.muted(),
                }}
              >
                {tr(`trayPanel.${key()}`)}
              </Text>
            </Button>
          )}
        </Each>
      </View>

      <Scroll testID="tray-list" style={{ flex: 1, minHeight: 60 }}>
        <If when={tab() === "today"} else={<ActivityRows tab={tab() === "running" ? "running" : "unread"} />}>
          <TodayRows />
        </If>
      </Scroll>

      <UsageButton />
      <Footer onSettings={props.onSettings} />
    </>
  );
}

function Hint(props: { text: string }): JSX.Element {
  return (
    <Text style={{ alignSelf: "center", marginVertical: 11, marginHorizontal: 2, fontSize: 13, color: trayColor.muted() }}>{props.text}</Text>
  );
}

function AllowanceColumn(props: { entry: TrayAllowance; onPress: () => void }): JSX.Element {
  const window = () => props.entry.window;
  return (
    <Button
      testID={`tray-quota-${props.entry.source}`}
      accessibilityLabel={trVars("trayPanel.openDetails", { source: traySourceLabel(props.entry.source) })}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: trayColor.fill() }}
      style={{ flex: 1, minWidth: 0, alignItems: "center", gap: 3, padding: 3, borderRadius: 10 }}
    >
      <View style={{ flexDirection: "row", alignItems: "baseline" }}>
        <Text style={{ fontSize: 21, fontWeight: WEIGHT.semibold, fontVariant: ["tabular-nums"], color: trayColor.text() }}>
          {String(window().remainingPct)}
        </Text>
        <Text style={{ marginLeft: 1, fontSize: 11, fontWeight: WEIGHT.medium, color: trayColor.muted() }}>%</Text>
      </View>
      <View
        style={{
          width: 36,
          height: 92,
          marginTop: 1,
          marginBottom: 5,
          padding: 3,
          justifyContent: "flex-end",
          borderWidth: 1,
          borderColor: trayColor.line(),
          borderRadius: 11,
          overflow: "hidden",
          backgroundColor: themeColor("quota-bar-track", activeTheme().tokens.surfaceHover),
        }}
      >
        <View
          style={{
            width: "100%",
            height: `${window().remainingPct}%`,
            borderRadius: 7,
            backgroundColor: trayColor.quota(quotaSeverity(window().utilization)),
          }}
        />
      </View>
      <TraySourceIcon source={props.entry.source} size={14} />
      <TrayText text={traySourceLabel(props.entry.source)} size={12} weight={WEIGHT.semibold} />
      <TrayText text={window().title} size={10} color={trayColor.muted()} />
      <If when={window().resetLabel}>{(label) => <TrayText text={label()} size={10} color={trayColor.muted()} />}</If>
    </Button>
  );
}

function Row(props: { testID: string; title: string; trailing?: string; onPress: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: trayColor.fill() }}
      style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: 7, paddingVertical: 6, paddingHorizontal: 4, borderRadius: 6 }}
    >
      <TrayText grow text={trayOptions().privateTitles ? tr("trayPanel.hiddenTitle") : props.title} />
      <If when={props.trailing}>{(text) => <TrayText text={text()} size={11} weight={WEIGHT.medium} color={trayColor.muted()} />}</If>
      <Icon name="chevron-right" size={14} color={trayColor.muted()} />
    </Button>
  );
}

function ActivityRows(props: { tab: "unread" | "running" }): JSX.Element {
  const rows = () => trayActivity()[props.tab];
  return (
    <If when={rows().length > 0} else={<Hint text={tr(props.tab === "unread" ? "trayPanel.noUnread" : "trayPanel.noRunning")} />}>
      <Each of={rows()} key={(row) => row.id}>
        {(row) => <Row testID={`tray-row-${row().id}`} title={row().title} onPress={() => leaveTrayPanel(row().open)} />}
      </Each>
    </If>
  );
}

const SERVER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function TodayRows(): JSX.Element {
  const rows = () =>
    (trayRanking().value ?? []).map((task) => {
      const session = findLocalSessionForUsageTask(task, sessions());
      const serverTitle = (task.title ?? "").trim();
      return {
        id: task.session_id,
        session,
        title: session?.title.trim() || (SERVER_ID.test(serverTitle) ? "" : serverTitle) || tr("trayPanel.untitled"),
        tokens: formatCompactTokens(task.total_tokens ?? 0),
      };
    });
  const empty = () =>
    tr(trayRanking().failed ? "trayPanel.unavailable" : trayRanking().loading ? "trayPanel.loading" : "trayPanel.noToday");
  return (
    <>
      <If when={trayHistory().value}>
        {(usage) => (
          <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "baseline", gap: 3, paddingVertical: 2, paddingHorizontal: 4 }}>
            <TrayText text={formatCompactTokens(usage().today)} weight={WEIGHT.semibold} />
            <TrayText text="Token" size={11} weight={WEIGHT.medium} color={trayColor.muted()} />
          </View>
        )}
      </If>
      <If when={rows().length > 0} else={<Hint text={empty()} />}>
        <Each of={rows()} key={(row) => row.id}>
          {(row) => (
            <Row
              testID={`tray-row-${row().id}`}
              title={row().title}
              trailing={row().tokens}
              onPress={() => {
                const { session } = row();
                if (session) leaveTrayPanel(() => openTraySession(session.id));
                else openUsage();
              }}
            />
          )}
        </Each>
      </If>
      <If when={trayRanking().partial}>
        <TrayText text={tr("trayPanel.partial")} size={11} color={trayColor.muted()} />
      </If>
    </>
  );
}

const TREND = { width: 112, height: 26 };

function trendImage(values: readonly number[], color: string): string {
  const max = Math.max(1, ...values);
  const points = values
    .map((value, index) => `${((index * TREND.width) / (values.length - 1)).toFixed(1)},${(25 - (23 * value) / max).toFixed(1)}`)
    .join(" ");
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TREND.width}" height="${TREND.height}" viewBox="0 0 ${TREND.width} ${TREND.height}"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="1.4"/></svg>`,
  )}`;
}

function UsageButton(): JSX.Element {
  const usage = () => trayHistory().value;
  return (
    <Button
      testID="tray-usage-btn"
      onPress={openUsage}
      hoverStyle={{ opacity: 0.9 }}
      style={{
        flexShrink: 0,
        gap: 2,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderWidth: 1,
        borderColor: trayColor.line(),
        borderRadius: 11,
        backgroundColor: trayColor.fill(),
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TrayText grow text={tr(trayOptions().days === 7 ? "trayPanel.last7" : "trayPanel.last30")} size={11} color={trayColor.muted()} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <TrayText text={tr("trayPanel.expand")} size={11} color={trayColor.muted()} />
          <Icon name="arrow-up-right" size={13} color={trayColor.muted()} />
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: 4 }}>
          <TrayText testID="tray-usage-total" text={usage() ? formatCompactTokens(usage()!.total) : "—"} size={21} weight={WEIGHT.semibold} />
          <TrayText text="Token" size={11} weight={WEIGHT.medium} color={trayColor.muted()} />
        </View>
        <If when={usage()}>{(shown) => <Image src={trendImage(shown().trend, trayColor.muted())} style={TREND} />}</If>
      </View>
      <If when={trayHistory().partial}>
        <TrayText text={tr(usage() ? "trayPanel.partial" : "trayPanel.unavailable")} size={11} color={trayColor.muted()} />
      </If>
    </Button>
  );
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function SettingsGroup(props: { title: string; note?: string; children: JSX.Element }): JSX.Element {
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 7, marginTop: 5, marginBottom: 7 }}>
        <TrayText text={props.title} weight={WEIGHT.semibold} />
        <If when={props.note}>{(note) => <TrayText text={note()} size={11} color={trayColor.muted()} />}</If>
      </View>
      <View style={{ paddingHorizontal: 10, borderWidth: 1, borderColor: trayColor.line(), borderRadius: 11, backgroundColor: trayColor.fill() }}>
        {props.children}
      </View>
    </View>
  );
}

function SettingsRow(props: { first?: boolean; children: JSX.Element }): JSX.Element {
  return (
    <View
      style={{
        minHeight: 43,
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        borderTopWidth: props.first ? 0 : 1,
        borderColor: trayColor.line(),
      }}
    >
      {props.children}
    </View>
  );
}

function TraySettings(props: { onBack: () => void }): JSX.Element {
  const options = () => trayOptions();
  return (
    <>
      <TrayPageHeader title={tr("trayPanel.traySettings")} onBack={props.onBack}>
        <TrayPill testID="tray-settings-done" label={tr("trayPanel.done")} onPress={props.onBack} />
      </TrayPageHeader>
      <Scroll testID="tray-settings" style={{ flex: 1, minHeight: 0 }}>
        <SettingsGroup
          title={tr("trayPanel.sources")}
          note={trVars("trayPanel.sourceCount", { count: TRAY_SOURCES.length - options().hidden.length, total: TRAY_SOURCES.length })}
        >
          <Each of={options().order} key={(source) => source}>
            {(source, index) => (
              <SettingsRow first={index() === 0}>
                <TraySourceIcon source={source()} size={15} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <TrayText text={traySourceLabel(source())} weight={WEIGHT.semibold} />
                  <TrayText
                    text={tr(source() === "mine" ? "trayPanel.personalSource" : "trayPanel.sharedSource")}
                    size={11}
                    color={trayColor.muted()}
                  />
                </View>
                <AppSwitch
                  testID={`tray-source-${source()}`}
                  accessibilityLabel={traySourceLabel(source())}
                  checked={!options().hidden.includes(source())}
                  onChange={(shown) =>
                    changeTrayOptions({
                      hidden: shown ? options().hidden.filter((item) => item !== source()) : [...options().hidden, source()],
                    })
                  }
                />
                <TrayIconButton
                  testID={`tray-source-up-${source()}`}
                  icon="arrow-up"
                  size={14}
                  label={trVars("trayPanel.moveUp", { source: traySourceLabel(source()) })}
                  disabled={index() === 0}
                  onPress={() => moveTraySource(source(), -1)}
                />
                <TrayIconButton
                  testID={`tray-source-down-${source()}`}
                  icon="arrow-down"
                  size={14}
                  label={trVars("trayPanel.moveDown", { source: traySourceLabel(source()) })}
                  disabled={index() === options().order.length - 1}
                  onPress={() => moveTraySource(source(), 1)}
                />
              </SettingsRow>
            )}
          </Each>
        </SettingsGroup>
        <SettingsGroup title={tr("trayPanel.other")}>
          <SettingsRow first>
            <TrayText grow text={tr("trayPanel.lowWarning")} />
            <AppSwitch
              testID="tray-low-warning-switch"
              accessibilityLabel={tr("trayPanel.lowWarning")}
              checked={options().lowWarning}
              onChange={(lowWarning) => changeTrayOptions({ lowWarning })}
            />
          </SettingsRow>
          <SettingsRow>
            <TrayText grow text={tr("trayPanel.privateTitles")} />
            <AppSwitch
              testID="tray-private-switch"
              accessibilityLabel={tr("trayPanel.privateTitles")}
              checked={options().privateTitles}
              onChange={(privateTitles) => changeTrayOptions({ privateTitles })}
            />
          </SettingsRow>
          <SettingsRow>
            <TrayText grow text={tr("trayPanel.period")} />
            <AppSelect
              testID="tray-period"
              accessibilityLabel={tr("trayPanel.period")}
              value={options().days === 7 ? "7" : "30"}
              options={[
                { value: "7", label: tr("trayPanel.last7") },
                { value: "30", label: tr("trayPanel.last30") },
              ]}
              onChange={(value) => changeTrayOptions({ days: value === "7" ? 7 : 30 })}
            />
          </SettingsRow>
        </SettingsGroup>
      </Scroll>
    </>
  );
}
