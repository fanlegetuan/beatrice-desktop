/**
 * MessageActionBar — hover-revealed V1.2 icon action bar for chat messages.
 *
 * Upstream source of truth:
 *   - client/apps/desktop/src/renderer/components/chat/MessageActionBar.tsx
 *   - client/apps/desktop/src/renderer/hooks/useRelativeTime.ts
 *   - Layout:
 *       align="left"  → [Copy][Share][Fork][More][Time][Usage] (assistant)
 *       align="right" → [Time][Copy][Share][Fork][Edit][More]  (user)
 *   - Icon buttons: 24×24 pill (`h-6 w-6 rounded-full`), 14×14 Lucide icons (`strokeWidth=2`),
 *     resting `--cmd-palette-item-meta`, hover `--msg-assistant-text`, hover fill composited
 *     opaque over the chat surface from `--cmd-palette-item-hover`.
 *   - Visibility: 250ms trailing leave debounce (`LEAVE_DEBOUNCE_MS`); stays visible while
 *     hovered, More menu open, or an action is in flight; `focusWithinStyle` reveals for keyboard.
 *   - Copy click: copies plaintext and swaps Copy → Check; resets back to Copy on the next
 *     hover-enter rising edge (never mid-fade-out).
 *   - Relative time: computed on mount and refreshed every 30s ONLY while hovered (zero timers
 *     for unhovered rows).
 *
 *   - Usage: hovering the token count opens the turn's chart and breakdown; pressing it keeps them open.
 */
import { Text, View, effect, linkedSignal, signal, untracked, type Signal } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { traceHasChart } from "../../agent/usage/generationTrace";
import { currentLocale, tr, trVars } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { compositeHexOver, themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloMessageUsage } from "../../transport/types";
import { copyTextToClipboard } from "../../utils/clipboard";
import { Icon } from "../Icon";
import {
  AppHoverCard,
  AppMenu,
  AppMenuItem,
  AppMenuSeparator,
  beatriceTooltip,
  createPinnableHover,
  showToast,
} from "../ui";
import { TurnGenerationTrace } from "./GenerationTraceChart";
import {
  LEAVE_DEBOUNCE_MS,
  RELATIVE_TIME_TICK_MS,
  buildUsageTooltipLines,
  formatAbsoluteTime,
  formatCompactTokens,
  formatRelativeTime,
  formatTurnCostUsd,
  parseCreatedAtMs,
  totalUsageTokens,
} from "./messageActionBarModel";

export interface MessageActionBarProps {
  testID?: string;
  createdAt?: number | string;
  copyText: string;
  copyLinkText?: string;
  align: "left" | "right";
  hovered: () => boolean;
  /** True in Team conversation context ("Add to current chat"); false in Solo ("Add to current task"). */
  isConversation?: boolean;
  onFork?: () => void | Promise<void>;
  onAddToChat?: () => void;
  /** Enters the choice of messages to share as an image, this one already chosen. */
  onShareAsImage?: () => void;
  onDelete?: () => Promise<void>;
  onEdit?: () => void;
  /** Moves Edit from bar into More menu while session is actively running (upstream `editInMenu`). */
  editInMenu?: boolean;
  onRewind?: () => void;
  rewindInFlight?: boolean;
  usage?: SoloMessageUsage;
  copyTestID?: string;
  forkTestID?: string;
  shareTestID?: string;
  editTestID?: string;
  moreTestID?: string;
  addToChatTestID?: string;
  copyLinkTestID?: string;
  rewindTestID?: string;
  deleteTestID?: string;
  timeTestID?: string;
  usageTestID?: string;
}

export function MessageActionBar(props: MessageActionBarProps) {
  const tokens = () => activeTheme().tokens;
  const forking = signal(false);
  const deleting = signal(false);
  const menuOpen = signal(false);
  const barHovered = signal(false);
  const usageHover = createPinnableHover();
  // The bar stays while its card is open, as the pointer leaves the message to reach it.
  const effectiveHovered = () => props.hovered() || barHovered() || usageHover.open();
  let visInit = false;
  const visible: Signal<boolean> = linkedSignal<boolean>(() => {
    const h = effectiveHovered();
    if (!visInit) {
      visInit = true;
      return h;
    }
    return h ? true : untracked(visible);
  });
  let prevHovered = untracked(effectiveHovered);
  let copiedInit = false;
  const copied: Signal<boolean> = linkedSignal<boolean>(() => {
    const h = effectiveHovered();
    const rising = h && !prevHovered;
    prevHovered = h;
    if (!copiedInit) {
      copiedInit = true;
      return false;
    }
    return rising ? false : untracked(copied);
  });
  const hoveredBtn = signal<string | null>(null);
  const translateRel = (key: string, vars?: Record<string, string | number>) =>
    vars ? trVars(key, vars) : tr(key);
  const computeRelativeText = () => {
    void currentLocale();
    const ms = parseCreatedAtMs(props.createdAt);
    return ms === null ? "" : formatRelativeTime(ms, Date.now(), translateRel);
  };
  const relText = linkedSignal(() => {
    void effectiveHovered();
    return computeRelativeText();
  });

  let leaveTimer: ReturnType<typeof setTimeout> | null = null;
  let relTimer: ReturnType<typeof setInterval> | null = null;

  const clearLeaveTimer = () => {
    if (leaveTimer !== null) {
      clearTimeout(leaveTimer);
      leaveTimer = null;
    }
  };
  const clearRelTimer = () => {
    if (relTimer !== null) {
      clearInterval(relTimer);
      relTimer = null;
    }
  };

  const refreshRelativeText = () => {
    relText.set(computeRelativeText());
  };

  // Hover leave debounce timer (visible & copied rising-edge resets are derived via linkedSignal above).
  effect(() => {
    const isHovered = effectiveHovered();
    clearLeaveTimer();
    if (!isHovered && untracked(visible)) {
      leaveTimer = setTimeout(() => {
        leaveTimer = null;
        visible.set(false);
      }, LEAVE_DEBOUNCE_MS);
    }
  });

  // Relative time: initial/hover/locale updates flow via `relText` linkedSignal; tick every 30s ONLY while hovered.
  effect(() => {
    void currentLocale();
    const isHovered = effectiveHovered();
    void props.createdAt;
    clearRelTimer();
    if (isHovered && parseCreatedAtMs(props.createdAt) !== null) {
      relTimer = setInterval(refreshRelativeText, RELATIVE_TIME_TICK_MS);
    }
  });

  effect(() => () => {
    clearLeaveTimer();
    clearRelTimer();
  });

  const inFlight = () => forking() || deleting() || Boolean(props.rewindInFlight);
  const moreInFlight = () => deleting() || Boolean(props.rewindInFlight);
  const isShown = () => visible() || menuOpen() || forking() || moreInFlight();

  const surfaceBg = () => themeColor("background", tokens().surface);
  const hoverBg = () =>
    compositeHexOver(surfaceBg(), themeColor("cmd-palette-item-hover", tokens().surfaceHover));
  const restingIconColor = () => themeColor("cmd-palette-item-meta", tokens().textTertiary);
  const hoverIconColor = () => themeColor("msg-assistant-text", tokens().textPrimary);
  const metaTextColor = () => themeColor("settings-section-desc", tokens().textTertiary);

  const iconColorFor = (btnKey: string, suppressHover = false) =>
    !suppressHover && hoveredBtn() === btnKey ? hoverIconColor() : restingIconColor();

  const iconBtnStyle = (activeBg = false) => ({
    width: SPACE["6"],
    height: SPACE["6"],
    borderRadius: RADIUS.full,
    flexShrink: 0,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: activeBg ? hoverBg() : "transparent",
  });

  async function handleCopy(): Promise<void> {
    const res = await copyTextToClipboard(props.copyText);
    if (res.ok) {
      copied.set(true);
    } else {
      reportSilentError("components.chat.MessageActionBar.copy", res.error);
    }
  }

  async function handleFork(): Promise<void> {
    if (!props.onFork || forking()) return;
    forking.set(true);
    try {
      await props.onFork();
    } finally {
      forking.set(false);
    }
  }

  async function handleCopyLink(): Promise<void> {
    if (!props.copyLinkText) return;
    const res = await copyTextToClipboard(props.copyLinkText);
    if (res.ok) {
      showToast({ title: tr("chat.messageActionBar.linkCopied"), tone: "success" });
    } else {
      showToast({ title: tr("chat.messageActionBar.copyLinkFailed"), tone: "warning" });
    }
  }

  async function handleDelete(): Promise<void> {
    if (!props.onDelete || deleting()) return;
    deleting.set(true);
    try {
      await props.onDelete();
    } finally {
      deleting.set(false);
    }
  }

  const absText = () => formatAbsoluteTime(props.createdAt);
  const totalTokens = () => totalUsageTokens(props.usage);
  const hasTokens = () => totalTokens() > 0;
  const hasCost = () =>
    typeof props.usage?.costUsd === "number" &&
    Number.isFinite(props.usage.costUsd) &&
    props.usage.costUsd > 0;
  const hasUsage = () => hasTokens() || hasCost();

  const onEditInMenu = () => (props.editInMenu ? props.onEdit : undefined);
  const hasMoreItems = () =>
    Boolean(
      props.onAddToChat ||
        props.copyLinkText ||
        onEditInMenu() ||
        props.onRewind ||
        props.onDelete,
    );
  const hasItemsBeforeDelete = () =>
    Boolean(props.onAddToChat || props.copyLinkText || onEditInMenu() || props.onRewind);

  const renderCopyBtn = () => (
    <Button
      testID={props.copyTestID}
      accessibilityLabel={tr("chat.messageActionBar.copy")}
      tooltip={beatriceTooltip(tr("chat.messageActionBar.copy"))}
      disabled={moreInFlight()}
      onPress={() => {
        void handleCopy();
      }}
      onMouseEnter={() => hoveredBtn.set("copy")}
      onMouseLeave={() => {
        if (hoveredBtn() === "copy") hoveredBtn.set(null);
      }}
      hoverStyle={{ backgroundColor: hoverBg() }}
      activeStyle={{ opacity: 0.85 }}
      focusVisibleStyle={{ borderWidth: 1, borderColor: themeColor("focus-ring", tokens().accentBg) }}
      disabledStyle={{ opacity: 0.6 }}
      style={iconBtnStyle()}
    >
      <Icon
        name={copied() ? "check" : "copy"}
        size={14}
        strokeWidth={2}
        color={iconColorFor("copy", copied())}
      />
    </Button>
  );

  const renderShareBtn = () => (
    <If when={Boolean(props.onShareAsImage)}>
      <Button
        testID={props.shareTestID}
        accessibilityLabel={tr("chat.shareImage.entry")}
        tooltip={beatriceTooltip(tr("chat.shareImage.entry"))}
        disabled={inFlight()}
        onPress={() => props.onShareAsImage?.()}
        onMouseEnter={() => hoveredBtn.set("share")}
        onMouseLeave={() => {
          if (hoveredBtn() === "share") hoveredBtn.set(null);
        }}
        hoverStyle={{ backgroundColor: hoverBg() }}
        activeStyle={{ opacity: 0.85 }}
        focusVisibleStyle={{ borderWidth: 1, borderColor: themeColor("focus-ring", tokens().accentBg) }}
        disabledStyle={{ opacity: 0.6 }}
        style={iconBtnStyle()}
      >
        <Icon name="share" size={14} strokeWidth={2} color={iconColorFor("share")} />
      </Button>
    </If>
  );

  const renderForkBtn = () => (
    <If when={Boolean(props.onFork)}>
      <Button
        testID={props.forkTestID}
        accessibilityLabel={tr("chat.messageActionBar.fork")}
        tooltip={beatriceTooltip(tr("chat.messageActionBar.fork"))}
        disabled={inFlight()}
        onPress={() => {
          void handleFork();
        }}
        onMouseEnter={() => hoveredBtn.set("fork")}
        onMouseLeave={() => {
          if (hoveredBtn() === "fork") hoveredBtn.set(null);
        }}
        hoverStyle={{ backgroundColor: hoverBg() }}
        activeStyle={{ opacity: 0.85 }}
        focusVisibleStyle={{ borderWidth: 1, borderColor: themeColor("focus-ring", tokens().accentBg) }}
        disabledStyle={{ opacity: 0.6 }}
        style={iconBtnStyle()}
      >
        <Icon
          name={forking() ? "loader" : "split"}
          size={14}
          strokeWidth={2}
          color={forking() ? restingIconColor() : iconColorFor("fork")}
        />
      </Button>
    </If>
  );

  const renderEditBtn = () => (
    <If when={Boolean(props.onEdit) && props.align === "right" && !props.editInMenu}>
      <Button
        testID={props.editTestID}
        accessibilityLabel={tr("chat.messageActionBar.edit")}
        tooltip={beatriceTooltip(tr("chat.messageActionBar.edit"))}
        disabled={inFlight()}
        onPress={() => props.onEdit?.()}
        onMouseEnter={() => hoveredBtn.set("edit")}
        onMouseLeave={() => {
          if (hoveredBtn() === "edit") hoveredBtn.set(null);
        }}
        hoverStyle={{ backgroundColor: hoverBg() }}
        activeStyle={{ opacity: 0.85 }}
        focusVisibleStyle={{ borderWidth: 1, borderColor: themeColor("focus-ring", tokens().accentBg) }}
        disabledStyle={{ opacity: 0.6 }}
        style={iconBtnStyle()}
      >
        <Icon name="pencil" size={14} strokeWidth={2} color={iconColorFor("edit")} />
      </Button>
    </If>
  );

  const renderMoreMenu = () => (
    <If when={hasMoreItems()}>
      <AppMenu
        open={menuOpen()}
        onOpenChange={({ open }) => menuOpen.set(open)}
        align={props.align === "left" ? "start" : "end"}
        offset={4}
        trigger={
          <Button
            testID={props.moreTestID}
            accessibilityLabel={tr("chat.messageActionBar.moreActions")}
            tooltip={beatriceTooltip(tr("chat.messageActionBar.moreActions"))}
            disabled={moreInFlight()}
            onMouseEnter={() => hoveredBtn.set("more")}
            onMouseLeave={() => {
              if (hoveredBtn() === "more") hoveredBtn.set(null);
            }}
            hoverStyle={{ backgroundColor: hoverBg() }}
            activeStyle={{ opacity: 0.85 }}
            focusVisibleStyle={{ borderWidth: 1, borderColor: themeColor("focus-ring", tokens().accentBg) }}
            disabledStyle={{ opacity: 0.6 }}
            style={iconBtnStyle(menuOpen())}
          >
            <Icon
              name={moreInFlight() ? "loader" : "more-horizontal"}
              size={14}
              strokeWidth={2}
              color={moreInFlight() ? restingIconColor() : iconColorFor("more")}
            />
          </Button>
        }
      >
        <View>
          <If when={Boolean(props.onAddToChat)}>
            <AppMenuItem
              testID={props.addToChatTestID}
              icon="message-square-plus"
              label={tr(props.isConversation ? "chat.quote.addToConversation" : "chat.quote.addToChat")}
              onSelect={() => {
                menuOpen.set(false);
                props.onAddToChat?.();
              }}
            />
          </If>
          <If when={Boolean(props.copyLinkText)}>
            <AppMenuItem
              testID={props.copyLinkTestID}
              icon="link"
              label={tr("chat.messageActionBar.copyLink")}
              onSelect={() => {
                menuOpen.set(false);
                void handleCopyLink();
              }}
            />
          </If>
          <If when={Boolean(onEditInMenu())}>
            <AppMenuItem
              testID={props.editTestID}
              icon="pencil"
              label={tr("chat.messageActionBar.edit")}
              disabled={inFlight()}
              onSelect={() => {
                menuOpen.set(false);
                onEditInMenu()?.();
              }}
            />
          </If>
          <If when={Boolean(props.onRewind)}>
            <AppMenuItem
              testID={props.rewindTestID}
              icon="undo-2"
              label={tr("chat.messageActionBar.rewind")}
              disabled={Boolean(props.rewindInFlight)}
              onSelect={() => {
                menuOpen.set(false);
                if (!props.rewindInFlight) props.onRewind?.();
              }}
            />
          </If>
          <If when={Boolean(props.onDelete)}>
            <If when={hasItemsBeforeDelete()}>
              <AppMenuSeparator />
            </If>
            <AppMenuItem
              testID={props.deleteTestID}
              icon="trash-2"
              label={tr("chat.messageActionBar.delete")}
              destructive
              disabled={deleting()}
              onSelect={() => {
                menuOpen.set(false);
                void handleDelete();
              }}
            />
          </If>
        </View>
      </AppMenu>
    </If>
  );

  const renderTimeText = () => (
    <If when={relText().length > 0}>
      <View
        testID={props.timeTestID}
        tooltip={absText() ? beatriceTooltip(absText()) : undefined}
        style={{
          height: SPACE["6"],
          justifyContent: "center",
          marginRight: props.align === "right" ? SPACE["1.5"] : 0,
        }}
      >
        <Text
          style={{
            fontSize: FONT.xs,
            fontWeight: WEIGHT.normal,
            color: metaTextColor(),
            numberOfLines: 1,
          }}
        >
          {relText()}
        </Text>
      </View>
    </If>
  );

  const usageLabel = () =>
    hasTokens()
      ? trVars("chat.messageActionBar.turnTokens", { tokens: formatCompactTokens(totalTokens()) })
      : formatTurnCostUsd(props.usage!.costUsd!);
  const chart = () => (props.usage?.trace && traceHasChart(props.usage.trace) ? props.usage.trace : null);
  const usageTooltipText = () =>
    props.usage ? buildUsageTooltipLines(props.usage, translateRel).join("\n") : "";

  const renderUsageText = () => (
    <If when={props.align === "left" && hasUsage()}>
      <If
        when={chart()}
        else={
          <View
            testID={props.usageTestID}
            accessibilityLabel={usageLabel()}
            tooltip={
              <Tooltip
                delay={250}
                offset={6}
                placement="top"
                align="start"
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: RADIUS.lg,
                  borderWidth: 1,
                  borderColor: "#3a3a3c",
                  backgroundColor: themeColor("tooltip-bg", "#262626"),
                  boxShadow: themeShadow("menu"),
                }}
              >
                <Text
                  testID="turn-usage-details"
                  style={{
                    fontSize: FONT.xs,
                    lineHeight: 18,
                    fontWeight: WEIGHT.medium,
                    fontVariant: ["tabular-nums"],
                    color: themeColor("tooltip-text", "#ffffff"),
                  }}
                >
                  {usageTooltipText()}
                </Text>
              </Tooltip>
            }
            style={{
              height: SPACE["6"],
              paddingHorizontal: SPACE["1"],
              marginLeft: SPACE["0.5"],
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: FONT.xs,
                fontWeight: WEIGHT.normal,
                color: metaTextColor(),
                numberOfLines: 1,
              }}
            >
              {usageLabel()}
            </Text>
          </View>
        }
      >
        {(trace) => (
          <AppHoverCard
            hover={usageHover}
            align="start"
            offset={6}
            style={{ marginLeft: SPACE["0.5"] }}
            popupStyle={{ width: 320, padding: SPACE["4"], gap: SPACE["3"] }}
            trigger={
              <Button
                testID={props.usageTestID}
                accessibilityLabel={usageLabel()}
                onPress={() => usageHover.press()}
                focusVisibleStyle={{ borderWidth: 1, borderColor: themeColor("focus-ring", tokens().accentBg) }}
                style={{
                  height: SPACE["6"],
                  paddingHorizontal: SPACE["1"],
                  borderRadius: RADIUS.full,
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: WEIGHT.normal,
                    color: usageHover.open() ? hoverIconColor() : metaTextColor(),
                    numberOfLines: 1,
                  }}
                >
                  {usageLabel()}
                </Text>
              </Button>
            }
          >
            <View
              style={{
                paddingBottom: SPACE["3"],
                borderBottomWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
              }}
            >
              <TurnGenerationTrace testID="turn-generation-trace" trace={trace()} />
            </View>
            <Text
              testID="turn-usage-details"
              style={{
                fontSize: FONT.xs,
                lineHeight: 18,
                fontVariant: ["tabular-nums"],
                color: themeColor("text-secondary", tokens().textSecondary),
              }}
            >
              {usageTooltipText()}
            </Text>
          </AppHoverCard>
        )}
      </If>
    </If>
  );

  return (
    <View
      testID={props.testID}
      onMouseEnter={() => barHovered.set(true)}
      onMouseLeave={() => barHovered.set(false)}
      focusWithinStyle={{ opacity: 1, pointerEvents: "auto" }}
      style={{
        minHeight: SPACE["6"],
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: SPACE["0.5"],
        justifyContent: props.align === "right" ? "flex-end" : "flex-start",
        opacity: moreInFlight() ? 0.6 : isShown() ? 1 : 0,
        pointerEvents: moreInFlight() ? "none" : isShown() ? "auto" : "none",
      }}
    >
      <If
        when={props.align === "left"}
        else={
          <>
            {renderTimeText()}
            {renderCopyBtn()}
            {renderShareBtn()}
            {renderForkBtn()}
            {renderEditBtn()}
            {renderMoreMenu()}
          </>
        }
      >
        <>
          {renderCopyBtn()}
          {renderShareBtn()}
          {renderForkBtn()}
          {renderMoreMenu()}
          {renderTimeText()}
          {renderUsageText()}
        </>
      </If>
    </View>
  );
}
