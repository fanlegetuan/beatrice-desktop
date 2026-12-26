/**
 * [INPUT]:  A single `SoloWorkspaceItem` getter, filtered child sessions getter, hover/menu/rename
 *           signals, and workspace action callbacks from `SoloSidebarContent.tsx`.
 * [OUTPUT]: `SoloSidebarWorkspaceGroup` rendering the workspace header row (inline rename, SSH hover
 *           tooltip, hover-only collapse/new-session/more-menu actions, right-click `AppContextMenu`)
 *           and its collapsible indented child session rows.
 * [POS]:    Single workspace group view extracted from `SoloSidebarContent.tsx`.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, type JSX, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppContextMenu, AppMenu, AppMenuItem, AppMenuSeparator, beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { parseSshProjectWorkingDir } from "../../protocol/awbProfile";
import {
  activeWorkspaceId,
  collapsedWorkspaceIds,
  createSoloSessionInWorkspace,
  selectWorkspace,
  sidebarSearchQuery,
  sshHosts,
  toggleWorkspaceCollapsed,
} from "../../state/appStore";
import { showArchivedSessions, soloView } from "../../state/m3Store";
import {
  MAX_PROJECT_ALIAS_LENGTH,
  getProjectDisplayName,
  isWorkspacePinned,
  resolveProjectIconName,
  setProjectAppearance,
  togglePinWorkspace,
} from "../../state/projectPrefsStore";
import { sidebarSearchProjectSelection } from "../../state/sidebarSearchStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloSessionItem, SoloWorkspaceItem } from "../../transport/types";

function buildSshHoverTooltip(ws: SoloWorkspaceItem): string | undefined {
  if (ws.kind !== "ssh") return undefined;
  const parsed = parseSshProjectWorkingDir(ws.rootUri);
  if (!parsed) return ws.rootUri;
  const hostInfo = sshHosts().find((h) => h.id === parsed.host || h.host === parsed.host);
  const hostStr = hostInfo
    ? `${hostInfo.user}@${hostInfo.host}${hostInfo.port && hostInfo.port !== 22 ? `:${hostInfo.port}` : ""}`
    : parsed.host;
  return `${getProjectDisplayName(ws)}\n${hostStr}\n${parsed.dir}`;
}

export function SoloSidebarWorkspaceGroup(props: {
  ws: () => SoloWorkspaceItem;
  searching: () => boolean;
  childSessions: () => SoloSessionItem[];
  hoveredWorkspaceId: Signal<string | null>;
  openWsMenuId: Signal<string | null>;
  renamingWsId: Signal<string | null>;
  renameWsDraft: Signal<string>;
  onOpenAppearance: (ws: SoloWorkspaceItem) => void;
  onRequestDeleteOrRemove: (ws: SoloWorkspaceItem) => void;
  onBulkArchive: (ws: SoloWorkspaceItem) => void;
  renderSessionRow: (sess: () => SoloSessionItem, indented: boolean) => JSX.Element;
}) {
  const tokens = () => activeTheme().tokens;
  const isCollapsed = () => !props.searching() && Boolean(collapsedWorkspaceIds()[props.ws().id]);
  const isWsHovered = () =>
    props.hoveredWorkspaceId() === props.ws().id || props.openWsMenuId() === props.ws().id;
  const isDefaultWs = () => props.ws().rootUri === "awb://default";
  const isPinnedWs = () => isWorkspacePinned(props.ws().id);
  const listMuted = () => themeColor("sidebar-list-muted", tokens().textTertiary);
  const itemHover = () => themeColor("sidebar-item-hover", tokens().sidebarItemHover);
  const sshTip = () => buildSshHoverTooltip(props.ws());

  function renderWorkspaceMenuItems(prefix: string, close: () => void) {
    const defaultWs = isDefaultWs();
    const pinnedWs = isPinnedWs();
    return (
      <>
        <If when={!defaultWs}>
          <AppMenuItem
            testID={`${prefix}-rename-${props.ws().id}`}
            icon="pencil"
            label={tr("solo.project.menu.rename")}
            onSelect={() => {
              close();
              props.renameWsDraft.set(getProjectDisplayName(props.ws()));
              props.renamingWsId.set(props.ws().id);
            }}
          />
          <AppMenuItem
            testID={`${prefix}-appearance-${props.ws().id}`}
            icon="palette"
            label={tr("solo.project.menu.appearance")}
            onSelect={() => {
              close();
              props.onOpenAppearance(props.ws());
            }}
          />
          <AppMenuItem
            testID={`${prefix}-pin-${props.ws().id}`}
            icon="pin"
            label={pinnedWs ? tr("solo.project.menu.unpin") : tr("solo.project.menu.pin")}
            onSelect={() => {
              close();
              togglePinWorkspace(props.ws().id);
            }}
          />
          <AppMenuSeparator />
        </If>

        <AppMenuItem
          testID={`${prefix}-search-${props.ws().id}`}
          icon="search"
          label={tr("solo.project.menu.search")}
          onSelect={() => {
            close();
            sidebarSearchProjectSelection.set([props.ws().id]);
            if (!sidebarSearchQuery().trim()) sidebarSearchQuery.set(" ");
          }}
        />

        <If when={!defaultWs}>
          <AppMenuItem
            testID={`${prefix}-files-${props.ws().id}`}
            icon="folder-open"
            label={tr("solo.project.menu.showFiles")}
            onSelect={() => {
              close();
              selectWorkspace(props.ws().id);
              soloView.set("workdir-browse");
            }}
          />
        </If>

        <AppMenuSeparator />

        <AppMenuItem
          testID={`${prefix}-archive-all-${props.ws().id}`}
          icon="archive"
          label={
            showArchivedSessions()
              ? tr("solo.project.menu.unarchiveAll")
              : tr("solo.project.menu.archiveAll")
          }
          onSelect={() => {
            close();
            props.onBulkArchive(props.ws());
          }}
        />

        <If when={!defaultWs}>
          <AppMenuItem
            testID={prefix === "solo-ws-menu" ? `solo-ws-delete-${props.ws().id}` : `${prefix}-delete-${props.ws().id}`}
            icon="trash-2"
            destructive
            label={
              props.ws().kind === "ssh"
                ? tr("solo.project.menu.removeSsh")
                : tr("solo.project.menu.deleteAwb")
            }
            onSelect={() => {
              close();
              props.onRequestDeleteOrRemove(props.ws());
            }}
          />
        </If>
      </>
    );
  }

  const wsHeaderRow = (
    <View
      onMouseEnter={() => props.hoveredWorkspaceId.set(props.ws().id)}
      onMouseLeave={() => {
        if (props.hoveredWorkspaceId() === props.ws().id) props.hoveredWorkspaceId.set(null);
      }}
      style={{
        position: "relative",
        height: 32,
        borderRadius: RADIUS.full,
        paddingLeft: SPACE["3"],
        paddingRight: SPACE["2"],
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1.5"],
        backgroundColor: isWsHovered() ? itemHover() : "transparent",
      }}
    >
      <If
        when={props.renamingWsId() === props.ws().id}
        else={
          <Button
            testID={`solo-ws-${props.ws().id}`}
            tooltip={sshTip() ? beatriceTooltip(sshTip()!) : undefined}
            onPress={() => {
              if (activeWorkspaceId() === props.ws().id) {
                toggleWorkspaceCollapsed(props.ws().id);
              } else {
                selectWorkspace(props.ws().id);
                if (isCollapsed()) toggleWorkspaceCollapsed(props.ws().id);
              }
            }}
            style={{
              flex: 1,
              minWidth: 0,
              height: 30,
              paddingRight: isWsHovered() ? 68 : 0,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["2.5"],
            }}
          >
            <Icon
              name={resolveProjectIconName(props.ws(), isCollapsed(), props.childSessions().length > 0)}
              size={15}
              color={listMuted()}
            />
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: FONT.sm,
                fontWeight: WEIGHT.normal,
                color: listMuted(),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {isDefaultWs()
                ? tr("newChat.folderPicker.dialogue")
                : getProjectDisplayName(props.ws())}
            </Text>
            <If when={isPinnedWs() && !isWsHovered()}>
              <Icon name="pin" size={11} color={listMuted()} />
            </If>
          </Button>
        }
      >
        <View
          onKeyDown={(e) => {
            if (e.key === "Escape") props.renamingWsId.set(null);
          }}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}
        >
          <Input
            autoCorrect={false}
            testID={`solo-ws-rename-input-${props.ws().id}`}
            value={props.renameWsDraft()}
            onChange={({ value }) => props.renameWsDraft.set(value.slice(0, MAX_PROJECT_ALIAS_LENGTH))}
            onSubmit={() => {
              setProjectAppearance(props.ws().id, { alias: props.renameWsDraft().trim() });
              props.renamingWsId.set(null);
            }}
            onBlur={() => {
              setProjectAppearance(props.ws().id, { alias: props.renameWsDraft().trim() });
              props.renamingWsId.set(null);
            }}
            style={{
              flex: 1,
              height: 24,
              paddingHorizontal: SPACE["2"],
              borderRadius: RADIUS.sm,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              fontSize: FONT.xs,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          />
        </View>
      </If>

      {/* Hover-only right-edge actions so resting folder rows match Electron cleanly */}
      <If when={props.renamingWsId() !== props.ws().id}>
        <View
          style={{
            position: "absolute",
            right: SPACE["1.5"],
            top: 2,
            bottom: 2,
            backgroundColor: "transparent",
            flexDirection: "row",
            alignItems: "center",
            gap: 2,
            opacity: isWsHovered() ? 1 : 0,
            pointerEvents: isWsHovered() ? "auto" : "none",
          }}
        >
          <Button
            testID={`solo-ws-toggle-${props.ws().id}`}
            onPress={() => toggleWorkspaceCollapsed(props.ws().id)}
            style={{
              width: 20,
              height: 22,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={isCollapsed() ? "chevron-right" : "chevron-down"}
              size={13}
              color={listMuted()}
            />
          </Button>

          <Button
            testID={`solo-ws-new-session-${props.ws().id}`}
            tooltip={beatriceTooltip(tr("sidebar.rail.newInDirectory"))}
            onPress={() => createSoloSessionInWorkspace(props.ws().id)}
            hoverStyle={{ backgroundColor: itemHover() }}
            style={{
              width: 22,
              height: 22,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="square-pen" size={13} color={listMuted()} />
          </Button>

          <AppMenu
            testID={`solo-ws-menu-popover-${props.ws().id}`}
            open={props.openWsMenuId() === props.ws().id}
            onOpenChange={({ open }) => props.openWsMenuId.set(open ? props.ws().id : null)}
            placement="bottom"
            align="end"
            popupStyle={{ minWidth: 184, maxWidth: 240 }}
            trigger={
              <Button
                testID={`solo-ws-menu-${props.ws().id}`}
                accessibilityLabel={tr("team.detail.more")}
                hoverStyle={{ backgroundColor: itemHover() }}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: RADIUS.full,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="more-vertical" size={12} color={listMuted()} />
              </Button>
            }
          >
            {renderWorkspaceMenuItems("solo-ws-menu", () => props.openWsMenuId.set(null))}
          </AppMenu>
        </View>
      </If>
    </View>
  );

  return (
    <View style={{ gap: SPACE["0.5"] }}>
      <AppContextMenu
        testID={`solo-ws-ctx-${props.ws().id}`}
        disabled={props.renamingWsId() === props.ws().id}
        row={wsHeaderRow}
      >
        {renderWorkspaceMenuItems("solo-ws-ctx", () => {})}
      </AppContextMenu>

      <If when={!isCollapsed() && props.childSessions().length > 0}>
        <View style={{ gap: SPACE["0.5"] }}>
          <Each of={props.childSessions()} key={(sess) => sess.id}>
            {(sess) => props.renderSessionRow(sess, true)}
          </Each>
        </View>
      </If>
    </View>
  );
}
