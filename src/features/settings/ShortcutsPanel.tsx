/**
 * [INPUT]:  The shortcuts of the app and what the user changed about them.
 * [OUTPUT]: The "keyboard shortcuts" page of the settings: press the new keys, remove or restore a shortcut.
 * [POS]:    `src/features/settings/`. Upstream: `KeyboardShortcutsSection.tsx`.
 */
import { Text, View, cleanup, platform, signal, type JSX, type KeyEvent, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import type { IconName } from "../../components/Icon";
import { formatShortcutCombo } from "../../components/ui/AppTooltip";
import { tr, trVars } from "../../i18n";
import {
  REGISTERED_APP_SHORTCUTS,
  effectiveShortcutCombo,
  resetAllShortcutOverrides,
  resetSingleShortcutOverride,
  resolvePlatformShortcutCombo,
  setShortcutOverrideAction,
  shortcutFromKey,
  shortcutOverrides,
  shortcutRecording,
  type AppShortcutDef,
  type ShortcutChange,
} from "../../state/settingsP1Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { Card, Hint, PageTitle, PillButton, RoundIconButton, paint } from "./SettingsKit";

const isApple = platform.os === "macos";

/** The palette of a Team space goes by another name there. */
const textKey = (id: string): string => `settings.shortcuts.items.${id === "command-palette" ? "team-search" : id}`;
const nameOf = (id: string): string => tr(`${textKey(id)}.label`);

const KEY_SIGNS: Record<string, string> = { Up: "↑", Down: "↓", Left: "←", Right: "→", Plus: "+", PageUp: "PgUp", PageDown: "PgDn" };

function pretty(combo: string): string {
  return formatShortcutCombo(combo).replace(/(Up|Down|Left|Right|Plus|PageUp|PageDown)$/, (key) => KEY_SIGNS[key] ?? key);
}

function problemText(change: ShortcutChange): string | null {
  if (change.ok) return null;
  return change.error.reason === "conflict"
    ? trVars("settings.shortcuts.errors.conflict", { name: nameOf(change.error.with) })
    : tr(`settings.shortcuts.errors.${change.error.reason}`);
}

function Recorder(props: { onKeys: (event: KeyEvent) => void; onLeave: () => void }): JSX.Element {
  let node: ViewRef | null = null;
  const timer = setTimeout(() => node?.focus(), 0);
  cleanup(() => clearTimeout(timer));
  return (
    <View
      ref={(next) => {
        node = next;
      }}
      testID="settings-shortcut-recorder"
      focusable
      onPress={() => node?.focus()}
      captureKeys="all"
      onKeyDown={props.onKeys}
      onBlur={props.onLeave}
      style={{
        minWidth: 72,
        paddingHorizontal: SPACE["2"],
        paddingVertical: SPACE["1"],
        borderRadius: 4,
        borderWidth: 1,
        borderColor: paint.focus(),
        backgroundColor: paint.chip(),
        alignItems: "center",
      }}
    >
      <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("settings.shortcuts.recording")}</Text>
    </View>
  );
}

export function ShortcutsPanel(): JSX.Element {
  const recording = signal<string | null>(null);
  const problem = signal<{ id: string; text: string } | null>(null);
  const record = (id: string | null) => {
    recording.set(id);
    shortcutRecording.set(id !== null);
  };
  cleanup(() => shortcutRecording.set(false));
  const apply = (id: string, change: () => ShortcutChange) => {
    const text = problemText(change());
    problem.set(text ? { id, text } : null);
  };

  function onKeys(id: string, event: KeyEvent): void {
    if (event.key === "Escape") return record(null);
    const combo = shortcutFromKey(event.key, event.modifiers);
    if (!combo) return;
    const now = effectiveShortcutCombo(id);
    record(null);
    if (now && resolvePlatformShortcutCombo(now) === resolvePlatformShortcutCombo(combo)) return;
    apply(id, () => setShortcutOverrideAction(id, combo));
  }

  const small = (testID: string, icon: IconName, label: string, onPress: () => void, disabled = false): JSX.Element => (
    <RoundIconButton testID={testID} icon={icon} size={26} iconSize={13} label={label} disabled={disabled} onPress={onPress} />
  );

  function row(def: AppShortcutDef): JSX.Element {
    const combo = () => effectiveShortcutCombo(def.id);
    const changed = () => def.id in shortcutOverrides();
    const shown = () => {
      const keys = combo();
      if (!keys) return tr("settings.shortcuts.none");
      return !changed() && def.secondaryCombo ? `${pretty(keys)} / ${pretty(def.secondaryCombo)}` : pretty(keys);
    };
    const name = () => nameOf(def.id);
    return (
      <View testID={`settings-shortcut-row-${def.id}`} style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingVertical: SPACE["2"] }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{name()}</Text>
          <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
            {tr(`${textKey(def.id)}.description`)}
          </Text>
        </View>
        <If when={problem()?.id === def.id && recording() !== def.id}>
          <Hint testID="settings-shortcut-error" text={problem()?.text ?? ""} color={paint.error()} />
        </If>
        <If
          when={recording() === def.id}
          else={
            <>
              <View
                style={{
                  minWidth: 72,
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: SPACE["1"],
                  borderRadius: 4,
                  borderWidth: 1,
                  borderColor: paint.cardBorder(),
                  backgroundColor: paint.chip(),
                  alignItems: "center",
                }}
              >
                <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: combo() ? paint.secondary() : paint.tertiary() }}>{shown()}</Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                {small(
                  `settings-shortcut-record-${def.id}`,
                  "pencil",
                  trVars("settings.shortcuts.editAria", { name: name() }),
                  () => {
                    problem.set(null);
                    record(def.id);
                  },
                  !def.rebindable,
                )}
                <If when={combo()}>
                  {small(
                    `settings-shortcut-unbind-${def.id}`,
                    "trash-2",
                    trVars("settings.shortcuts.deleteAria", { name: name() }),
                    () => apply(def.id, () => setShortcutOverrideAction(def.id, null)),
                    !def.rebindable,
                  )}
                </If>
                <If when={changed()}>
                  {small(`settings-shortcut-reset-${def.id}`, "rotate-ccw", tr("settings.shortcuts.reset"), () =>
                    apply(def.id, () => resetSingleShortcutOverride(def.id)),
                  )}
                </If>
              </View>
            </>
          }
        >
          <Recorder onKeys={(event) => onKeys(def.id, event)} onLeave={() => recording() === def.id && record(null)} />
          <PillButton size="sm" tone="quiet" label={tr("settings.shortcuts.cancel")} onPress={() => record(null)} />
        </If>
      </View>
    );
  }

  return (
    <View testID="settings-shortcuts-panel" style={{ gap: SPACE["3.5"] }}>
      <View testID="settings-keybinding-recorder" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
        <PageTitle title={tr("settings.shortcuts.title")} />
        <If when={Object.keys(shortcutOverrides()).length > 0}>
          <Button
            testID="settings-shortcuts-reset-all"
            onPress={() => {
              record(null);
              problem.set(null);
              resetAllShortcutOverrides();
            }}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.md }}
          >
            <Hint text={tr("settings.shortcuts.resetAll")} />
          </Button>
        </If>
      </View>
      <Each of={["general", "team"] as const} key={(group) => group}>
        {(group) => (
          <View style={{ gap: SPACE["2"] }}>
            <If when={group() === "team"}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.title() }}>{tr("settings.shortcuts.groups.team")}</Text>
            </If>
            <Card padding={SPACE["5"]} gap={SPACE["1"]}>
              <Each of={REGISTERED_APP_SHORTCUTS.filter((def) => def.group === group() && !def.hidden && !(isApple && def.notOnApple))} key={(def) => def.id}>
                {(def) => row(def())}
              </Each>
            </Card>
          </View>
        )}
      </Each>
    </View>
  );
}
