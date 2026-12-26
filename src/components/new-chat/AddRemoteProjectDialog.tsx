/**
 * [INPUT]:  `AddRemoteProjectDialogProps` (open state, Server-managed SSH hosts, workspaces, sessions, SSH FS adapter).
 * [OUTPUT]: `AddRemoteProjectDialog` modal shell (560px) assembling host selector, mode switcher,
 *           existing/browse tab panels, and Cancel/Add footer (strictly AWB mode, zero device-link or `~/.ssh`).
 * [POS]:    `src/components/new-chat/`, ported from upstream `components/new-chat/AddRemoteProjectDialog.tsx`.
 */
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { tr } from "../../i18n";
import { modalOverlayColor, themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { Spinner } from "../Spinner";
import {
  createAddRemoteProjectController,
  type AddRemoteProjectAdapter,
  type AddRemoteProjectDialogProps,
} from "./addRemoteProjectController";
import { RemoteBrowseFoldersTab, RemoteExistingProjectsTab } from "./AddRemoteProjectTabs";

export type { AddRemoteProjectAdapter, AddRemoteProjectDialogProps };

export function AddRemoteProjectDialog(props: AddRemoteProjectDialogProps) {
  const tokens = () => activeTheme().tokens;
  const ctrl = createAddRemoteProjectController(props);

  return (
    <If when={props.open()}>
      <View
        testID="add-remote-project-backdrop"
        onPress={() => ctrl.closeIfIdle()}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 10040,
          backgroundColor: modalOverlayColor(),
          alignItems: "center",
          justifyContent: "center",
          padding: SPACE["4"],
        }}
      >
        <View
          testID="add-remote-project-dialog"
          onPress={() => {
            // Stop backdrop dismissal when clicking inside the modal surface.
          }}
          style={{
            width: 560,
            maxWidth: "100%",
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            boxShadow: themeShadow("menu"),
            overflow: "hidden",
          }}
        >
          {/* Header with bottom divider */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: SPACE["3"],
              paddingHorizontal: SPACE["5"],
              paddingTop: SPACE["5"],
              paddingBottom: SPACE["3.5"],
              borderBottomWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
              <Text
                style={{
                  fontSize: FONT.base,
                  fontWeight: WEIGHT.semibold,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              >
                {tr("newChat.addRemoteProject.title")}
              </Text>
              <Text
                style={{
                  fontSize: FONT.xs,
                  color: themeColor("text-secondary", tokens().textSecondary),
                }}
              >
                {tr("newChat.addRemoteProject.hint")}
              </Text>
            </View>
            <Button
              testID="add-remote-project-close-btn"
              disabled={ctrl.busy()}
              accessibilityLabel={tr("newChat.addRemoteProject.cancel")}
              onPress={() => props.onOpenChange(false)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              activeStyle={{ opacity: 0.75 }}
              style={{
                width: 28,
                height: 28,
                borderRadius: RADIUS.full,
                alignItems: "center",
                justifyContent: "center",
                opacity: ctrl.busy() ? 0.45 : 1,
              }}
            >
              <Icon name="x" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          </View>

          {/* Main Body */}
          <View style={{ paddingHorizontal: SPACE["5"], paddingVertical: SPACE["4"], gap: SPACE["4"] }}>
            <If
              when={props.hosts().length > 0}
              else={
                <View
                  testID="add-remote-project-no-hosts"
                  style={{
                    padding: SPACE["4"],
                    borderRadius: RADIUS.lg,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderSubtle),
                    backgroundColor: themeColor("surface", tokens().surfaceCard),
                    gap: SPACE["3"],
                    alignItems: "flex-start",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT["13"],
                      color: themeColor("text-secondary", tokens().textSecondary),
                    }}
                  >
                    {tr("newChat.addRemoteProject.empty")}
                  </Text>
                  <If when={Boolean(props.onOpenRemoteSettings)}>
                    <Button
                      testID="add-remote-open-settings-btn"
                      disabled={ctrl.busy()}
                      onPress={() => {
                        props.onOpenChange(false);
                        props.onOpenRemoteSettings?.();
                      }}
                      hoverStyle={{
                        backgroundColor: themeColor("confirm-btn-secondary-hover", tokens().surfaceHover),
                      }}
                      activeStyle={{ opacity: 0.78 }}
                      style={{
                        height: SPACE["8"],
                        paddingHorizontal: SPACE["3"],
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: themeColor("confirm-btn-secondary-border", tokens().borderDefault),
                        backgroundColor: themeColor("surface", tokens().surfaceCard),
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: FONT.xs,
                          fontWeight: WEIGHT.medium,
                          color: themeColor("confirm-btn-secondary-text", tokens().textPrimary),
                        }}
                      >
                        {tr("newChat.addRemoteProject.openSettings")}
                      </Text>
                    </Button>
                  </If>
                </View>
              }
            >
              {/* SSH Host Selector */}
              <View style={{ gap: SPACE["1.5"] }}>
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: WEIGHT.medium,
                    color: themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {tr("newChat.addRemoteProject.host")}
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
                  <Each of={props.hosts()} key={(h) => h.id}>
                    {(h) => {
                      const active = () => h().id === ctrl.selectedHostId();
                      return (
                        <Button
                          testID={`add-remote-host-${h().id}`}
                          disabled={ctrl.busy()}
                          onPress={() => ctrl.switchHost(h().id)}
                          hoverStyle={
                            ctrl.busy()
                              ? undefined
                              : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
                          }
                          activeStyle={ctrl.busy() ? undefined : { opacity: 0.8 }}
                          style={{
                            height: 30,
                            paddingHorizontal: SPACE["3"],
                            borderRadius: RADIUS.full,
                            borderWidth: 1,
                            borderColor: active()
                              ? themeColor("focus-ring", tokens().accentBg)
                              : themeColor("border-default", tokens().borderDefault),
                            backgroundColor: active()
                              ? themeColor("surface-chip", tokens().surfaceHover)
                              : themeColor("surface", tokens().surfaceCard),
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE["1.5"],
                            opacity: ctrl.busy() ? 0.55 : 1,
                          }}
                        >
                          <Icon
                            name="cloud"
                            size={13}
                            color={
                              active()
                                ? themeColor("text-primary", tokens().textPrimary)
                                : themeColor("text-secondary", tokens().textSecondary)
                            }
                          />
                          <Text
                            style={{
                              fontSize: FONT["13"],
                              fontWeight: active() ? WEIGHT.medium : WEIGHT.normal,
                              color: themeColor("text-primary", tokens().textPrimary),
                            }}
                          >
                            {h().id}
                          </Text>
                        </Button>
                      );
                    }}
                  </Each>
                </View>
              </View>

              {/* Mode Segmented Tabs: Existing Projects | Browse Folders */}
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1"],
                  padding: 3,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("segmented-track", tokens().surfaceCard),
                  alignSelf: "flex-start",
                  opacity: ctrl.busy() ? 0.6 : 1,
                }}
              >
                <Button
                  testID="add-remote-tab-existing"
                  disabled={ctrl.busy()}
                  onPress={() => ctrl.enterExistingMode()}
                  activeStyle={ctrl.busy() ? undefined : { opacity: 0.8 }}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["3"],
                    borderRadius: RADIUS.full,
                    backgroundColor:
                      ctrl.mode() === "existing"
                        ? themeColor("segmented-selected-bg", tokens().surfaceElevated)
                        : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.xs,
                      fontWeight: WEIGHT.medium,
                      color:
                        ctrl.mode() === "existing"
                          ? themeColor("text-primary", tokens().textPrimary)
                          : themeColor("segmented-option-fg", tokens().textSecondary),
                    }}
                  >
                    {tr("newChat.addRemoteProject.tabExisting")}
                  </Text>
                </Button>
                <Button
                  testID="add-remote-tab-browse"
                  disabled={ctrl.busy()}
                  onPress={() => ctrl.enterBrowseMode()}
                  activeStyle={ctrl.busy() ? undefined : { opacity: 0.8 }}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["3"],
                    borderRadius: RADIUS.full,
                    backgroundColor:
                      ctrl.mode() === "browse"
                        ? themeColor("segmented-selected-bg", tokens().surfaceElevated)
                        : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT.xs,
                      fontWeight: WEIGHT.medium,
                      color:
                        ctrl.mode() === "browse"
                          ? themeColor("text-primary", tokens().textPrimary)
                          : themeColor("segmented-option-fg", tokens().textSecondary),
                    }}
                  >
                    {tr("newChat.addRemoteProject.tabBrowse")}
                  </Text>
                </Button>
              </View>

              {/* Tab Body */}
              <If
                when={ctrl.mode() === "existing"}
                else={<RemoteBrowseFoldersTab controller={ctrl} />}
              >
                <RemoteExistingProjectsTab controller={ctrl} />
              </If>
            </If>
          </View>

          {/* Footer with top divider */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: SPACE["2"],
              paddingHorizontal: SPACE["5"],
              paddingVertical: SPACE["3.5"],
              borderTopWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
            }}
          >
            <Button
              testID="add-remote-cancel-btn"
              disabled={ctrl.busy()}
              onPress={() => props.onOpenChange(false)}
              hoverStyle={{
                backgroundColor: themeColor("confirm-btn-secondary-hover", tokens().surfaceHover),
              }}
              activeStyle={{ opacity: 0.78 }}
              style={{
                height: 34,
                paddingHorizontal: SPACE["4"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("confirm-btn-secondary-border", tokens().borderDefault),
                backgroundColor: "transparent",
                alignItems: "center",
                justifyContent: "center",
                opacity: ctrl.busy() ? 0.5 : 1,
              }}
            >
              <Text
                style={{
                  fontSize: FONT["13"],
                  fontWeight: WEIGHT.medium,
                  color: themeColor("confirm-btn-secondary-text", tokens().textPrimary),
                }}
              >
                {tr("newChat.addRemoteProject.cancel")}
              </Text>
            </Button>
            <Button
              testID="add-remote-submit-btn"
              disabled={ctrl.busy() || !ctrl.selectedHostId() || !ctrl.path().trim()}
              onPress={() => void ctrl.handleConfirmAdd()}
              hoverStyle={{
                backgroundColor: themeColor("confirm-btn-primary-hover", tokens().accentHover),
              }}
              activeStyle={{ opacity: 0.8 }}
              style={{
                height: 34,
                paddingHorizontal: SPACE["4"],
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("confirm-btn-primary-bg", tokens().accentBg),
                opacity: ctrl.busy() || !ctrl.selectedHostId() || !ctrl.path().trim() ? 0.5 : 1,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: SPACE["1.5"],
              }}
            >
              <If when={ctrl.busy()}>
                <Spinner size={12} color={themeColor("confirm-btn-primary-text", tokens().accentFg)} />
              </If>
              <Text
                style={{
                  fontSize: FONT["13"],
                  fontWeight: WEIGHT.medium,
                  color: themeColor("confirm-btn-primary-text", tokens().accentFg),
                }}
              >
                {tr("newChat.addRemoteProject.add")}
              </Text>
            </Button>
          </View>
        </View>
      </View>
    </If>
  );
}
