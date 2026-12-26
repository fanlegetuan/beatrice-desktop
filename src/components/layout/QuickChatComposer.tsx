/**
 * [INPUT]:  `QuickChatController`, capabilities/model/reference-dir stores, `AtMentionPanel`,
 *           `ExtraDirsButton`, `PermissionSelector`, `AgentSelect`, `ModelSelector`.
 * [OUTPUT]: `QuickChatComposer` rendering the workspace/project selector pill popover, plan-mode
 *           indicator, attachment tray, multi-line `Hi Beatrice!` input, `+` menu, permission,
 *           engine/model controls, and circular send/stop button.
 * [POS]:    Bottom workspace selector & composer card for `QuickChatPopup` (`src/components/layout/QuickChatComposer.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { tr, trVars } from "../../i18n";
import {
  applyUnifiedSessionModelSelection,
  capabilitiesByEngine,
  connectionMode,
  filesEntries,
  listedSessions,
  openSettingsAt,
  pickAndImportLocalFolderAction,
  setSessionEffort,
  setSessionFastMode,
  setSessionModel,
} from "../../state/appStore";
import {
  addReferenceDirForWorkspace,
  addRemoteProjectModalOpen,
  pluginsByEngine,
  referenceDirsByWorkspace,
  removeReferenceDirForWorkspace,
} from "../../state/m3Store";
import { messageCount } from "../../state/messageStore";
import {
  createModelMemoryAccessors,
  getSessionFavoriteAnchor,
  setSessionFavoriteAnchor,
} from "../../state/modelPrefsStore";
import { sideChatBusy, sideChatDraft } from "../../state/rightSidebarExtrasStore";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { buildSessionDeepLink } from "../chat/inlineChipsModel";
import { AgentSelect } from "../new-chat/AgentSelect";
import { AttachmentTile } from "../new-chat/AttachmentTile";
import { AtMentionPanel } from "../new-chat/AtMentionPanel";
import { ExtraDirsButton } from "../new-chat/ExtraDirsButton";
import { ModelSelector } from "../new-chat/ModelSelector";
import { PermissionSelector } from "../new-chat/PermissionSelector";
import { PlanModeIndicator } from "../new-chat/PlanModeIndicator";
import { agentKindOfEngine, engineOfAgentKind } from "../new-chat/unifiedModelSelectionModel";
import { AppPopover, requestConfirm } from "../ui";
import { quickChatInputFocused } from "./quickChatControl";
import type { QuickChatController } from "./quickChatController";

const QUICK_MODEL_MEMORY = createModelMemoryAccessors();

export function QuickChatComposer(props: { ctrl: QuickChatController }) {
  const tokens = () => activeTheme().tokens;

  return (
    <View
      style={{
        paddingHorizontal: SPACE["4"],
        paddingTop: SPACE["2"],
        paddingBottom: SPACE["4"],
        gap: SPACE["2.5"],
        flexShrink: 0,
      }}
    >
      <If when={!props.ctrl.activeSelectedSession()}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <AppPopover
            testID="quick-chat-workspace-popover"
            open={props.ctrl.workspaceMenuOpen()}
            onOpenChange={({ open }) => props.ctrl.workspaceMenuOpen.set(open)}
            placement="top"
            align="start"
            offset={6}
            popupStyle={{
              width: 268,
              padding: SPACE["2.5"],
              borderRadius: RADIUS["2xl"],
              gap: SPACE["1.5"],
            }}
            trigger={
              <Button
                testID="quick-chat-workspace-trigger"
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 30,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Icon
                  name={props.ctrl.isDialogueWorkspace() ? "message-square" : "folder"}
                  size={13}
                  color={themeColor("text-secondary", tokens().textSecondary)}
                />
                <Text
                  style={{
                    fontSize: FONT["13"],
                    color: themeColor("text-primary", tokens().textPrimary),
                    maxWidth: 160,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {props.ctrl.isDialogueWorkspace()
                    ? tr("quickChat.dialogue")
                    : (props.ctrl.effectiveWorkspace()?.name ?? tr("quickChat.dialogue"))}
                </Text>
                <Icon name="chevron-down" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
              </Button>
            }
          >
            <View style={{ gap: SPACE["1"] }}>
              <Text
                style={{
                  fontSize: FONT["11"],
                  color: themeColor("text-tertiary", tokens().textTertiary),
                  paddingHorizontal: SPACE["2"],
                  paddingTop: SPACE["0.5"],
                }}
              >
                {tr("quickChat.dialogueOrSelectProject")}
              </Text>
              <Button
                testID="quick-chat-ws-dialogue"
                onPress={() => {
                  props.ctrl.selectedWorkspaceId.set("__dialogue__");
                  props.ctrl.workspaceMenuOpen.set(false);
                }}
                hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
                style={{
                  height: 34,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.lg,
                  backgroundColor: props.ctrl.isDialogueWorkspace()
                    ? themeColor("sidebar-item-active", tokens().sidebarItemActive)
                    : "transparent",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2"],
                }}
              >
                <Icon name="message-circle" size={15} color={themeColor("text-primary", tokens().textPrimary)} />
                <Text style={{ flex: 1, fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("quickChat.dialogue")}
                </Text>
                <If when={props.ctrl.isDialogueWorkspace()}>
                  <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                </If>
              </Button>

              <Text
                style={{
                  fontSize: FONT["11"],
                  color: themeColor("text-tertiary", tokens().textTertiary),
                  paddingHorizontal: SPACE["2"],
                  paddingTop: SPACE["1.5"],
                }}
              >
                {tr("quickChat.projectsLabel")}
              </Text>
              <If
                when={props.ctrl.projectWorkspaces().length > 0}
                else={
                  <Text
                    style={{
                      fontSize: FONT["13"],
                      color: themeColor("text-tertiary", tokens().textTertiary),
                      paddingHorizontal: SPACE["2"],
                      paddingVertical: SPACE["1.5"],
                    }}
                  >
                    {tr("quickChat.noProjects")}
                  </Text>
                }
              >
                <Each of={props.ctrl.projectWorkspaces()} key={(ws) => ws.id}>
                  {(ws) => {
                    const active = () => !props.ctrl.isDialogueWorkspace() && props.ctrl.effectiveWorkspace()?.id === ws().id;
                    return (
                      <Button
                        testID={`quick-chat-ws-${ws().id}`}
                        onPress={() => {
                          props.ctrl.selectedWorkspaceId.set(ws().id);
                          props.ctrl.workspaceMenuOpen.set(false);
                        }}
                        hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
                        style={{
                          height: 34,
                          paddingHorizontal: SPACE["2"],
                          borderRadius: RADIUS.lg,
                          backgroundColor: active()
                            ? themeColor("sidebar-item-active", tokens().sidebarItemActive)
                            : "transparent",
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE["2"],
                        }}
                      >
                        <Icon
                          name={ws().kind === "ssh" ? "cloud" : "folder"}
                          size={15}
                          color={themeColor("text-secondary", tokens().textSecondary)}
                        />
                        <Text
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontSize: FONT.sm,
                            color: themeColor("text-primary", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {ws().name}
                        </Text>
                        <If when={active()}>
                          <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                        </If>
                      </Button>
                    );
                  }}
                </Each>
              </If>

              <View
                style={{
                  height: 1,
                  marginVertical: SPACE["1"],
                  backgroundColor: themeColor("border-default", tokens().borderSubtle),
                }}
              />

              <Button
                testID="quick-chat-ws-open-folder"
                onPress={() => {
                  props.ctrl.workspaceMenuOpen.set(false);
                  void pickAndImportLocalFolderAction();
                }}
                hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
                style={{
                  height: 34,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.lg,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2"],
                }}
              >
                <Icon name="folder" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("quickChat.chooseProjectFolder")}
                </Text>
              </Button>

              <Button
                testID="quick-chat-ws-add-remote"
                onPress={() => {
                  props.ctrl.workspaceMenuOpen.set(false);
                  addRemoteProjectModalOpen.set(true);
                }}
                hoverStyle={{ backgroundColor: themeColor("sidebar-item-hover", tokens().surfaceHover) }}
                style={{
                  height: 34,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.lg,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["2"],
                }}
              >
                <Icon name="cloud" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ fontSize: FONT.sm, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("quickChat.addRemoteProject")}
                </Text>
              </Button>
            </View>
          </AppPopover>
        </View>
      </If>

      <If when={props.ctrl.effectivePlanMode()}>
        <PlanModeIndicator
          testID="quick-chat-plan-indicator"
          disabled={props.ctrl.isSelectedStreaming()}
          onExit={props.ctrl.handleExitQuickPlanMode}
        />
      </If>

      {/* Rounded multi-line Hi Beatrice! composer card */}
      <View
        style={{
          borderRadius: RADIUS["2xl"],
          borderWidth: 1,
          borderColor: themeColor("chat-input-border", tokens().chatInputBorder),
          backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
          paddingHorizontal: SPACE["3.5"],
          paddingTop: SPACE["2.5"],
          paddingBottom: SPACE["2.5"],
          gap: SPACE["2"],
        }}
      >
        <If when={props.ctrl.quickAttachments().length > 0}>
          <View testID="quick-chat-attachments-tray" style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"], paddingTop: 6 }}>
            <Each of={props.ctrl.quickAttachments()} key={(a) => a.id}>
              {(att) => (
                <AttachmentTile
                  testID={`quick-chat-att-${att().id}`}
                  file={att()}
                  folder={props.ctrl.effectiveWorkspace()?.rootUri}
                  onRemove={() => props.ctrl.quickAttachments.set(props.ctrl.quickAttachments().filter((x) => x.id !== att().id))}
                  onDraw={(file) => props.ctrl.quickAttachments.update((list) => list.map((x) => (x.id === file.id ? file : x)))}
                />
              )}
            </Each>
          </View>
        </If>
        <Input
          autoCorrect={false}
          ref={(el) => {
            props.ctrl.setInputRef(el);
          }}
          testID="quick-chat-input"
          autoFocus
          value={sideChatDraft()}
          multiline
          submitBehavior="submit"
          placeholder={trVars("quickChat.placeholder", { appTitle: tr("app.title") })}
          onFocus={() => quickChatInputFocused.set(true)}
          onBlur={() => quickChatInputFocused.set(false)}
          onChange={({ value }) => sideChatDraft.set(value)}
          onCompositionChange={({ composing: active }) => props.ctrl.composing.set(active)}
          onContentSizeChange={({ size }) => {
            const next = Math.max(60, Math.min(136, Math.ceil(size.height) + 12));
            if (next !== props.ctrl.inputHeight()) props.ctrl.inputHeight.set(next);
          }}
          onSubmit={() => {
            if (!props.ctrl.composing()) void props.ctrl.handleSend();
          }}
          style={{
            height: props.ctrl.inputHeight(),
            backgroundColor: "transparent",
            borderWidth: 0,
            paddingHorizontal: 0,
            paddingVertical: SPACE["0.5"],
            fontSize: FONT.sm,
            lineHeight: 20,
            color: themeColor("chat-input-text", tokens().textPrimary),
            placeholderColor: themeColor("chat-input-placeholder", tokens().textTertiary),
            caretColor: themeColor("caret-accent", tokens().accentBg),
          }}
        />

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["1.5"],
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], flexShrink: 0 }}>
            <ExtraDirsButton
              testID="quick-chat-plus-btn"
              popupWidth={380}
              visualVariant="default"
              disabled={props.ctrl.isSelectedStreaming}
              extraDirsCount={() => {
                const root = props.ctrl.effectiveWorkspace()?.rootUri ?? "";
                return root ? (referenceDirsByWorkspace()[root]?.length ?? 0) : 0;
              }}
              hasReferenceDirs={props.ctrl.canEditExtraDirs}
              open={props.ctrl.plusMenuOpen}
              onOpenChange={(next) => {
                props.ctrl.plusMenuOpen.set(next);
                if (!next) {
                  props.ctrl.plusQuery.set("");
                  props.ctrl.focusQuickInput();
                }
              }}
              panel={
                <AtMentionPanel
                  embedded
                  maxHeight={240}
                  query={props.ctrl.plusQuery}
                  onQueryChange={(q) => props.ctrl.plusQuery.set(q)}
                  files={filesEntries}
                  plugins={() => pluginsByEngine()[props.ctrl.effectiveEngine()] ?? []}
                  sessions={listedSessions}
                  activeSessionId={props.ctrl.selectedSessionId}
                  workingDir={() => props.ctrl.effectiveWorkspace()?.rootUri ?? ""}
                  quickActions={props.ctrl.plusQuickActions}
                  referenceDirs={() => {
                    const root = props.ctrl.effectiveWorkspace()?.rootUri ?? "";
                    return root ? (referenceDirsByWorkspace()[root] ?? []) : [];
                  }}
                  onAddReferenceDir={
                    props.ctrl.canEditExtraDirs()
                      ? (dirPath) => {
                          const root = props.ctrl.effectiveWorkspace()?.rootUri ?? "";
                          if (root) addReferenceDirForWorkspace(root, dirPath);
                        }
                      : undefined
                  }
                  onRemoveReferenceDir={
                    props.ctrl.canEditExtraDirs()
                      ? (dirPath) => {
                          const root = props.ctrl.effectiveWorkspace()?.rootUri ?? "";
                          if (root) removeReferenceDirForWorkspace(root, dirPath);
                        }
                      : undefined
                  }
                  onAttachFiles={() => {
                    props.ctrl.closePlusMenu(false);
                    void props.ctrl.handleAttachQuickFiles();
                  }}
                  onSelectFile={(relPath) => {
                    props.ctrl.closePlusMenu(true);
                    props.ctrl.appendDraftToken(`@${relPath.replace(/\/+$/, "")}`);
                  }}
                  onSelectSession={({ sessionId, title }) => {
                    props.ctrl.closePlusMenu(true);
                    props.ctrl.appendDraftToken(`[${title || sessionId}](${buildSessionDeepLink(sessionId)})`);
                  }}
                  onSelectPlugin={(pluginName) => {
                    props.ctrl.closePlusMenu(true);
                    props.ctrl.appendDraftToken(`/${pluginName.replace(/^\/+/, "")}`);
                  }}
                  onClose={() => props.ctrl.closePlusMenu(true)}
                />
              }
            />

            <PermissionSelector
              testID="quick-chat-perm-toggle"
              engine={props.ctrl.effectiveEngine()}
              capabilityModes={capabilitiesByEngine()[props.ctrl.effectiveEngine()]?.permissionModes}
              permissionMode={props.ctrl.effectivePermissionMode()}
              iconOnly
              visualVariant="default"
              disabled={props.ctrl.isSelectedStreaming()}
              onPermissionModeChange={props.ctrl.handleQuickPermissionChange}
            />
          </View>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
              flexShrink: 1,
              minWidth: 0,
            }}
          >
            <If when={!props.ctrl.activeSelectedSession()}>
              <AgentSelect
                testID="quick-chat-engine-select"
                value={engineOfAgentKind(props.ctrl.effectiveEngine())}
                iconOnly
                visualVariant="create-agent"
                side="top"
                disabled={props.ctrl.isSelectedStreaming()}
                onChange={(vendor) => {
                  const nextEng = agentKindOfEngine(vendor);
                  props.ctrl.quickEngine.set(nextEng);
                  props.ctrl.quickModel.set(null);
                  props.ctrl.quickEffort.set(null);
                  props.ctrl.quickFastMode.set(null);
                  if (
                    nextEng === "codex" &&
                    (props.ctrl.effectivePermissionMode() === "acceptEdits" ||
                      props.ctrl.effectivePermissionMode() === "plan")
                  ) {
                    props.ctrl.quickPermissionMode.set("default");
                  }
                }}
              />
            </If>

            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <ModelSelector
                testID="quick-chat-model-trigger"
                unifiedPanel={false}
                scope={props.ctrl.activeSelectedSession() ? "session" : "draft"}
                capabilitiesByEngine={capabilitiesByEngine()}
                engine={props.ctrl.effectiveEngine()}
                modelId={props.ctrl.chosenModel()}
                effort={props.ctrl.effectiveEffort()}
                fastMode={props.ctrl.effectiveFastMode()}
                compactToolbar
                ultraCompactToolbar={!props.ctrl.expanded()}
                popoverSide="top"
                disabled={props.ctrl.isSelectedStreaming()}
                modelMemory={QUICK_MODEL_MEMORY}
                selectedFavoriteUid={getSessionFavoriteAnchor(props.ctrl.activeSelectedSession()?.id)}
                onSessionFavoriteAnchorChange={(uid) => {
                  const s = props.ctrl.activeSelectedSession();
                  if (s) setSessionFavoriteAnchor(s.id, uid);
                }}
                onModelChange={(m) => {
                  const s = props.ctrl.activeSelectedSession();
                  if (s) setSessionModel(m, s.id);
                  else props.ctrl.quickModel.set(m);
                }}
                onEffortChange={(eff) => {
                  const s = props.ctrl.activeSelectedSession();
                  if (s) setSessionEffort(eff, s.id);
                  else props.ctrl.quickEffort.set(eff);
                }}
                onFastModeChange={(enabled) => {
                  const s = props.ctrl.activeSelectedSession();
                  if (s) setSessionFastMode(enabled, s.id);
                  else props.ctrl.quickFastMode.set(enabled);
                }}
                onNavigateToProviders={
                  connectionMode() === "real" ? undefined : () => openSettingsAt("providers")
                }
                agentIdentity={
                  props.ctrl.activeSelectedSession()
                    ? {
                        vendorKey: engineOfAgentKind(props.ctrl.effectiveEngine()),
                        state: "current",
                      }
                    : undefined
                }
                agentSwitch={
                  props.ctrl.activeSelectedSession()
                    ? {
                        currentVendor: engineOfAgentKind(props.ctrl.effectiveEngine()),
                        confirmBrowseSwitch: async (targetVendor) => {
                          const s = props.ctrl.activeSelectedSession();
                          if (!s || messageCount(s.id) === 0) return true;
                          const targetLabel =
                            targetVendor === "codex" ? "Codex" : "Claude Code";
                          return requestConfirm({
                            testID: "quick-chat-cross-engine-confirm",
                            title: trVars("newChat.modelSelector.agentSwitch.confirmTitle", {
                              agent: targetLabel,
                            }),
                            description: trVars(
                              "newChat.modelSelector.agentSwitch.confirmDesc",
                              { agent: targetLabel },
                            ),
                            confirmLabel: tr(
                              "newChat.modelSelector.agentSwitch.confirmAction",
                            ),
                            cancelLabel: tr("common.cancel"),
                          });
                        },
                        onSwitch: (args) => {
                          const s = props.ctrl.activeSelectedSession();
                          if (!s) return;
                          applyUnifiedSessionModelSelection({
                            sessionId: s.id,
                            engine: args.targetAgent,
                            model: args.modelId,
                            effort: args.effort === "" ? null : args.effort,
                          });
                        },
                      }
                    : undefined
                }
              />
            </View>

            <Button
              testID="quick-chat-send-btn"
              disabled={!props.ctrl.isSelectedStreaming() && (sideChatBusy() || (!sideChatDraft().trim() && props.ctrl.quickAttachments().length === 0))}
              accessibilityLabel={props.ctrl.isSelectedStreaming() ? tr("solo.stop") : tr("solo.send")}
              onPress={() => void props.ctrl.handleSend()}
              hoverStyle={{ opacity: 0.9 }}
              style={{
                width: 30,
                height: 30,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("accent-cta-bg", tokens().accentBg),
                opacity:
                  !props.ctrl.isSelectedStreaming() && (sideChatBusy() || (!sideChatDraft().trim() && props.ctrl.quickAttachments().length === 0))
                    ? 0.4
                    : 1,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Icon
                name={props.ctrl.isSelectedStreaming() ? "square" : sideChatBusy() ? "loader-circle" : "send"}
                size={13}
                color={themeColor("accent-pure-cta-fg", tokens().accentFg)}
              />
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
}
