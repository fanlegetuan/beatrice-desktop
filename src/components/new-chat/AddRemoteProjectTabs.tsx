/**
 * [INPUT]:  `AddRemoteProjectController`.
 * [OUTPUT]: `RemoteBrowseFoldersTab` (path input + parent/refresh + lazy subdirectory list) and
 *           `RemoteExistingProjectsTab` (saved SSH project picker + empty CTA).
 * [POS]:    `src/components/new-chat/`, tab subcomponents for `AddRemoteProjectDialog.tsx`.
 */
import { Scroll, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon } from "../Icon";
import { Spinner } from "../Spinner";
import type { AddRemoteProjectController } from "./addRemoteProjectController";

/** Browse Folders tab: parent/path/refresh bar + scrollable SSH subdirectory list. */
export function RemoteBrowseFoldersTab(props: { controller: AddRemoteProjectController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <View style={{ gap: SPACE["2.5"] }}>
      {/* Path bar: Parent + Path Input + Refresh */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
        <Button
          testID="add-remote-parent-btn"
          disabled={ctrl.busy() || ctrl.loadingList() || !ctrl.parent()}
          accessibilityLabel={tr("newChat.addRemoteProject.parent")}
          onPress={() => {
            const p = ctrl.parent();
            if (p && !ctrl.busy()) void ctrl.refreshList(ctrl.selectedHostId(), p);
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          activeStyle={{ opacity: 0.78 }}
          style={{
            width: SPACE["8"],
            height: SPACE["8"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("settings-input-border", tokens().borderDefault),
            alignItems: "center",
            justifyContent: "center",
            opacity: ctrl.busy() || ctrl.loadingList() || !ctrl.parent() ? 0.45 : 1,
          }}
        >
          <Icon name="chevron-left" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
        </Button>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            height: SPACE["8"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("settings-input-border", tokens().borderDefault),
            backgroundColor: themeColor("settings-input-bg", tokens().surfaceCard),
            paddingHorizontal: SPACE["3"],
            justifyContent: "center",
            opacity: ctrl.busy() ? 0.6 : 1,
          }}
        >
          <Input
            autoCorrect={false}
            testID="add-remote-path-input"
            disabled={ctrl.busy()}
            value={ctrl.path()}
            placeholder="/srv/project"
            onChange={({ value }) => {
              if (!ctrl.busy()) ctrl.path.set(value);
            }}
            onCompositionChange={({ composing }) => ctrl.imeComposing.set(composing)}
            onSubmit={() => {
              if (ctrl.imeComposing() || ctrl.busy()) return;
              const p = ctrl.path().trim();
              if (p) void ctrl.refreshList(ctrl.selectedHostId(), p);
            }}
            style={{
              width: "100%",
              backgroundColor: "transparent",
              borderWidth: 0,
              paddingHorizontal: 0,
              paddingVertical: 0,
              fontSize: FONT["13"],
              color: themeColor("settings-input-text", tokens().textPrimary),
              placeholderColor: themeColor("settings-input-placeholder", tokens().textTertiary),
            }}
          />
        </View>
        <Button
          testID="add-remote-refresh-btn"
          disabled={ctrl.busy() || ctrl.loadingList()}
          accessibilityLabel={tr("newChat.addRemoteProject.refresh")}
          onPress={() => {
            if (!ctrl.busy()) void ctrl.refreshList(ctrl.selectedHostId(), ctrl.path().trim() || "~");
          }}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          activeStyle={{ opacity: 0.78 }}
          style={{
            width: SPACE["8"],
            height: SPACE["8"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("settings-input-border", tokens().borderDefault),
            alignItems: "center",
            justifyContent: "center",
            opacity: ctrl.busy() || ctrl.loadingList() ? 0.45 : 1,
          }}
        >
          <Icon name="rotate-cw" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
        </Button>
      </View>

      {/* Subdirectories list */}
      <View
        style={{
          height: 220,
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          backgroundColor: themeColor("surface", tokens().surfaceCard),
          padding: SPACE["1.5"],
        }}
      >
        <If
          when={ctrl.loadingList()}
          else={
            <If
              when={ctrl.entries().length > 0}
              else={
                <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                  <Text
                    style={{
                      fontSize: FONT["13"],
                      color: themeColor("text-tertiary", tokens().textTertiary),
                    }}
                  >
                    {tr("newChat.addRemoteProject.noSubdirs")}
                  </Text>
                </View>
              }
            >
              <Scroll style={{ flex: 1 }}>
                <View style={{ gap: 2 }}>
                  <Each of={ctrl.entries()} key={(e) => e.childPath}>
                    {(entry) => (
                      <Button
                        testID={`add-remote-entry-${entry().name}`}
                        disabled={ctrl.busy()}
                        onPress={() => {
                          if (!ctrl.busy()) void ctrl.refreshList(ctrl.selectedHostId(), entry().childPath);
                        }}
                        hoverStyle={
                          ctrl.busy()
                            ? undefined
                            : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
                        }
                        activeStyle={ctrl.busy() ? undefined : { opacity: 0.78 }}
                        style={{
                          width: "100%",
                          height: 34,
                          borderRadius: RADIUS.lg,
                          paddingHorizontal: SPACE["2.5"],
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE["2"],
                          opacity: ctrl.busy() ? 0.55 : 1,
                        }}
                      >
                        <Icon
                          name={entry().kind === "symlink" ? "folder-symlink" : "folder"}
                          size={15}
                          color={themeColor("folder-item-icon", tokens().textSecondary)}
                        />
                        <Text
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontSize: FONT["13"],
                            color: themeColor("text-primary", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {entry().name}
                        </Text>
                        <Icon
                          name="chevron-right"
                          size={12}
                          color={themeColor("text-tertiary", tokens().textTertiary)}
                        />
                      </Button>
                    )}
                  </Each>
                </View>
              </Scroll>
            </If>
          }
        >
          <View
            style={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: SPACE["2"],
            }}
          >
            <Spinner size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text
              style={{
                fontSize: FONT["13"],
                color: themeColor("text-secondary", tokens().textSecondary),
              }}
            >
              {tr("newChat.addRemoteProject.loading")}
            </Text>
          </View>
        </If>
      </View>
    </View>
  );
}

/** Existing Projects tab: previously added SSH workspaces on the selected host, or empty browse CTA. */
export function RemoteExistingProjectsTab(props: { controller: AddRemoteProjectController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <View
      style={{
        height: 220,
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface", tokens().surfaceCard),
        padding: SPACE["1.5"],
      }}
    >
      <If
        when={ctrl.existingProjects().length > 0}
        else={
          <View
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: SPACE["4"],
              gap: SPACE["2.5"],
            }}
          >
            <Text
              style={{
                fontSize: FONT["13"],
                color: themeColor("text-secondary", tokens().textSecondary),
                textAlign: "center",
              }}
            >
              {tr("newChat.addRemoteProject.existingEmpty")}
            </Text>
            <Button
              testID="add-remote-empty-browse-cta"
              disabled={ctrl.busy()}
              onPress={() => ctrl.enterBrowseMode()}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              activeStyle={{ opacity: 0.78 }}
              style={{
                height: 28,
                paddingHorizontal: SPACE["3"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                alignItems: "center",
                justifyContent: "center",
                opacity: ctrl.busy() ? 0.5 : 1,
              }}
            >
              <Text
                style={{
                  fontSize: FONT.xs,
                  fontWeight: WEIGHT.medium,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              >
                {tr("newChat.addRemoteProject.tabBrowse")}
              </Text>
            </Button>
          </View>
        }
      >
        <Scroll style={{ flex: 1 }}>
          <View style={{ gap: 2 }}>
            <Each of={ctrl.existingProjects()} key={(p) => p.path}>
              {(proj) => {
                const selected = () => ctrl.path().trim() === proj().path;
                return (
                  <Button
                    testID={`add-remote-existing-${proj().name}`}
                    disabled={ctrl.busy()}
                    onPress={() => {
                      if (!ctrl.busy()) ctrl.path.set(proj().path);
                    }}
                    hoverStyle={
                      ctrl.busy()
                        ? undefined
                        : { backgroundColor: themeColor("folder-item-hover", tokens().surfaceHover) }
                    }
                    activeStyle={ctrl.busy() ? undefined : { opacity: 0.78 }}
                    style={{
                      width: "100%",
                      borderRadius: RADIUS.lg,
                      paddingHorizontal: SPACE["3"],
                      paddingVertical: SPACE["2"],
                      backgroundColor: selected()
                        ? themeColor("folder-item-hover", tokens().surfaceHover)
                        : "transparent",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE["2.5"],
                      opacity: ctrl.busy() ? 0.55 : 1,
                    }}
                  >
                    <Icon
                      name="folder"
                      size={16}
                      color={themeColor("folder-item-icon", tokens().textSecondary)}
                    />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        style={{
                          fontSize: FONT["13"],
                          fontWeight: WEIGHT.medium,
                          color: themeColor("folder-item-name", tokens().textPrimary),
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {proj().name}
                      </Text>
                      <Text
                        style={{
                          fontSize: FONT.xs,
                          color: themeColor("folder-item-path", tokens().textSecondary),
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {proj().path}
                      </Text>
                    </View>
                    <If when={selected()}>
                      <Icon
                        name="check"
                        size={14}
                        color={themeColor("focus-ring", tokens().accentBg)}
                      />
                    </If>
                  </Button>
                );
              }}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  );
}
