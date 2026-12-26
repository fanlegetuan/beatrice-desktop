/**
 * [INPUT]:  The files a reply changed, and what can be done about it.
 * [OUTPUT]: A card below the reply: how many files and lines; the first files, each of which shows its changes when pressed;
 *           taking all of it back, and doing it again.
 * [POS]:    `src/components/chat/`, for Solo and the team chats. Upstream: `TurnChangesCard.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trCount } from "../../i18n";
import { openToolPayloadLightbox } from "../../state/lightboxStore";
import type { TurnChangesRecord } from "../../state/soloInteractionStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { Spinner } from "../Spinner";
import { beatriceTooltip, showToast } from "../ui";
import { classifyFileTypeIcon } from "./chatCardsModel";

const SHOWN = 3;

export interface TurnChangesActions {
  /** Takes the changes back (`true`) or does them again. Missing where that is not possible. */
  apply?: (reverse: boolean) => Promise<{ ok: boolean; message: string }>;
  /** A reply is under way. */
  busy?: () => boolean;
}

export function TurnChangesCard(props: { testID: string; undoTestID: string; changes: TurnChangesRecord; actions?: TurnChangesActions }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const primary = () => themeColor("text-primary", tokens().textPrimary);
  const secondary = () => themeColor("text-secondary", tokens().textSecondary);
  const border = () => themeColor("border-default", tokens().borderDefault);
  const hover = () => ({ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) });
  const expanded = signal(false);
  const applying = signal(false);

  const files = () => props.changes.files;
  const shown = () => (expanded() ? files() : files().slice(0, SHOWN));
  const sum = (key: "insertions" | "deletions") => files().reduce((total, file) => total + file[key], 0);
  const undone = () => props.changes.undone;
  const partial = () => Boolean(props.changes.partial);

  /** All of them, the pressed one first. */
  function review(path?: string): void {
    const ordered = path ? [...files()].sort((a, b) => Number(b.path === path) - Number(a.path === path)) : files();
    openToolPayloadLightbox({ payload: { kind: "diff", files: ordered.map((file) => ({ key: file.path, filePath: file.path, diffs: [{ key: file.path, rawDiff: file.patch ?? "" }] })) } });
  }

  async function apply(): Promise<void> {
    if (applying() || !props.actions?.apply || props.actions.busy?.()) return;
    applying.set(true);
    try {
      const { ok, message } = await props.actions.apply(!undone());
      showToast({ title: message, tone: ok ? "success" : "error" });
    } finally {
      applying.set(false);
    }
  }

  const counts = (added: () => number, removed: () => number): JSX.Element => (
    <View style={{ flexShrink: 0, flexDirection: "row", gap: SPACE["1.5"] }}>
      <If when={added() > 0}>
        <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, color: themeColor("diff-add-fg", tokens().success) }}>{`+${added()}`}</Text>
      </If>
      <If when={removed() > 0}>
        <Text style={{ fontFamily: FONT_CODE, fontSize: FONT.xs, color: themeColor("diff-del-fg", tokens().destructive) }}>{`-${removed()}`}</Text>
      </If>
    </View>
  );
  const more = (testID: string, label: () => string, icon: "chevron-down" | "chevron-up", onPress: () => void): JSX.Element => (
    <Button testID={testID} onPress={onPress} hoverStyle={hover()} style={{ height: 32, alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.lg }}>
      <Text style={{ fontSize: FONT["13"], color: secondary() }}>{label()}</Text>
      <Icon name={icon} size={14} color={secondary()} />
    </Button>
  );

  return (
    <View testID={props.testID} style={{ marginVertical: 4, overflow: "hidden", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: border(), backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated) }}>
      <View style={{ minHeight: 64, flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"] }}>
        <View style={{ width: 36, height: 36, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.lg, backgroundColor: themeColor("surface-chip", tokens().surfaceChip) }}>
          <Icon name="file-diff" size={18} color={secondary()} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>
            {files().length > 0 ? trCount("chat.turnChanges.title", files().length) : tr("chat.turnChanges.partialTitle")}
          </Text>
          <If when={files().length > 0}>{counts(() => sum("insertions"), () => sum("deletions"))}</If>
          <If when={partial()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Icon name="triangle-alert" size={12} color={themeColor("warning-fg", tokens().warning)} />
              <Text style={{ flexShrink: 1, fontSize: FONT["11"], color: themeColor("warning-fg", tokens().warning) }}>
                {tr(files().length === 0 ? "chat.turnChanges.partialNone" : props.actions?.apply ? "chat.turnChanges.partialReversible" : "chat.turnChanges.partial")}
              </Text>
            </View>
          </If>
        </View>
        <If when={props.actions?.apply && files().length > 0}>
          <Button
            testID={props.undoTestID}
            disabled={applying() || Boolean(props.actions?.busy?.())}
            tooltip={props.actions?.busy?.() ? beatriceTooltip(tr("chat.turnChanges.actionRunning")) : partial() ? beatriceTooltip(tr("chat.turnChanges.partialActionHint")) : undefined}
            accessibilityLabel={tr(undone() ? "chat.turnChanges.reapplyAria" : "chat.turnChanges.undoAria")}
            onPress={() => void apply()}
            hoverStyle={hover()}
            style={{ height: 32, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.lg, opacity: applying() || props.actions?.busy?.() ? 0.5 : 1 }}
          >
            <If when={applying()} else={<Icon name={undone() ? "redo-2" : "undo-2"} size={15} color={primary()} />}>
              <Spinner size={15} color={primary()} />
            </If>
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: primary() }}>{tr(undone() ? "chat.turnChanges.reapply" : "chat.turnChanges.undo")}</Text>
          </Button>
        </If>
        <If when={files().length > 0}>
          <Button testID={`${props.testID}-review`} onPress={() => review()} hoverStyle={hover()} style={{ height: 32, flexShrink: 0, justifyContent: "center", paddingHorizontal: SPACE["3"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: border() }}>
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: primary() }}>{tr("chat.turnChanges.review")}</Text>
          </Button>
        </If>
      </View>
      <If when={files().length > 0}>
        <View style={{ borderTopWidth: 1, borderColor: border(), paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}>
          <Each of={shown()} key={(file) => file.path}>
            {(file) => (
              <Button testID={`${props.testID}-file-${file().path}`} tooltip={beatriceTooltip(file().path)} onPress={() => review(file().path)} hoverStyle={hover()} style={{ height: 36, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], borderRadius: RADIUS.lg }}>
                <Icon name={classifyFileTypeIcon(file().path)} size={15} color={secondary()} />
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{file().path}</Text>
                {counts(() => file().insertions, () => file().deletions)}
              </Button>
            )}
          </Each>
          <If when={files().length > SHOWN}>
            <If when={expanded()} else={more(`${props.testID}-more`, () => trCount("chat.turnChanges.showMore", files().length - SHOWN), "chevron-down", () => expanded.set(true))}>
              {more(`${props.testID}-less`, () => tr("chat.turnChanges.showLess"), "chevron-up", () => expanded.set(false))}
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}
