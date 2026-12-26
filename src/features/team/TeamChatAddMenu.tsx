/**
 * [INPUT]:  `spaceProjects()` catalog, selected `projectId`, `attaching` / `disabled` flags,
 *           and callbacks `onAttachFiles()` / `onSelectProject(projectId)`.
 * [OUTPUT]: Upstream-exact Team Chat composer `+` menu (`TeamChatAddMenu`, matching Electron
 *           `ChatComposer.tsx:397-441` — Row 1: `附件`, Row 2: `项目上下文 >` cascading into a
 *           searchable right-hand submenu with `搜索...`, `不挂项目 ✓`, and space projects) plus
 *           the removable `TeamChatProjectChip` badge.
 * [POS]:    Shared by `TeamChatWindowPanels.tsx` (Floating & Docked) and `EmployeeChatView.tsx`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { Scroll, Text, View, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppPopover, beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { spaceProjects } from "../../state/teamStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { matchesText } from "../../utils/pinyin";

export function TeamChatAddMenu(props: {
  triggerTestID: string;
  pickerTestID?: string;
  projectOptTestIDPrefix?: string;
  selectedProjectId: () => string | null;
  disabled?: () => boolean;
  attaching?: () => boolean;
  placement?: "top" | "bottom";
  triggerSize?: number;
  onBeforeOpen?: () => void;
  onAttachFiles: () => void;
  onSelectProject: (projectId: string | null) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const open = signal(false);
  const projectSubmenuOpen = signal(false);
  const projectQuery = signal("");

  const isDisabled = () => Boolean(props.disabled?.());
  const isAttaching = () => Boolean(props.attaching?.());
  const triggerSize = () => props.triggerSize ?? 28;
  const optPrefix = () => props.projectOptTestIDPrefix ?? `${props.triggerTestID}-project-opt`;

  const filteredProjects = () => {
    const q = projectQuery().trim().toLowerCase();
    const list = spaceProjects();
    if (!q) return list;
    return list.filter((p) => matchesText(p.name, q));
  };

  function closeAll(): void {
    open.set(false);
    projectSubmenuOpen.set(false);
    projectQuery.set("");
  }

  return (
    <AppPopover
      open={open()}
      onOpenChange={({ open: next }) => {
        if (next) {
          props.onBeforeOpen?.();
          open.set(true);
        } else {
          closeAll();
        }
      }}
      placement={props.placement ?? "bottom"}
      align="start"
      popupStyle={{
        padding: 0,
        borderWidth: 0,
        backgroundColor: "transparent",
        boxShadow: "none",
      }}
      trigger={
        <Button
          testID={props.triggerTestID}
          disabled={isDisabled()}
          accessibilityLabel={tr("team.chat.input.add")}
          tooltip={beatriceTooltip(tr("team.chat.input.add"), undefined, "top")}
          hoverStyle={{
            backgroundColor: themeColor("composer-pill-bg", tokens().surfaceHover),
            borderColor: themeColor("border-default", tokens().borderDefault),
          }}
          style={{
            width: triggerSize(),
            height: triggerSize(),
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: open()
              ? themeColor("border-default", tokens().borderDefault)
              : "transparent",
            backgroundColor: open()
              ? themeColor("composer-pill-bg", tokens().surfaceHover)
              : "transparent",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            opacity: isDisabled() ? 0.45 : 1,
          }}
        >
          <Icon name="plus" size={15} color={themeColor("composer-pill-icon", tokens().textSecondary)} />
        </Button>
      }
    >
      <View
        testID={props.pickerTestID ?? `${props.triggerTestID}-menu`}
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: SPACE["1"],
        }}
      >
        {/* Level 1 Menu: Attachments + Project Context > */}
        <View
          style={{
            width: 196,
            padding: SPACE["1.5"],
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            boxShadow: themeShadow("menu"),
            gap: 2,
          }}
        >
          <Button
            testID={`${props.triggerTestID}-attach-opt`}
            disabled={isAttaching()}
            onMouseEnter={() => projectSubmenuOpen.set(false)}
            onPress={() => {
              closeAll();
              props.onAttachFiles();
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
              opacity: isAttaching() ? 0.5 : 1,
            }}
          >
            <Icon name="paperclip" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text
              style={{
                flex: 1,
                fontSize: FONT["13"],
                color: themeColor("text-primary", tokens().textPrimary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {isAttaching() ? tr("team.chat.input.uploading") : tr("team.chat.input.attach")}
            </Text>
          </Button>

          <Button
            testID={`${props.triggerTestID}-project-sub-trigger`}
            onMouseEnter={() => projectSubmenuOpen.set(true)}
            onPress={() => projectSubmenuOpen.set(!projectSubmenuOpen())}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 32,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.md,
              backgroundColor: projectSubmenuOpen()
                ? themeColor("surface-hover", tokens().surfaceHover)
                : "transparent",
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2"],
            }}
          >
            <Icon name="folder-kanban" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text
              style={{
                flex: 1,
                fontSize: FONT["13"],
                color: themeColor("text-primary", tokens().textPrimary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {tr("team.chat.project.label")}
            </Text>
            <Icon name="chevron-right" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
          </Button>
        </View>

        {/* Level 2 Submenu: Search + No Project + Space Projects (aligned beside Row 2) */}
        <If when={projectSubmenuOpen()}>
          <View
            testID={`${props.triggerTestID}-project-submenu`}
            style={{
              width: 224,
              marginTop: 28,
              padding: SPACE["1.5"],
              borderRadius: RADIUS.xl,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              boxShadow: themeShadow("menu"),
              gap: SPACE["1.5"],
            }}
          >
            <Input
              autoCorrect={false}
              testID={`${props.triggerTestID}-project-search`}
              value={projectQuery()}
              placeholder={tr("team.chat.project.searchPlaceholder")}
              onChange={({ value }) => projectQuery.set(value)}
              style={{
                height: 30,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
                fontSize: FONT.xs,
                color: themeColor("text-primary", tokens().textPrimary),
                placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                caretColor: themeColor("caret-accent", tokens().accentBg),
              }}
            />

            <Scroll style={{ maxHeight: 210 }}>
              <View style={{ gap: 2 }}>
                <If when={!projectQuery().trim()}>
                  <Button
                    testID={`${optPrefix()}-none`}
                    onPress={() => {
                      closeAll();
                      props.onSelectProject(null);
                    }}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      minHeight: 30,
                      paddingHorizontal: SPACE["2"],
                      paddingVertical: SPACE["1"],
                      borderRadius: RADIUS.md,
                      backgroundColor: !props.selectedProjectId()
                        ? themeColor("surface-chip", tokens().surfaceChip)
                        : "transparent",
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: SPACE["2"],
                    }}
                  >
                    <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.chat.project.none")}
                    </Text>
                    <If when={!props.selectedProjectId()}>
                      <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                    </If>
                  </Button>
                </If>

                <Each of={filteredProjects()} key={(p) => p.id}>
                  {(proj) => {
                    const selected = () => props.selectedProjectId() === proj().id;
                    return (
                      <Button
                        testID={`${optPrefix()}-${proj().id}`}
                        onPress={() => {
                          closeAll();
                          props.onSelectProject(proj().id);
                        }}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{
                          minHeight: 30,
                          paddingHorizontal: SPACE["2"],
                          paddingVertical: SPACE["1"],
                          borderRadius: RADIUS.md,
                          backgroundColor: selected()
                            ? themeColor("surface-chip", tokens().surfaceChip)
                            : "transparent",
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: SPACE["2"],
                        }}
                      >
                        <Text
                          style={{
                            flex: 1,
                            fontSize: FONT["13"],
                            color: themeColor("text-primary", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {proj().name}
                        </Text>
                        <If when={selected()}>
                          <Icon name="check" size={13} color={themeColor("text-primary", tokens().textPrimary)} />
                        </If>
                      </Button>
                    );
                  }}
                </Each>

                <If when={Boolean(projectQuery().trim()) && filteredProjects().length === 0}>
                  <Text
                    style={{
                      paddingHorizontal: SPACE["2"],
                      paddingVertical: SPACE["2"],
                      fontSize: FONT.xs,
                      color: themeColor("text-tertiary", tokens().textTertiary),
                    }}
                  >
                    {tr("team.chat.project.noMatch")}
                  </Text>
                </If>
              </View>
            </Scroll>
          </View>
        </If>
      </View>
    </AppPopover>
  );
}

/** Removable Project Context chip rendered beside the employee switcher in Team Chat composers. */
export function TeamChatProjectChip(props: {
  testID?: string;
  projectName: string;
  removable?: boolean;
  onRemove: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID={props.testID ?? "team-chat-active-project-chip"}
      style={{
        height: 26,
        maxWidth: 180,
        paddingLeft: SPACE["2"],
        paddingRight: SPACE["1"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: themeColor("chat-input-chip-border", tokens().borderDefault),
        backgroundColor: themeColor("chat-input-chip-bg", tokens().surfaceChip),
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1"],
        flexShrink: 1,
      }}
    >
      <Icon name="folder-kanban" size={12} color={themeColor("chat-input-chip-icon", tokens().textSecondary)} />
      <Text
        style={{
          fontSize: FONT.xs,
          fontWeight: WEIGHT.normal,
          color: themeColor("chat-input-chip-text", tokens().textPrimary),
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.projectName}
      </Text>
      <If when={props.removable !== false}>
        <Button
          accessibilityLabel={tr("team.chat.input.removeProject")}
          onPress={props.onRemove}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ width: 16, height: 16, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="x" size={11} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
      </If>
    </View>
  );
}
