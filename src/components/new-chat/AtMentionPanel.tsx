/**
 * [INPUT]:  `AtMentionPanelProps` (standalone `@` palette or embedded `+` composer actions menu).
 * [OUTPUT]: `AtMentionPanel` shell rendering optional embedded search pill, loading/error/empty states,
 *           populated root/search sections, and inline status bars.
 * [POS]:    `src/components/new-chat/`, ported from upstream `components/new-chat/AtMentionPanel.tsx`.
 */
import { Scroll, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { tr } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import {
  createAtMentionController,
  type AtMentionLoadState,
  type AtMentionPanelProps,
  type ComposerPlusQuickAction,
} from "./atMentionController";
import {
  AtMentionEntryRow,
  AtMentionQuickActionRow,
  AtMentionReferenceDirsSection,
  AtMentionSectionHeader,
} from "./AtMentionRows";

export type { AtMentionLoadState, AtMentionPanelProps, ComposerPlusQuickAction };

export function AtMentionPanel(props: AtMentionPanelProps) {
  const tokens = () => activeTheme().tokens;
  const ctrl = createAtMentionController(props);

  return (
    <View
      testID={props.testID ?? (ctrl.embedded() ? "extra-dirs-at-mention-panel" : "composer-mention-palette")}
      style={{
        width: ctrl.embedded() ? "100%" : 480,
        maxWidth: "100%",
        padding: ctrl.embedded() ? SPACE["2.5"] : 6,
        borderRadius: ctrl.embedded() ? 0 : RADIUS.xl,
        borderWidth: ctrl.embedded() ? 0 : 1,
        borderColor: ctrl.embedded()
          ? "transparent"
          : themeColor("cmd-palette-border", tokens().borderDefault),
        backgroundColor: ctrl.embedded()
          ? "transparent"
          : themeColor("cmd-palette-bg", tokens().surfaceElevated),
        boxShadow: ctrl.embedded() ? undefined : themeShadow("menu"),
      }}
    >
      {/* Embedded pill search box (upstream AtMentionPanel.tsx:549-578) */}
      <If when={ctrl.embedded() && Boolean(props.onQueryChange)}>
        <View style={{ paddingHorizontal: 2, paddingBottom: SPACE["2"] }}>
          <View
            style={{
              height: 36,
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
              paddingHorizontal: SPACE["3"],
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
            }}
            onKeyDown={(e) => {
              if (ctrl.imeComposing()) return;
              if (e.key === "Escape") {
                props.onClose();
                return;
              }
              if (e.key === "Backspace" && !props.query()) props.onClose();
            }}
          >
            <Icon name="search" size={14} color={themeColor("cmd-palette-item-meta", tokens().textTertiary)} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Input
                autoCorrect={false}
                testID="at-mention-search-input"
                autoFocus
                value={props.query()}
                placeholder={tr("newChat.atMention.typeToSearchFiles")}
                onChange={({ value }) => {
                  props.onQueryChange?.(value);
                  ctrl.setFocusedIndex(0);
                }}
                onCompositionChange={({ composing }) => ctrl.imeComposing.set(composing)}
                onSubmit={() => {
                  if (ctrl.imeComposing()) return;
                  const target = ctrl.panelNavItems()[ctrl.focusedIndex()];
                  if (target) ctrl.handleActivateNavItem(target);
                }}
                style={{
                  width: "100%",
                  backgroundColor: "transparent",
                  borderWidth: 0,
                  paddingHorizontal: 0,
                  paddingVertical: 0,
                  fontSize: FONT["13"],
                  color: themeColor("cmd-palette-item-text", tokens().textPrimary),
                  placeholderColor: themeColor("text-placeholder", tokens().textTertiary),
                }}
              />
            </View>
          </View>
        </View>
      </If>

      <Scroll style={{ maxHeight: props.maxHeight ?? 340 }}>
        <View style={{ width: "100%", gap: 2 }}>
          {/* Loading 3-row skeleton (upstream AtMentionPanel.tsx:579-588) */}
          <If when={ctrl.showSkeleton()}>
            <View testID="at-mention-loading" style={{ padding: 4, gap: 4 }}>
              <Each of={[0, 1, 2]} key={(i) => i}>
                {() => (
                  <View
                    style={{
                      height: 44,
                      borderRadius: RADIUS.lg,
                      backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover),
                      opacity: 0.4,
                    }}
                  />
                )}
              </Each>
            </View>
          </If>

          {/* Error + Retry (upstream AtMentionPanel.tsx:589-613) */}
          <If when={ctrl.showError()}>
            <View
              testID="at-mention-error"
              style={{
                paddingVertical: SPACE["4"],
                alignItems: "center",
                justifyContent: "center",
                gap: SPACE["2.5"],
              }}
            >
              <Text style={{ fontSize: FONT["13"], color: themeColor("destructive", tokens().destructive) }}>
                {tr("newChat.atMention.scanFailed")}
              </Text>
              <If when={ctrl.loadState().kind === "error" && Boolean((ctrl.loadState() as { message?: string }).message)}>
                <Text
                  style={{
                    fontSize: FONT.xs,
                    color: themeColor("cmd-palette-item-meta", tokens().textSecondary),
                    paddingHorizontal: SPACE["3"],
                  }}
                >
                  {(ctrl.loadState() as { kind: "error"; message: string }).message}
                </Text>
              </If>
              <If when={Boolean(props.onRetry)}>
                <Button
                  testID="at-mention-retry-btn"
                  onPress={() => props.onRetry?.()}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  activeStyle={{ opacity: 0.78 }}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["3"],
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.xs,
                      fontWeight: WEIGHT.medium,
                      color: themeColor("cmd-palette-item-text", tokens().textPrimary),
                    }}
                  >
                    {tr("newChat.atMention.retry")}
                  </Text>
                </Button>
              </If>
            </View>
          </If>

          {/* Empty state (upstream AtMentionPanel.tsx:615-629) */}
          <If when={ctrl.showEmpty() && (!ctrl.embedded() || !ctrl.view().isEmptyRootQuery)}>
            <View testID="at-mention-empty" style={{ height: 40, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ fontSize: FONT["13"], color: themeColor("cmd-palette-empty", tokens().textTertiary) }}>
                {ctrl.loadState().kind === "ready" && (ctrl.loadState() as { searching?: boolean }).searching
                  ? tr("newChat.atMention.searching")
                  : ctrl.view().isEmptyRootQuery
                    ? tr("newChat.atMention.typeToSearchFiles")
                    : tr("newChat.atMention.noMatch")}
              </Text>
            </View>
          </If>

          {/* Populated rows */}
          <If
            when={ctrl.view().isEmptyRootQuery}
            else={
              <View style={{ gap: 2 }}>
                <Each of={ctrl.view().searchEntries} key={(e) => e.id}>
                  {(entry, idx) => <AtMentionEntryRow controller={ctrl} entry={entry} flatIndex={idx} />}
                </Each>
                <If
                  when={
                    ctrl.view().truncated ||
                    (ctrl.loadState().kind === "ready" && Boolean((ctrl.loadState() as { truncated?: boolean }).truncated))
                  }
                >
                  <View style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
                    <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}>
                      {tr("newChat.atMention.keepTyping")}
                    </Text>
                  </View>
                </If>
              </View>
            }
          >
            {/* Empty-root Add section (attach-files + unified quick actions matching upstream 14_composer_plus) */}
            <If when={ctrl.view().addEntries.length > 0 || ctrl.quickActions().length > 0}>
              <AtMentionSectionHeader title={tr("newChat.atMention.add")} />
              <Each of={ctrl.view().addEntries} key={(e) => e.id}>
                {(entry, idx) => <AtMentionEntryRow controller={ctrl} entry={entry} flatIndex={idx} />}
              </Each>
              <Each of={ctrl.quickActions()} key={(a) => a.id}>
                {(action, idx) => (
                  <AtMentionQuickActionRow
                    controller={ctrl}
                    action={action}
                    flatIndex={() => ctrl.view().addEntries.length + idx()}
                  />
                )}
              </Each>
            </If>

            {/* Empty-root Plugins section */}
            <If when={ctrl.view().pluginEntries.length > 0}>
              <AtMentionSectionHeader title={tr("extraDirs.pluginsTitle")} />
              <Each of={ctrl.view().pluginEntries} key={(e) => e.id}>
                {(entry, idx) => (
                  <AtMentionEntryRow
                    controller={ctrl}
                    entry={entry}
                    flatIndex={() => ctrl.view().addEntries.length + ctrl.quickActions().length + idx()}
                  />
                )}
              </Each>
            </If>

            {/* Empty-root Reference directories section (embedded mode) */}
            <AtMentionReferenceDirsSection controller={ctrl} />

            {/* Standalone empty-root hint (upstream AtMentionPanel.tsx:689-698) */}
            <If when={!ctrl.embedded()}>
              <View style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}>
                  {tr("newChat.atMention.typeToSearchFiles")}
                </Text>
              </View>
            </If>
          </If>

          {/* Bottom inline loading / error+retry bar when static rows are already present */}
          <If when={ctrl.showInlineLoading()}>
            <View testID="at-mention-inline-loading" style={{ paddingHorizontal: 10, paddingVertical: 6 }}>
              <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}>
                {tr("newChat.atMention.searching")}
              </Text>
            </View>
          </If>
          <If when={ctrl.showInlineError()}>
            <View
              testID="at-mention-inline-error"
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: SPACE["2"],
              }}
            >
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: FONT.xs,
                  color: themeColor("destructive", tokens().destructive),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {tr("newChat.atMention.scanFailed")}
              </Text>
              <If when={Boolean(props.onRetry)}>
                <Button
                  testID="at-mention-inline-retry-btn"
                  onPress={() => props.onRetry?.()}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  activeStyle={{ opacity: 0.78 }}
                  style={{
                    height: 24,
                    paddingHorizontal: SPACE["2.5"],
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.xs,
                      fontWeight: WEIGHT.medium,
                      color: themeColor("cmd-palette-item-text", tokens().textPrimary),
                    }}
                  >
                    {tr("newChat.atMention.retry")}
                  </Text>
                </Button>
              </If>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
