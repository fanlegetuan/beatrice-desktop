/**
 * [INPUT]:  The messages of a task that wait for the running turn, in the order they are sent.
 * [OUTPUT]: `PendingQueuePanel`: below the conversation (`inConversation`) each as a bubble with its pictures, files and whole text;
 *           above the input, while the end of the conversation is not shown, as lines of a small list. More than four show the
 *           first three. A row is moved by its handle or the arrow keys on it, put into the running turn, edited in the input, removed.
 *           Once the task was stopped a line says that they wait, with "Continue sending".
 * [POS]:    `src/components/new-chat/`, filled by `features/solo/PendingQueueBar.tsx`. Upstream: `PendingQueuePanel.tsx`.
 */
import { Scroll, Text, View, linkedSignal, platform, signal, type JSX, type KeyEvent } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { isSentPicture } from "../../state/app/attachedPictures";
import { attachmentPicture } from "../../state/attachmentPreviews";
import type { QueuedFollowUpItem } from "../../state/soloInteractionStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { ComposerAttachment } from "../../transport/types";
import { Icon, type IconName } from "../Icon";
import { Spinner } from "../Spinner";
import { ChatImageView } from "../chat/ChatMediaViews";
import { SentPicture } from "../chat/SentPicture";
import { SentText } from "../chat/SentText";
import { hasExplicitQuoteMarkers } from "../chat/chatQuotesModel";
import { beatriceTooltip } from "../ui";
import { resolvePendingQueueRowMeta, resolvePendingQueueSlice, resolveSteerRowTipKey } from "./worktreeQueueModel";

export interface PendingQueuePanelProps {
  sessionId: () => string;
  items: () => readonly QueuedFollowUpItem[];
  paused: () => boolean;
  turnRunning: () => boolean;
  /** The row that is in the input now. */
  editingId: () => string | null;
  steeringIds: () => readonly string[];
  expanded: () => boolean;
  onToggleExpanded: () => void;
  onEdit: (itemId: string) => void;
  onSteer: (itemId: string) => void;
  onRemove: (itemId: string) => void;
  /** `before`: the place in the whole queue that it goes in front of. */
  onMove: (itemId: string, before: number) => void;
  onResume: () => void;
  inConversation?: boolean;
  /** Beside the conversation, where everything is a little smaller. */
  railCompact?: boolean;
  maxWidth?: () => number;
}

const t = () => activeTheme().tokens;
const paint = {
  text: () => themeColor("msg-assistant-text", t().textPrimary),
  dim: () => themeColor("settings-section-desc", t().textSecondary),
  meta: () => themeColor("cmd-palette-item-meta", t().textTertiary),
  line: () => themeColor("chat-input-border", t().borderDefault),
  input: () => themeColor("chat-input-bg", t().chatInputBg),
  chip: () => themeColor("chat-input-chip-bg", t().surfaceHover),
};

/** What a drag carries: moving is only possible within the queue. */
const draggedRow = (value: unknown, sessionId: string): string | null => {
  const drag = value as { queueOf?: string; row?: string } | null;
  return drag?.queueOf === sessionId && typeof drag.row === "string" ? drag.row : null;
};

function RowButton(props: { testID: string; label: string; tip: string; icon: IconName; size: number; busy?: boolean; onPress: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      disabled={props.busy}
      accessibilityLabel={props.label}
      tooltip={beatriceTooltip(props.tip, undefined, "top")}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: paint.chip() }}
      style={{
        width: 20,
        height: 20,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: paint.line(),
        backgroundColor: paint.input(),
        opacity: props.busy ? 0.7 : 1,
      }}
    >
      <If when={props.busy} else={<Icon name={props.icon} size={props.size} strokeWidth={2.25} color={paint.dim()} />}>
        <Spinner size={12} color={paint.dim()} />
      </If>
    </Button>
  );
}

function QueuedFile(props: { testID: string; sessionId: string; file: ComposerAttachment }): JSX.Element {
  const name = (): JSX.Element => (
    <View
      testID={`${props.testID}-name`}
      style={{ maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: SPACE["1"], paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: themeColor("border-default", t().borderDefault) }}
    >
      <Icon name="paperclip" size={12} color={themeColor("msg-user-text", t().textPrimary)} />
      <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.xs, lineHeight: 18, color: themeColor("msg-user-text", t().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.file.name}</Text>
    </View>
  );
  return (
    <If
      when={attachmentPicture(props.file.id)}
      else={
        <If when={isSentPicture(props.file)} else={name()}>
          <SentPicture testID={props.testID} sessionId={props.sessionId} file={props.file} name={props.file.name} instead={name()} />
        </If>
      }
    >
      {(src) => <ChatImageView testID={props.testID} src={src()} filename={props.file.name} variant="user-attached" />}
    </If>
  );
}

function QueuedRow(props: { panel: PendingQueuePanelProps; item: () => QueuedFollowUpItem; index: () => number }): JSX.Element {
  const { panel, item, index } = props;
  const meta = () => resolvePendingQueueRowMeta(item());
  const place = () => panel.items().findIndex((other) => other.id === item().id);
  const isEditing = () => panel.editingId() === item().id;
  const isSteering = () => panel.steeringIds().includes(item().id);
  const canEdit = () => meta().canEdit && panel.editingId() === null;
  const isFixed = () => isEditing() || isSteering() || panel.items().length < 2;
  const hovered = signal(false);
  const focused = signal(false);
  const isActive = () => hovered() || focused() || isEditing() || isSteering();
  const line = signal<"before" | "after" | null>(null);
  const label = (key: string) => trVars(key, { index: index() + 1 });
  const smaller = () => (panel.railCompact ? 1 : 0);

  // A bubble is as wide as its text, until that takes more lines than were written.
  const wrapped = linkedSignal(() => {
    void item().text;
    return false;
  });

  const text = () => {
    const { isSyntheticTrigger, syntheticKind, displayText } = meta();
    if (isSyntheticTrigger) return tr(syntheticKind === "continue" ? "newChat.pendingQueue.syntheticContinueLabel" : "newChat.pendingQueue.syntheticTriggerLabel");
    return displayText || tr("newChat.pendingQueue.noTextContent");
  };
  const steerTip = () => {
    const tip = tr(`newChat.pendingQueue.${resolveSteerRowTipKey({ isSteering: isSteering(), turnRunning: panel.turnRunning() })}`);
    return isSteering() ? tip : `${tip} · ${platform.os === "macos" ? "⌘↵" : "Ctrl+Enter"}`;
  };

  function onHandleKey({ key }: KeyEvent): void {
    if (isFixed()) return;
    const at = place();
    const last = panel.items().length;
    const before = ({ ArrowUp: at - 1, ArrowDown: at + 2, Home: 0, End: last } as Record<string, number>)[key];
    if (at >= 0 && before !== undefined && before >= 0 && before <= last) panel.onMove(item().id, before);
  }

  const handle = (): JSX.Element => (
    <View
      testID={`solo-queue-handle-${index()}`}
      role="button"
      accessibilityLabel={label("newChat.pendingQueue.dragAria")}
      focusable={!isFixed()}
      dragValue={isFixed() ? null : { queueOf: panel.sessionId(), row: item().id }}
      dragPreview={
        <View style={{ maxWidth: 320, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.line(), backgroundColor: paint.chip() }}>
          <Text style={{ fontSize: FONT["13"], lineHeight: 16, color: paint.text(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text()}</Text>
        </View>
      }
      onKeyDown={onHandleKey}
      focusVisibleStyle={{ opacity: 1 }}
      style={{ width: 20, height: 20, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.md, cursor: isFixed() ? undefined : "grab", opacity: hovered() && !isFixed() ? 1 : 0 }}
    >
      <Icon name="grip-vertical" size={12} strokeWidth={2} color={paint.meta()} />
    </View>
  );

  const actions = (): JSX.Element => (
    <If when={!isEditing() && (panel.inConversation || isActive())} else={<View style={{ width: 20, height: 20, flexShrink: 0 }} />}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["1"], flexShrink: 0 }}>
        <If when={meta().canSteer}>
          <RowButton
            testID={`solo-queue-steer-${index()}`}
            label={label(isSteering() ? "newChat.pendingQueue.steeringAria" : "newChat.pendingQueue.steerAria")}
            tip={steerTip()}
            icon="arrow-up"
            size={12}
            busy={isSteering()}
            onPress={() => panel.onSteer(item().id)}
          />
        </If>
        <If when={canEdit() && !isSteering()}>
          <RowButton testID={`solo-queue-edit-${index()}`} label={label("newChat.pendingQueue.editAria")} tip={tr("newChat.pendingQueue.editAction")} icon="pencil" size={11} onPress={() => panel.onEdit(item().id)} />
        </If>
        <If when={!isSteering()}>
          <RowButton testID={`solo-queue-del-${index()}`} label={label("newChat.pendingQueue.removeAria")} tip={tr("newChat.pendingQueue.removeAction")} icon="trash-2" size={11} onPress={() => panel.onRemove(item().id)} />
        </If>
      </View>
    </If>
  );

  const bubble = (): JSX.Element => (
    <View style={{ flexShrink: 1, flexGrow: wrapped() ? 1 : 0, minWidth: 0, gap: SPACE["1.5"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
        <Each of={[tr("newChat.pendingQueue.queued"), meta().senderLabel].filter(Boolean)} key={(part) => part}>
          {(part) => <Text style={{ fontSize: FONT.xs - smaller(), lineHeight: 18, color: themeColor("text-secondary", t().textSecondary) }}>{part()}</Text>}
        </Each>
      </View>
      <If when={!meta().isSyntheticTrigger && (item().attachments?.length ?? 0) > 0}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: SPACE["2"] }}>
          <Each of={item().attachments ?? []} key={(file) => file.id}>
            {(file, at) => <QueuedFile testID={`solo-queue-file-${index()}-${at()}`} sessionId={panel.sessionId()} file={file()} />}
          </Each>
        </View>
      </If>
      <SentText
        prefix={`queue-${item().id}`}
        testID={`solo-queue-text-${index()}`}
        text={() => (meta().isSyntheticTrigger ? text() : meta().body || tr("newChat.pendingQueue.noTextContent"))}
        quotes={() => !meta().isSyntheticTrigger && hasExplicitQuoteMarkers(meta().body)}
        size={() => ({ fontSize: FONT.sm - smaller(), lineHeight: panel.railCompact ? 20 : 21 })}
        onWrapped={() => wrapped() || wrapped.set(true)}
      />
    </View>
  );

  const oneLine = (): JSX.Element => (
    <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
      <If when={meta().isOrca || meta().isScheduler}>
        <Icon name={meta().isScheduler ? "alarm-clock" : "bot"} size={13} strokeWidth={2} color={paint.text()} />
        <Text style={{ maxWidth: 120, flexShrink: 1, fontSize: FONT["13"], fontWeight: WEIGHT.semibold, lineHeight: 16, color: paint.text(), numberOfLines: 1, textOverflow: "ellipsis" }}>{meta().senderLabel}</Text>
      </If>
      <Text
        tooltip={meta().isSyntheticTrigger ? undefined : beatriceTooltip(meta().body, undefined, "top")}
        style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], lineHeight: 16, color: isActive() ? paint.text() : paint.dim(), numberOfLines: 1, textOverflow: "ellipsis" }}
      >
        {text()}
      </Text>
    </View>
  );

  const mark = (side: "before" | "after"): JSX.Element => (
    <If when={line() === side}>
      <View style={{ position: "absolute", left: 0, right: 0, height: 2, backgroundColor: themeColor("focus-ring", t().accentBg), pointerEvents: "none", ...(side === "before" ? { top: panel.inConversation ? -5 : 0 } : { bottom: panel.inConversation ? -5 : 0 }) }} />
    </If>
  );
  const half = (at: { y: number; height: number }) => (at.y < at.height / 2 ? "before" : "after");

  return (
    <View
      // Every value is taken and looked at here: a `canDrop` is only asked once the drag began, and a quick one is over by then.
      onDragOver={(at) => {
        const row = draggedRow(at.value, panel.sessionId());
        line.set(row === null || row === item().id ? null : half(at));
      }}
      onDragLeave={() => line.set(null)}
      onDrop={(at) => {
        line.set(null);
        const row = draggedRow(at.value, panel.sessionId());
        if (row !== null && row !== item().id) panel.onMove(row, place() + (half(at) === "after" ? 1 : 0));
      }}
      style={{ width: "100%", minWidth: 0, position: "relative" }}
    >
      <View
        testID={`solo-queue-item-${index()}`}
        role="row"
        focusable={meta().canSteer}
        accessibilityState={{ selected: isActive() }}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        onFocusIn={() => focused.set(true)}
        onFocusOut={() => focused.set(false)}
        onKeyDown={({ key, modifiers, repeat, isComposing }) => {
          if (key === "Enter" && (modifiers.control || modifiers.platform) && !modifiers.shift && !modifiers.alt && !repeat && !isComposing && meta().canSteer && !isSteering() && !isEditing()) panel.onSteer(item().id);
        }}
        focusVisibleStyle={{ borderColor: themeColor("focus-ring", t().accentBg) }}
        style={{
          flexDirection: "row",
          gap: SPACE["1.5"],
          paddingHorizontal: SPACE["2"],
          borderWidth: 1,
          borderColor: "transparent",
          minWidth: 0,
          ...(panel.inConversation
            ? {
                alignSelf: "flex-end",
                width: wrapped() ? "100%" : undefined,
                maxWidth: "100%",
                alignItems: "flex-start",
                paddingVertical: SPACE["2"],
                borderRadius: RADIUS.xl,
                backgroundColor: withBackdropAlpha(themeColor("msg-user-bg", t().surfaceCard), wallpaperMode(), "f0"),
              }
            : { alignItems: "center", paddingVertical: SPACE["0.5"], borderRadius: RADIUS.lg, backgroundColor: isActive() ? paint.chip() : "transparent" }),
        }}
      >
        {handle()}
        <If when={panel.inConversation} else={oneLine()}>
          {bubble()}
        </If>
        {actions()}
      </View>
      {mark("before")}
      {mark("after")}
    </View>
  );
}

export function PendingQueuePanel(props: PendingQueuePanelProps): JSX.Element {
  const slice = () => resolvePendingQueueSlice(props.items(), props.expanded(), props.paused());
  const rows = (): JSX.Element => (
    <View role="list" accessibilityLabel={tr("newChat.pendingQueue.listAria")} style={{ gap: props.inConversation ? SPACE["2"] : 0 }}>
      <Each of={slice().visibleItems} key={(item) => item.id}>
        {(item, index) => <QueuedRow panel={props} item={item} index={index} />}
      </Each>
    </View>
  );

  const footer = (): JSX.Element => (
    <View
      testID="solo-queue-footer"
      style={{ width: "100%", borderTopWidth: 1, borderTopColor: paint.line(), paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1.5"], flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}
    >
      <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
        <If when={props.paused()}>
          <Text testID="solo-queue-paused-label" style={{ fontSize: FONT.xs, lineHeight: 14, color: themeColor("warning-fg", t().warning), numberOfLines: 1, textOverflow: "ellipsis" }}>
            {tr("newChat.pendingQueue.pausedFooter")}
          </Text>
        </If>
      </View>
      <If when={slice().hasCollapsibleTail}>
        <Button
          testID="solo-queue-toggle-all"
          accessibilityState={{ expanded: props.expanded() }}
          onPress={props.onToggleExpanded}
          hoverStyle={{ backgroundColor: paint.chip() }}
          style={{ height: 20, borderRadius: RADIUS.full, paddingHorizontal: SPACE["2"], flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}
        >
          <Text style={{ fontSize: FONT.xs, lineHeight: 14, color: paint.meta() }}>
            {props.expanded() ? tr("newChat.pendingQueue.showLess") : trVars("newChat.pendingQueue.showMore", { count: slice().hiddenCount })}
          </Text>
          <Icon name={props.expanded() ? "chevron-up" : "chevron-down"} size={13} color={paint.meta()} />
        </Button>
      </If>
      <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>
        <If when={props.paused()}>
          <Button
            testID="solo-queue-pause-resume"
            accessibilityLabel={tr("newChat.pendingQueue.resumeAria")}
            onPress={props.onResume}
            hoverStyle={{ backgroundColor: paint.chip() }}
            style={{ height: 20, minWidth: 64, borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.line(), backgroundColor: paint.input(), paddingHorizontal: SPACE["2"], alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ fontSize: FONT.xs, lineHeight: 14, color: paint.text() }}>{tr("newChat.pendingQueue.resumeAction")}</Text>
          </Button>
        </If>
      </View>
    </View>
  );

  return (
    <If when={props.items().length > 0}>
      <View
        testID="solo-pending-queue-bar"
        role="region"
        accessibilityLabel={tr("newChat.pendingQueue.regionAria")}
        style={{
          width: "100%",
          ...(props.inConversation
            ? { gap: slice().showFooter ? SPACE["1.5"] : 0 }
            : {
                maxWidth: props.maxWidth?.() ?? 934,
                alignSelf: "center",
                borderRadius: RADIUS.xl,
                borderWidth: 1,
                borderColor: paint.line(),
                backgroundColor: withBackdropAlpha(paint.input(), wallpaperMode(), "f2"),
                overflow: "hidden",
              }),
        }}
      >
        <If when={props.inConversation} else={<Scroll style={{ maxHeight: 196 }} contentStyle={{ paddingHorizontal: SPACE["1"], paddingTop: SPACE["1.5"], paddingBottom: SPACE["0.5"] }}>{rows()}</Scroll>}>
          {rows()}
        </If>
        <If when={slice().showFooter}>{footer()}</If>
      </View>
    </If>
  );
}
