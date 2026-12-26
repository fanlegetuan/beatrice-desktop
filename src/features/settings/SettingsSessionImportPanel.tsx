/**
 * [INPUT]:  The sessions Claude Code and Codex keep on this computer.
 * [OUTPUT]: The page that reads them, lets the user choose and brings the chosen ones in. Nothing is changed by reading.
 * [POS]:    `src/features/settings/`. Upstream: `SessionImportSection.tsx` (importing shared files is not offered here).
 */
import { Scroll, Text, View, computed, effect, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, showToast } from "../../components/ui";
import { currentLocale, tr, trVars } from "../../i18n";
import {
  buildImportListItems,
  importSelectedSessionsAction,
  pathBasename,
  scanLocalAgentSessionsAction,
  sessionImportImporting,
  sessionImportProgress,
  sessionImportScan,
  sessionImportScanning,
  type ImportCandidate,
  type PlacementFilter,
  type SourceFilter,
} from "../../state/sessionImportStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { formatSidebarRelativeTime } from "../solo/chatLayoutModel";
import { FullDivider, Hint, PageTitle, PillButton, paint } from "./SettingsKit";
import { SettingsSegmentedControl } from "./settingsRowStyles";

const key = (name: string): string => `settings.sessionImport.${name}`;
const hover = () => ({ backgroundColor: themeColor("settings-menu-bg-hover", activeTheme().tokens.surfaceHover) });

function CheckMark(props: { checked: boolean; mixed?: boolean }): JSX.Element {
  const on = () => props.checked || Boolean(props.mixed);
  return (
    <View
      style={{
        width: 16,
        height: 16,
        flexShrink: 0,
        borderRadius: 4,
        borderWidth: on() ? 0 : 1,
        borderColor: paint.tertiary(),
        backgroundColor: on() ? themeColor("accent-cta-bg-pure", activeTheme().tokens.accentBg) : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If when={on()}>
        <Icon name={props.checked ? "check" : "minus"} size={12} color={themeColor("accent-pure-cta-fg", activeTheme().tokens.accentFg)} />
      </If>
    </View>
  );
}

function Time(props: { iso: string | undefined }): JSX.Element {
  const full = () => (props.iso ? new Date(props.iso).toLocaleString(currentLocale()) : "");
  return (
    <View tooltip={full() ? beatriceTooltip(full()) : undefined} style={{ width: 56, flexShrink: 0, alignItems: "flex-end" }}>
      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.desc(), numberOfLines: 1 }}>{formatSidebarRelativeTime(props.iso, Date.now(), currentLocale() === "en-US" ? "en" : "zh-CN")}</Text>
    </View>
  );
}

const line = (text: string) => <Text style={{ fontSize: FONT["11"], color: paint.desc(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text}</Text>;

function SessionRow(props: { item: ImportCandidate; inProject?: boolean; checked: boolean; onToggle: () => void }): JSX.Element {
  const { item } = props;
  const badge = (text: string) => (
    <View style={{ flexShrink: 0, paddingHorizontal: 6, paddingVertical: 2, borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.inputBorder() }}>
      <Text style={{ fontSize: 10, color: paint.desc() }}>{text}</Text>
    </View>
  );
  return (
    <Button
      testID={`import-row-${item.source}-${item.id}`}
      role="checkbox"
      accessibilityState={{ checked: props.checked }}
      onPress={props.onToggle}
      hoverStyle={hover()}
      style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"], paddingVertical: SPACE["3"], paddingLeft: props.inProject ? 40 : SPACE["4"], paddingRight: SPACE["4"] }}
    >
      <View style={{ marginTop: SPACE["1"] }}>
        <CheckMark checked={props.checked} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          {badge(item.source === "codex" ? "CODEX" : "CLAUDE")}
          <If when={item.archived}>{badge(tr(key("archived")))}</If>
          <If when={item.sidebarBucket === "dialogue"}>{badge(tr(key("filters.dialogue")))}</If>
          <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.label(), numberOfLines: 1, textOverflow: "ellipsis" }}>{item.title || tr(key("untitled"))}</Text>
        </View>
        {line(item.cwd)}
      </View>
      <Time iso={item.updatedAt} />
    </Button>
  );
}

export function SettingsSessionImportPanel(): JSX.Element {
  const source = signal<SourceFilter>("all");
  const placement = signal<PlacementFilter>("all");
  const chosen = signal<ReadonlySet<string>>(new Set());
  const open = signal<ReadonlySet<string>>(new Set());

  async function scan(): Promise<void> {
    if (sessionImportScanning()) return;
    try {
      await scanLocalAgentSessionsAction();
      chosen.set(new Set());
      open.set(new Set());
    } catch (err) {
      showToast({ title: err instanceof Error && err.message ? err.message : tr(key("toast.scanFailed")), tone: "error" });
    }
  }
  effect(() =>
    untracked(() => {
      if (!sessionImportScan()) void scan();
    }),
  );

  const all = () => sessionImportScan()?.candidates ?? [];
  const visible = computed(() => all().filter((item) => (source() === "all" || item.source === source()) && (placement() === "all" || item.sidebarBucket === placement())));
  const list = computed(() => buildImportListItems(visible()));
  const picked = () => all().filter((item) => chosen().has(item.key));
  const countIn = (items: readonly ImportCandidate[]) => items.filter((item) => chosen().has(item.key)).length;
  const hidden = () => picked().length - countIn(visible());
  /** Takes all of them, or gives all back when none is missing. */
  function toggle(items: readonly ImportCandidate[]): void {
    const next = new Set(chosen());
    const whole = countIn(items) === items.length;
    for (const item of items) {
      if (whole) next.delete(item.key);
      else next.add(item.key);
    }
    chosen.set(next);
  }

  async function bringIn(): Promise<void> {
    if (picked().length === 0 || sessionImportImporting()) return;
    try {
      const { failures, inserted, updated } = await importSelectedSessionsAction(picked());
      for (const failure of failures) {
        showToast({ title: trVars(key("toast.uploadFailed"), { name: pathBasename(failure.dir) || failure.dir, count: failure.count, reason: failure.message }), tone: "error" });
      }
      if (inserted + updated > 0 || failures.length === 0) showToast({ title: trVars(key("toast.imported"), { inserted, updated }), tone: "success" });
      await scan();
    } catch (err) {
      showToast({ title: err instanceof Error && err.message ? err.message : tr(key("toast.importFailed")), tone: "error" });
    }
  }

  const summary = () => {
    const projects = all().filter((item) => item.sidebarBucket === "project").length;
    const skipped = sessionImportScan()?.rejected;
    return [
      { id: "total", value: all().length },
      { id: "projects", value: projects },
      { id: "dialogue", value: all().length - projects },
      { id: "filtered", value: skipped ? skipped.codex + skipped.claude + skipped.existing : 0 },
    ];
  };
  const filter = <T extends string>(id: "source" | "placement", value: () => T, options: readonly T[], set: (next: T) => void) => (
    <View style={{ flexGrow: 1, flexBasis: 280, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
      <Text style={{ width: 56, fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: paint.desc() }}>{tr(key(`filters.${id}`))}</Text>
      <SettingsSegmentedControl
        ariaLabel={tr(key(`filters.${id}`))}
        value={value()}
        options={options.map((option) => ({ value: option, label: tr(key(`filters.${option}`)), testID: `import-filter-${id}-${option}` }))}
        onValueChange={set}
      />
    </View>
  );

  function ProjectGroup(props: { id: string; items: readonly ImportCandidate[] }): JSX.Element {
    const items = () => props.items;
    // All sessions of a group share the folder.
    const first = props.items[0];
    const path = first?.projectDir || first?.cwd || tr(key("noWorkingDir"));
    const name = first?.projectDir ? pathBasename(first.projectDir) || first.projectDir : path;
    const shown = () => open().has(props.id);
    const flip = () => {
      const next = new Set(open());
      if (!next.delete(props.id)) next.add(props.id);
      open.set(next);
    };
    return (
      <View>
        <View style={{ minHeight: 56, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2"] }}>
          <Button
            testID={`import-group-check-${name}`}
            role="checkbox"
            accessibilityLabel={tr(key("selectGroup"))}
            accessibilityState={{ checked: countIn(items()) === items().length ? true : countIn(items()) > 0 ? "mixed" : false }}
            onPress={() => toggle(items())}
          >
            <CheckMark checked={countIn(items()) === items().length} mixed={countIn(items()) > 0} />
          </Button>
          <Button
            testID={`import-group-toggle-${name}`}
            accessibilityLabel={tr(key(shown() ? "collapse" : "expand"))}
            accessibilityState={{ expanded: shown() }}
            onPress={flip}
            hoverStyle={hover()}
            style={{ width: 20, height: 24, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.full }}
          >
            <Icon name={shown() ? "chevron-down" : "chevron-right"} size={16} color={paint.label()} />
          </Button>
          <View tooltip={beatriceTooltip(path)} style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.label(), numberOfLines: 1, textOverflow: "ellipsis" }}>{name}</Text>
            {line(`${items().length} ${tr(key("sessions"))} · ${path}`)}
          </View>
          <If when={countIn(items()) > 0}>
            <Text style={{ fontSize: FONT["11"], color: paint.desc() }}>{`${countIn(items())}/${items().length}`}</Text>
          </If>
          <Time iso={items()[0]?.updatedAt} />
        </View>
        <If when={shown()}>
          <FullDivider />
          <Each of={items()} key={(item) => item.key}>
            {(item) => <SessionRow inProject item={item()} checked={chosen().has(item().key)} onToggle={() => toggle([item()])} />}
          </Each>
        </If>
      </View>
    );
  }

  return (
    <View testID="settings-import-panel" style={{ flex: 1, minHeight: 0, gap: SPACE["4"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: SPACE["3"] }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 320, maxWidth: 620, gap: SPACE["1"] }}>
          <PageTitle title={tr(key("title"))} />
          <Hint size={FONT["13"]} color={paint.desc()} text={tr(key("description"))} />
        </View>
        <PillButton testID="settings-import-scan-btn" size="lg" tone="cta" icon="refresh-cw" label={tr(key("scan"))} loading={sessionImportScanning()} onPress={() => void scan()} />
      </View>

      <View style={{ flex: 1, minHeight: 0, overflow: "hidden", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.card() }}>
        <If
          when={sessionImportScan()}
          else={
            <View testID="settings-import-empty" style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE["3"], padding: SPACE["6"] }}>
              <Icon name="download" size={24} color={paint.secondary()} />
              <View style={{ maxWidth: 420, alignItems: "center", gap: SPACE["1"] }}>
                <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.label() }}>{tr(key("emptyTitle"))}</Text>
                <Hint text={tr(key("emptyDescription"))} color={paint.desc()} />
              </View>
            </View>
          }
        >
          <View style={{ gap: SPACE["3"], padding: SPACE["4"] }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
              <Each of={summary()} key={(cell) => cell.id}>
                {(cell) => (
                  <View testID={`import-summary-${cell().id}`} style={{ flexGrow: 1, flexBasis: 160, minWidth: 0, gap: SPACE["1"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.inputBorder() }}>
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"] }}>
                      <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, color: paint.title() }}>{String(cell().value)}</Text>
                      {line(tr(key(`summary.${cell().id}`)))}
                    </View>
                    <Text style={{ fontSize: FONT["11"], lineHeight: 15, color: paint.desc() }}>{tr(key(`summary.${cell().id}Hint`))}</Text>
                  </View>
                )}
              </Each>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
              {filter("source", source, ["all", "codex", "claude"], (next) => source.set(next))}
              {filter("placement", placement, ["all", "project", "dialogue"], (next) => placement.set(next))}
            </View>
          </View>
          <FullDivider />
          <If
            when={list().length > 0}
            else={
              <View testID="settings-import-no-candidates" style={{ flex: 1, minHeight: 160, alignItems: "center", justifyContent: "center", paddingHorizontal: SPACE["4"], paddingVertical: SPACE["10"] }}>
                <Hint text={tr(key("noCandidates"))} color={paint.desc()} />
              </View>
            }
          >
            <Button
              testID="import-select-all-btn"
              role="checkbox"
              accessibilityState={{ checked: countIn(visible()) === visible().length }}
              onPress={() => toggle(visible())}
              hoverStyle={hover()}
              style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2.5"] }}
            >
              <CheckMark checked={countIn(visible()) === visible().length} mixed={countIn(visible()) > 0} />
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.label() }}>{trVars(key("selectAll"), { count: visible().length })}</Text>
            </Button>
            <FullDivider />
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <Each of={list()} key={(entry) => entry.key}>
                {(entry, index) => {
                  const group = () => {
                    const row = entry();
                    return row.type === "project" ? row : null;
                  };
                  const single = () => {
                    const row = entry();
                    return row.type === "dialogue" ? row.item : null;
                  };
                  return (
                    <>
                      <If when={index() > 0}>
                        <FullDivider />
                      </If>
                      <If when={group()}>{(row) => <ProjectGroup id={row().key} items={row().items} />}</If>
                      <If when={single()}>{(item) => <SessionRow item={item()} checked={chosen().has(item().key)} onToggle={() => toggle([item()])} />}</If>
                    </>
                  );
                }}
              </Each>
            </Scroll>
          </If>
          <FullDivider />
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Hint color={paint.desc()} text={`${trVars(key("selected"), { count: picked().length })}${hidden() > 0 ? ` ${trVars(key("selectedOutsideFilter"), { count: hidden() })}` : ""}`} />
              <If when={sessionImportProgress()}>
                {(progress) => <Hint testID="import-progress" color={paint.title()} text={trVars(key("uploading"), { name: progress().name, index: progress().index, total: progress().total })} />}
              </If>
            </View>
            <PillButton testID="settings-import-submit-btn" size="lg" tone="cta" icon="check" label={tr(key("importSelected"))} loading={sessionImportImporting()} disabled={picked().length === 0} onPress={() => void bringIn()} />
          </View>
        </If>
      </View>
    </View>
  );
}
