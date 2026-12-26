/**
 * [INPUT]:  One allowance: one's own, Claude's or Codex's.
 * [OUTPUT]: What is left of it as a ring, its other windows, when it starts anew and how fast it is used.
 * [POS]:    `src/components/layout/`. Upstream: `components/tray-panel/TrayQuotaDetail.tsx`.
 */
import { Image, Scroll, Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { quotaStatus } from "../../state/appStore";
import { trayAccount, type TraySource } from "../../state/trayPanelStore";
import { WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { formatCompactTokens } from "../chat/messageActionBarModel";
import { TrayPageHeader, TrayPill, TraySourceIcon, TrayText, trayColor, traySourceLabel } from "./TrayPanelKit";

const RING = 176;

function ringImage(remaining: number, color: string, track: string): string {
  const circle = `cx="90" cy="90" r="84" fill="none" stroke-width="7"`;
  const length = 2 * Math.PI * 84;
  const filled = (remaining / 100) * length;
  const arc =
    filled > 0
      ? `<circle ${circle} stroke="${color}" stroke-linecap="round" stroke-dasharray="${filled.toFixed(1)} ${length.toFixed(1)}" transform="rotate(-90 90 90)"/>`
      : "";
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 180 180"><circle ${circle} stroke="${track}"/>${arc}</svg>`,
  )}`;
}

export function TrayQuotaDetail(props: { source: TraySource; onBack: () => void; onUsage: () => void }): JSX.Element {
  const picked = signal<string | null>(null);
  const account = () => trayAccount(props.source);
  const windows = () => account()?.windows ?? [];
  // The week says more than the hours, which the overview already shows.
  const window = () =>
    windows().find((entry) => entry.key === picked()) ??
    windows().find((entry) => entry.key === "cc-7d" || entry.key === "cx-7d") ??
    windows()[0] ??
    null;
  const mine = () => props.source === "mine";
  const own = () => {
    const quota = mine() ? quotaStatus() : null;
    return quota && quota.limit !== null ? { used: quota.used, limit: quota.limit } : null;
  };
  const left = () => (own() ? formatCompactTokens(Math.max(0, own()!.limit - own()!.used)) : null);

  const status = (): string => {
    const shown = window();
    if (!shown) return "";
    if (shown.remainingPct === 0) return tr(mine() ? "quotaCard.myQuotaRejected" : "quotaCard.limitRejected");
    if (shown.severity !== "normal") return tr(mine() ? "quotaCard.myQuotaWarning" : "quotaCard.limitWarning");
    return shown.paceLabel ?? trVars("trayPanel.detailRemaining", { window: mine() ? traySourceLabel("mine") : shown.title });
  };
  const facts = (): Array<{ title: string; value: string }> => {
    const missing = tr("trayPanel.detailUnavailable");
    const tokens = (value: number | undefined) => (value === undefined ? missing : formatCompactTokens(value));
    const reset = { title: tr("trayPanel.detailReset"), value: window()?.resetLabel ?? missing };
    if (mine()) {
      return [
        { title: tr("trayPanel.remainingTokens"), value: left() ?? missing },
        { title: tr("trayPanel.tokenLimit"), value: tokens(own()?.limit) },
        { title: tr("trayPanel.tokensUsed"), value: tokens(own()?.used) },
        reset,
      ];
    }
    const expected = window()?.expectedPct ?? null;
    return [
      reset,
      { title: tr("trayPanel.detailPace"), value: expected === null ? missing : trVars("trayPanel.expectedUsage", { percent: expected }) },
      { title: tr("trayPanel.detailPlan"), value: account()?.planLabel ?? missing },
      { title: tr("trayPanel.detailAccount"), value: tr("trayPanel.sharedSource") },
    ];
  };

  return (
    <>
      <TrayPageHeader title={traySourceLabel(props.source)} onBack={props.onBack} />
      <Scroll testID={`tray-detail-${props.source}`} style={{ flex: 1, minHeight: 0 }}>
        <View style={{ alignItems: "center", gap: 3, paddingTop: 3, paddingBottom: 11 }}>
          <TraySourceIcon source={props.source} size={26} />
          <TrayText text={traySourceLabel(props.source)} size={17} weight={WEIGHT.semibold} />
          <If when={account()?.planLabel}>{(plan) => <TrayText text={plan()} size={11} color={trayColor.muted()} />}</If>
        </View>
        <If when={window()} else={<Text style={{ textAlign: "center", fontSize: 13, color: trayColor.muted() }}>{tr("trayPanel.noQuota")}</Text>}>
          {(shown) => (
            <View>
              <View style={{ width: RING, height: RING, alignSelf: "center", alignItems: "center", justifyContent: "center" }}>
                <Image
                  src={ringImage(
                    shown().remainingPct,
                    trayColor.quota(shown().severity),
                    themeColor("quota-bar-track", activeTheme().tokens.surfaceHover),
                  )}
                  style={{ position: "absolute", left: 0, top: 0, width: RING, height: RING }}
                />
                <View style={{ maxWidth: "78%", alignItems: "center" }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline" }}>
                    <TrayText text={left() ?? String(shown().remainingPct)} size={31} weight={WEIGHT.semibold} />
                    <TrayText text={mine() ? " Token" : "%"} size={13} weight={WEIGHT.medium} color={trayColor.muted()} />
                  </View>
                  <Text style={{ marginTop: 5, fontSize: 11, textAlign: "center", color: trayColor.muted() }}>
                    {mine() ? tr("trayPanel.remainingTokens") : trVars("trayPanel.detailRemaining", { window: shown().title })}
                  </Text>
                </View>
              </View>
              <If when={windows().length > 1}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 5, marginTop: 9 }}>
                  <Each of={windows()} key={(entry) => entry.key}>
                    {(entry) => (
                      <Button
                        testID={`tray-detail-window-${entry().key}`}
                        accessibilityState={{ selected: entry().key === shown().key }}
                        onPress={() => picked.set(entry().key)}
                        style={{
                          paddingVertical: 3,
                          paddingHorizontal: 7,
                          borderRadius: 6,
                          backgroundColor: entry().key === shown().key ? trayColor.fill() : "transparent",
                        }}
                      >
                        <TrayText text={entry().title} color={entry().key === shown().key ? trayColor.text() : trayColor.muted()} />
                      </Button>
                    )}
                  </Each>
                </View>
              </If>
              <View style={{ alignItems: "center", gap: 4, marginVertical: 13 }}>
                <Text style={{ fontSize: 13, fontWeight: WEIGHT.semibold, textAlign: "center", color: trayColor.text() }}>{status()}</Text>
                <If when={shown().resetLabel}>{(label) => <TrayText text={label()} size={11} color={trayColor.muted()} />}</If>
              </View>
            </View>
          )}
        </If>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 7 }}>
          <Each of={facts()} key={(fact) => fact.title}>
            {(fact) => (
              <View
                style={{
                  width: "48.5%",
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                  borderWidth: 1,
                  borderColor: trayColor.line(),
                  borderRadius: 11,
                  backgroundColor: trayColor.fill(),
                }}
              >
                <Text style={{ fontSize: 11, color: trayColor.muted() }}>{fact().title}</Text>
                <Text style={{ marginTop: 2, fontSize: 13, fontWeight: WEIGHT.semibold, color: trayColor.text() }}>{fact().value}</Text>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
      <View style={{ flexShrink: 0, alignItems: "center" }}>
        <TrayPill testID="tray-detail-usage" label={tr("trayPanel.expand")} icon="arrow-up-right" onPress={props.onUsage} />
      </View>
    </>
  );
}
