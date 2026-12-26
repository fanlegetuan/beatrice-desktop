/**
 * [INPUT]:  What is typed, and rows in groups with what each does.
 * [OUTPUT]: The search dialog over the window: field, rows, a line that tells the keys. Up and Down move the mark, Enter
 *           takes a row, Ctrl/⌘+Enter or a click with the key held opens it apart where that is possible.
 * [POS]:    `src/components/palette/`, for the Solo palette and the team search. Upstream: `features/team/search/TeamSearch.tsx`.
 */
import { Scroll, Text, View, effect, linkedSignal, platform, signal, untracked, type InputRef, type JSX, type ViewRef } from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import { tr } from "../../i18n";
import { modalOverlayColor, themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon, type IconName } from "../Icon";
import { bindListKeys, stepIn } from "../ui/listKeys";

export interface PaletteRow {
  key: string;
  /** Rows of a group follow each other. */
  group: string;
  groupLabel: string;
  groupIcon?: IconName;
  icon: () => JSX.Element;
  /** Before the name, as the number of an issue. */
  hint?: string;
  label: string;
  /** Where else it was found. */
  snippets?: ReadonlyArray<{ icon: IconName; text: string }>;
  trailing?: () => JSX.Element;
  keys?: readonly string[];
  disabled?: boolean;
  run: () => void;
  runApart?: () => void;
}

const tokens = () => activeTheme().tokens;
const primary = () => themeColor("text-primary", tokens().textPrimary);
const quiet = () => themeColor("text-tertiary", tokens().textTertiary);
const border = () => themeColor("border-default", tokens().borderDefault);

export function PaletteNote(props: { text: string }): JSX.Element {
  return <Text style={{ flexShrink: 0, maxWidth: 220, fontSize: FONT.xs, color: quiet(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.text}</Text>;
}

export function PaletteIcon(props: { name: IconName }): JSX.Element {
  return <Icon name={props.name} size={16} color={quiet()} />;
}

function Keycaps(props: { keys: readonly string[] }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 }}>
      <Each of={props.keys} key="index">
        {(key) => (
          <View
            style={{ height: 20, minWidth: 20, paddingHorizontal: 5, borderRadius: RADIUS.DEFAULT, borderWidth: 1, borderColor: border(), backgroundColor: themeColor("surface-chip", tokens().surfaceChip), alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ fontSize: FONT["11"], color: quiet() }}>{key()}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

function Marked(props: { text: string; parts?: ReadonlyArray<{ text: string; hit: boolean }>; size: number; color: string }): JSX.Element {
  return (
    <Text style={{ flex: 1, minWidth: 0, fontSize: props.size, color: props.color, numberOfLines: 1, textOverflow: "ellipsis" }}>
      <If when={props.parts} else={props.text}>
        <Each of={props.parts ?? []} key="index">
          {(part) => (
            <Text
              style={
                part().hit
                  ? { backgroundColor: themeColor("search-match-bg", "#fde68a"), color: themeColor("search-match-fg", tokens().textPrimary) }
                  : { color: props.color }
              }
            >
              {part().text}
            </Text>
          )}
        </Each>
      </If>
    </Text>
  );
}

export function PaletteDialog(props: {
  open: boolean;
  query: string;
  placeholder: string;
  rows: readonly PaletteRow[];
  /** Cuts a text where it was found. */
  mark?: (text: string) => ReadonlyArray<{ text: string; hit: boolean }>;
  /** Instead of rows, or below them. */
  message?: string;
  busy?: boolean;
  /** What the first characters `>`, `#` and `@` ask for. */
  prefixes: ReadonlyArray<{ key: string; label: string }>;
  onQuery: (query: string) => void;
  onClose: () => void;
}): JSX.Element {
  const at = linkedSignal(() => {
    void props.open;
    void props.query;
    return 0;
  });
  const composing = signal(false);
  const nodes = new Map<string, ViewRef>();
  let field: InputRef | null = null;
  // The rows change as the server answers; the mark stays inside them.
  const marked = () => Math.min(at(), props.rows.length - 1);
  const take = (row: PaletteRow | undefined, apart = false): void => {
    if (!row || row.disabled) return;
    const act = apart && row.runApart ? row.runApart : row.run;
    props.onClose();
    act();
  };
  bindListKeys(() => props.open, {
    composing,
    step: (by) => {
      const next = stepIn(marked(), by, props.rows.length);
      if (next < 0) return;
      at.set(next);
      // Only the keyboard scrolls: a list that moved under the pointer would mark another row.
      nodes.get(props.rows[next]!.key)?.reveal({ vertical: "nearest" });
    },
    onModEnter: () => take(props.rows[marked()], true),
  });

  const hint = (keys: readonly string[], label: string): JSX.Element => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
      <Keycaps keys={keys} />
      <Text style={{ fontSize: FONT.xs, color: quiet() }}>{label}</Text>
    </View>
  );

  return (
    <Dialog
      testID="command-palette"
      open={props.open}
      role="dialog"
      animation="fade"
      accessibilityLabel={tr("cmdPalette.quickJump")}
      onOpenChange={({ open }) => {
        if (!open) props.onClose();
      }}
      backdropStyle={{ backgroundColor: modalOverlayColor() }}
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "flex-start", paddingTop: 135, paddingHorizontal: SPACE["4"], pointerEvents: "box-none" }}
    >
      <View
        style={{
          width: 640,
          maxWidth: "100%",
          maxHeight: 520,
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: themeColor("confirm-bg", tokens().surfaceElevated),
          overflow: "hidden",
          pointerEvents: "auto",
          boxShadow: themeShadow("menu"),
        }}
      >
        <View style={{ height: 44, flexShrink: 0, paddingHorizontal: SPACE["3"], borderBottomWidth: 1, borderColor: border(), flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          <Icon name="search" size={16} color={quiet()} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Input
              autoCorrect={false}
              testID="command-palette-input"
              ref={(node) => {
                field = node;
              }}
              autoFocus
              accessibilityLabel={props.placeholder}
              value={props.query}
              placeholder={props.placeholder}
              onChange={({ value }) => props.onQuery(value)}
              onCompositionChange={({ composing: now }) => composing.set(now)}
              onSubmit={() => {
                if (!composing()) take(props.rows[marked()]);
              }}
              style={{
                backgroundColor: "transparent",
                borderWidth: 0,
                paddingVertical: 4,
                fontSize: FONT.sm,
                color: primary(),
                placeholderColor: quiet(),
                caretColor: themeColor("caret-accent", tokens().accentBg),
              }}
            />
          </View>
          <If when={props.busy}>
            <Icon name="loader" size={14} color={quiet()} />
          </If>
          <Button testID="command-palette-close" accessibilityLabel={tr("cmdPalette.hint.close")} onPress={props.onClose} hoverStyle={{ opacity: 0.7 }}>
            <Keycaps keys={["Esc"]} />
          </Button>
        </View>

        <Scroll style={{ flexShrink: 1, minHeight: 0, maxHeight: 420 }} contentStyle={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1.5"] }}>
          <Each of={props.rows} key={(row) => row.key}>
            {(row, index) => (
              <View
                ref={(node) => {
                  const { key } = untracked(row);
                  if (node) nodes.set(key, node);
                  else nodes.delete(key);
                }}
              >
                <If when={row().group !== props.rows[index() - 1]?.group}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["2"], paddingTop: SPACE["2"], paddingBottom: SPACE["1"] }}>
                    <If when={row().groupIcon}>{(name) => <Icon name={name()} size={12} color={quiet()} />}</If>
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: quiet() }}>{row().groupLabel}</Text>
                  </View>
                </If>
                <View
                  testID={`command-palette-item-${row().key}`}
                  role="option"
                  accessibilityState={{ selected: index() === marked(), disabled: row().disabled }}
                  onMouseMove={() => {
                    if (at() !== index()) at.set(index());
                  }}
                  onPress={(event) => take(row(), event.modifiers.control || event.modifiers.platform)}
                  style={{
                    minHeight: 36,
                    justifyContent: "center",
                    alignItems: "stretch",
                    gap: 2,
                    paddingHorizontal: SPACE["2"],
                    paddingVertical: SPACE["1.5"],
                    borderRadius: RADIUS.md,
                    opacity: row().disabled ? 0.5 : 1,
                    cursor: "pointer",
                    backgroundColor: index() === marked() ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], minWidth: 0 }}>
                    <View style={{ width: 16, height: 16, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>{row().icon()}</View>
                    <If when={row().hint}>
                      <Text style={{ flexShrink: 0, fontSize: FONT.xs, color: quiet() }}>{row().hint}</Text>
                    </If>
                    <Marked text={row().label} parts={props.mark?.(row().label)} size={FONT.sm} color={primary()} />
                    <If when={row().trailing}>{(trailing) => trailing()()}</If>
                    <If when={row().keys}>{(keys) => <Keycaps keys={keys()} />}</If>
                  </View>
                  <Each of={row().snippets ?? []} key="index">
                    {(snippet) => (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingLeft: 26 }}>
                        <Icon name={snippet().icon} size={12} color={quiet()} />
                        <Marked text={snippet().text} parts={props.mark?.(snippet().text)} size={FONT.xs} color={quiet()} />
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            )}
          </Each>
          <If when={props.message}>
            <Text testID="command-palette-message" style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["6"], textAlign: "center", fontSize: FONT.sm, color: quiet() }}>{props.message}</Text>
          </If>
        </Scroll>

        <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"], paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderTopWidth: 1, borderColor: border() }}>
          <View style={{ flexShrink: 1, minWidth: 0, overflow: "hidden", flexDirection: "row", alignItems: "center", gap: SPACE["4"] }}>
            {hint(["↑", "↓"], tr("team.search.footer.navigate"))}
            {hint(["↵"], tr("team.search.footer.select"))}
            {hint([platform.os === "macos" ? "⌘" : "Ctrl", "↵"], tr("team.search.footer.openInWindow"))}
          </View>
          <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["4"] }}>
            <Each of={props.prefixes} key={(prefix) => prefix.key}>
              {(prefix) => (
                <Button
                  testID={`command-palette-prefix-${prefix().label}`}
                  accessibilityLabel={prefix().label}
                  onPress={() => {
                    props.onQuery(prefix().key);
                    field?.focus();
                  }}
                  hoverStyle={{ opacity: 0.7 }}
                >
                  {hint([prefix().key], prefix().label)}
                </Button>
              )}
            </Each>
          </View>
        </View>
      </View>
    </Dialog>
  );
}
