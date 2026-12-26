/**
 * [INPUT]:  The Team space the settings are open for.
 * [OUTPUT]: What its pages share: the space and the user's rights, rows a search can point at, a place at the right of the
 *           title for the actions of a page, and errors of the server in words.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `SettingsLayout.tsx`, `spaces/spaceForm.ts`.
 */
import { Text, View, cleanup, effect, signal, type JSX, type ViewRef, type ViewStyle } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../../components/Icon";
import { AppMenu, AppMenuItem, beatriceTooltip, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import { activeSpace, connectionMode, credentials, refreshCurrentCredentials, settingsSpaceId, spaces } from "../../../state/appStore";
import { reportSilentError } from "../../../state/diagnosticsStore";
import { settingsAnchor, spaceDetailSnapshot } from "../../../state/teamSpaceSettingsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import type { AwbSessionCredentials, ConnectionMode, TeamSpaceItem } from "../../../transport/types";
import { FieldTitle, Hint, TextField, paint } from "../../settings/SettingsKit";
import { LABEL_COLOR_PALETTE, LOCATE_FLASH_MS, canManageSpace } from "../spaceSettingsModel";
import { resolveActiveSpaceId } from "../../../state/app/coreSignals";

export const spaceId = (): string => settingsSpaceId() || resolveActiveSpaceId();

export function currentSpace(): TeamSpaceItem | null {
  const base = spaces().find((space) => space.id === spaceId()) ?? activeSpace();
  const detail = spaceDetailSnapshot();
  return base && detail?.id === base.id ? { ...base, ...detail } : base;
}

export const canManage = (): boolean => canManageSpace(currentSpace()?.role);
export const isOwner = (): boolean => currentSpace()?.role === "owner";

/** What every action of the stores wants to know. */
export function forSpace(): {
  mode: ConnectionMode;
  creds: AwbSessionCredentials | null;
  spaceId: string;
  refreshToken: typeof refreshCurrentCredentials;
} {
  return { mode: connectionMode(), creds: credentials(), spaceId: spaceId(), refreshToken: refreshCurrentCredentials };
}

/** `keyFor` names the texts of another part of the app; without one, those of the spaces are used. */
export function spaceErrorText(err: unknown, keyFor: (code: string) => string = (code) => `teamSpaces.errors.${code}`): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string") {
    const key = keyFor(code);
    const text = tr(key);
    if (!text.endsWith(key)) return text;
  }
  return err instanceof Error && err.message ? err.message : tr("teamSpaces.errors.generic");
}

/** Shows why something failed; nothing is said about requests given up on. */
export function showSpaceError(scope: string, err: unknown, keyFor?: (code: string) => string): void {
  if ((err as { code?: string } | null)?.code === "request_canceled") return;
  reportSilentError(`spaceSettings.${scope}`, err);
  showToast({ title: spaceErrorText(err, keyFor), tone: "error" });
}

export const said = (key: string): void => {
  showToast({ title: tr(key), tone: "success" });
};

const actions = signal<(() => JSX.Element) | null>(null);

/** Shown at the right of the page's title while the page is open. */
export function setPageActions(render: () => JSX.Element): void {
  actions.set(render);
  cleanup(() => {
    if (actions() === render) actions.set(null);
  });
}

export function PageActions(): JSX.Element {
  return (
    <If when={actions()}>
      {(render) => <View style={{ flexGrow: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["2"] }}>{render()()}</View>}
    </If>
  );
}

/** Comes into view and lights up for a moment when a search found it. */
export function Anchored(props: { id: string; children: JSX.Element }): JSX.Element {
  let node: ViewRef | null = null;
  const lit = () => settingsAnchor() === props.id;
  effect(() => {
    if (!lit()) return;
    const show = setTimeout(() => node?.reveal({ vertical: "center" }), 50);
    const end = setTimeout(() => settingsAnchor() === props.id && settingsAnchor.set(null), LOCATE_FLASH_MS);
    return () => {
      clearTimeout(show);
      clearTimeout(end);
    };
  });
  return (
    <View
      ref={(next) => {
        node = next;
      }}
      testID={`team-settings-anchor-${props.id}`}
      style={{ backgroundColor: lit() ? `${themeColor("warning-accent", activeTheme().tokens.warning).slice(0, 7)}24` : "transparent" }}
    >
      {props.children}
    </View>
  );
}

/** Name at the left, control at the right with the larger share of the width; short controls stand at the end. */
export function WideRow(props: { anchor: string; label: string; hint?: string; end?: boolean; children: JSX.Element }): JSX.Element {
  return (
    <Anchored id={props.anchor}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", columnGap: SPACE["6"], rowGap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
        <View style={{ flexGrow: 2, flexShrink: 1, flexBasis: 180, minWidth: 0, paddingTop: SPACE["2"], gap: SPACE["1"] }}>
          <FieldTitle text={props.label} />
          <If when={props.hint}>{(hint) => <Hint text={hint()} />}</If>
        </View>
        <View style={{ flexGrow: 3, flexShrink: 1, flexBasis: 270, minWidth: 0, ...(props.end ? { flexDirection: "row", justifyContent: "flex-end" } : {}) }}>{props.children}</View>
      </View>
    </Anchored>
  );
}

/** A heading with its icon, for sections that warn. */
export function IconHeading(props: { icon: IconName; title: string }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
      <Icon name={props.icon} size={15} color={paint.secondary()} />
      <Text style={{ fontSize: FONT.base, lineHeight: 20, fontWeight: WEIGHT.medium, color: paint.title() }}>{props.title}</Text>
    </View>
  );
}

/** Nothing to list. */
export function EmptyLine(props: { text: string; testID?: string }): JSX.Element {
  return (
    <View testID={props.testID} style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["6"], alignItems: "center" }}>
      <Hint size={FONT["13"]} text={props.text} color={paint.tertiary()} />
    </View>
  );
}

export interface RowAction {
  testID: string;
  icon: IconName;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
}

/** The "…" at the end of a row. */
export function RowMenu(props: { testID: string; label: string; actions: readonly RowAction[] }): JSX.Element {
  const open = signal(false);
  return (
    <AppMenu
      open={open()}
      onOpenChange={({ open: next }) => open.set(next)}
      placement="bottom"
      align="end"
      popupStyle={{ minWidth: 160 }}
      trigger={
        <Button
          testID={props.testID}
          accessibilityLabel={props.label}
          tooltip={beatriceTooltip(props.label)}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="more-horizontal" size={14} color={paint.tertiary()} />
        </Button>
      }
    >
      <Each of={props.actions} key={(action) => action.testID}>
        {(action) => (
          <AppMenuItem
            testID={action().testID}
            icon={action().icon}
            label={action().label}
            destructive={action().danger}
            disabled={action().disabled}
            onSelect={() => {
              open.set(false);
              action().run();
            }}
          />
        )}
      </Each>
    </AppMenu>
  );
}

/** Nothing in a table yet, or nothing that matches. */
export function EmptyCard(props: { icon: IconName; title: string; desc?: string; children?: JSX.Element }): JSX.Element {
  return (
    <View style={{ alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["10"] }}>
      <Icon name={props.icon} size={20} color={paint.tertiary()} />
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.title}</Text>
      <If when={props.desc}>{(desc) => <Hint size={FONT["13"]} text={desc()} />}</If>
      {props.children}
    </View>
  );
}

export function ColorDot(props: { color?: string; size?: number }): JSX.Element {
  const size = () => props.size ?? 10;
  return <View style={{ width: size(), height: size(), flexShrink: 0, borderRadius: size() / 2, backgroundColor: props.color || paint.tertiary() }} />;
}

/** The palette, and a field for any other colour. */
export function ColorField(props: { value: string; onChange: (color: string) => void }): JSX.Element {
  const typed = signal<string | null>(null);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
      <Each of={LABEL_COLOR_PALETTE} key={(color) => color}>
        {(color) => (
          <Button
            testID={`color-${color()}`}
            accessibilityLabel={color()}
            onPress={() => {
              typed.set(null);
              props.onChange(color());
            }}
            style={{ width: 28, height: 28, borderRadius: RADIUS.full, backgroundColor: color(), alignItems: "center", justifyContent: "center" }}
          >
            <If when={props.value === color()}>
              <Icon name="check" size={14} color="#ffffff" />
            </If>
          </Button>
        )}
      </Each>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, width: 130 }}>
        <ColorDot size={20} color={props.value} />
        <TextField
          testID="color-hex"
          size="sm"
          mono
          label={tr("teamSpaces.labels.colorHex")}
          maxLength={7}
          value={typed() ?? props.value}
          error={typed() !== null && !/^#[0-9a-f]{6}$/i.test(typed()!)}
          onChange={(text) => {
            typed.set(text);
            if (/^#[0-9a-f]{6}$/i.test(text)) props.onChange(text.toLowerCase());
          }}
          onBlur={() => typed.set(null)}
        />
      </View>
    </View>
  );
}

/** Two or three tabs over a line. */
export function LineTabs<T extends string>(props: {
  label: string;
  tabs: ReadonlyArray<{ id: T; label: string; testID: string; disabled?: boolean }>;
  active: T;
  onChange: (id: T) => void;
}): JSX.Element {
  return (
    <View role="tablist" accessibilityLabel={props.label} style={{ flexDirection: "row", gap: SPACE["1"], borderBottomWidth: 1, borderColor: paint.border() }}>
      <Each of={props.tabs} key={(tab) => tab.id}>
        {(tab) => {
          const on = () => props.active === tab().id;
          return (
            <Button
              testID={tab().testID}
              role="tab"
              accessibilityState={{ selected: on() }}
              disabled={tab().disabled}
              onPress={() => !on() && props.onChange(tab().id)}
              style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["2"], borderBottomWidth: 2, borderColor: on() ? paint.primary() : "transparent", opacity: tab().disabled ? 0.4 : 1 }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: on() ? WEIGHT.medium : WEIGHT.normal, color: on() ? paint.primary() : paint.secondary() }}>{tab().label}</Text>
            </Button>
          );
        }}
      </Each>
    </View>
  );
}

/**
 * A row that is moved by its handle; a line shows where it will land. `list` keeps rows of other lists out.
 * Whoever cannot drag uses the menu of the row.
 */
export function SortableRow(props: {
  list: string;
  index: number;
  sortable: boolean;
  testID?: string;
  onMove: (from: number, to: number) => void;
  style?: ViewStyle;
  children: (handle: JSX.Element) => JSX.Element;
}): JSX.Element {
  const line = signal<"before" | "after" | null>(null);
  const fromOf = (value: unknown): number | null => {
    const drag = value as { list?: string; index?: number } | null;
    return drag?.list === props.list && typeof drag.index === "number" ? drag.index : null;
  };
  const side = (e: { y: number; height: number }) => (e.y < e.height / 2 ? "before" : "after");
  const mark = (place: "before" | "after") => (
    <If when={line() === place}>
      <View style={{ position: "absolute", left: 0, right: 0, height: 2, backgroundColor: paint.focus(), pointerEvents: "none", ...(place === "before" ? { top: 0 } : { bottom: 0 }) }} />
    </If>
  );
  return (
    <View
      testID={props.testID}
      // Every value is taken and looked at here: a `canDrop` is only asked once the drag began, and a quick one is over by then.
      onDragOver={(e) => {
        const from = props.sortable ? fromOf(e.value) : null;
        line.set(from === null || from === props.index ? null : side(e));
      }}
      onDragLeave={() => line.set(null)}
      onDrop={(e) => {
        line.set(null);
        const from = fromOf(e.value);
        if (from === null || !props.sortable) return;
        const gap = props.index + (side(e) === "after" ? 1 : 0);
        const to = gap > from ? gap - 1 : gap;
        if (to !== from) props.onMove(from, to);
      }}
      style={props.style}
    >
      {props.children(
        <View dragValue={props.sortable ? { list: props.list, index: props.index } : null} style={{ width: 24, height: 28, flexShrink: 0, alignItems: "center", justifyContent: "center", cursor: props.sortable ? "grab" : undefined }}>
          <If when={props.sortable}>
            <Icon name="grip-vertical" size={14} color={paint.tertiary()} />
          </If>
        </View>,
      )}
      {mark("before")}
      {mark("after")}
    </View>
  );
}
