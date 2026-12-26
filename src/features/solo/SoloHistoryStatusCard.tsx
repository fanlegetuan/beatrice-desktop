/**
 * INPUT:  Active `RemoteHistorySessionState`, `isHydrating` flag, and `onRetry` callback.
 * OUTPUT: DS-8 themed inline status view for Real-mode Solo remote history recovery
 *         (`loading` / `empty` / `error`), preventing remote sessions from flashing
 *         `NewChatHomeView` while restoring or failing to restore history.
 * POS:    Mounted inside `SoloWorkspace.tsx` in place of `SoloMessageStream` when
 *         `shouldShowRemoteHistoryPanel(...)` is true (DIFF-001 / H01–H04).
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { ds8CompactButtonAppearance } from "../../components/chat/ErrorNotice";
import { redactSensitiveText } from "../../components/chat/chatErrorsModel";
import { tr } from "../../i18n";
import type { RemoteHistorySessionState } from "../../state/app/soloSessionHistory";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export interface SoloHistoryStatusCardProps {
  state: () => RemoteHistorySessionState | undefined;
  isHydrating: () => boolean;
  onRetry: () => void;
}

export function SoloHistoryStatusCard(props: SoloHistoryStatusCardProps) {
  const tokens = () => activeTheme().tokens;
  const isLoading = () => props.isHydrating() || props.state()?.status === "loading";
  const isError = () => !isLoading() && props.state()?.status === "error";
  const primaryBtn = () => ds8CompactButtonAppearance("primary");

  const cardTestId = () =>
    isLoading()
      ? "solo-history-loading"
      : isError()
        ? "solo-history-error"
        : "solo-history-empty";

  const titleText = () =>
    isLoading()
      ? tr("chat.history.loadingTitle")
      : isError()
        ? tr("chat.history.errorTitle")
        : tr("chat.history.emptyTitle");

  const descText = () => {
    if (isLoading()) return tr("chat.history.loadingDesc");
    if (isError()) {
      const detail = props.state()?.errorMessage?.trim();
      const safeDetail = detail ? redactSensitiveText(detail) : "";
      return safeDetail ? `${tr("chat.history.errorDesc")} (${safeDetail})` : tr("chat.history.errorDesc");
    }
    return tr("chat.history.emptyDesc");
  };

  return (
    <View
      testID="solo-history-status-container"
      style={{
        flex: 1,
        minHeight: 0,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: SPACE["6"],
        paddingVertical: SPACE["6"],
      }}
    >
      <View
        testID={cardTestId()}
        style={{
          width: "100%",
          maxWidth: 440,
          padding: SPACE["5"],
          borderRadius: RADIUS.xl,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
          alignItems: "center",
          gap: SPACE["3"],
        }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name={isLoading() ? "loader-circle" : isError() ? "circle-alert" : "history"}
            size={18}
            color={
              isError()
                ? themeColor("error-fg", tokens().destructive)
                : themeColor("text-secondary", tokens().textSecondary)
            }
          />
        </View>

        <View style={{ alignItems: "center", gap: SPACE["1.5"], width: "100%" }}>
          <Text
            style={{
              fontSize: FONT.sm,
              fontWeight: WEIGHT.medium,
              color: themeColor("text-primary", tokens().textPrimary),
              textAlign: "center",
            }}
          >
            {titleText()}
          </Text>
          <Text
            style={{
              fontSize: FONT["13"],
              lineHeight: 20,
              color: themeColor("text-secondary", tokens().textSecondary),
              textAlign: "center",
            }}
          >
            {descText()}
          </Text>
        </View>

        <If when={!isLoading()}>
          <Button
            testID="solo-history-retry-btn"
            accessibilityLabel={tr("chat.history.retry")}
            onPress={props.onRetry}
            hoverStyle={primaryBtn().hoverStyle}
            activeStyle={primaryBtn().activeStyle}
            style={{
              ...primaryBtn().style,
              height: 30,
              paddingHorizontal: SPACE["3.5"],
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="refresh-cw" size={13} color={primaryBtn().fg} />
            <Text style={primaryBtn().textStyle}>
              {tr("chat.history.retry")}
            </Text>
          </Button>
        </If>
      </View>
    </View>
  );
}
