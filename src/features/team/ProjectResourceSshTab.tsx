/**
 * [INPUT]:  SSH host/credential/directory draft signals and `onBrowseSshDir` callback from `ProjectResourceDialog.tsx`,
 *           plus saved `sshHosts` from `appStore`.
 * [OUTPUT]: SSH Machine tab form (`ProjectResourceSshTab`) with saved host chips, manual key/password inputs,
 *           and interactive remote directory browser.
 * [POS]:    Decomposed SSH tab panel for `ProjectResourceDialog.tsx` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { sshHosts } from "../../state/appStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

export function ProjectResourceSshTab(props: {
  isEditing: boolean;
  sshSourceHostId: Signal<string>;
  sshHostDraft: Signal<string>;
  sshUserDraft: Signal<string>;
  sshPortDraft: Signal<string>;
  sshAuthDraft: Signal<"key" | "password">;
  sshSecretDraft: Signal<string>;
  sshDirDraft: Signal<string>;
  labelDraft: Signal<string>;
  sshBrowseOpen: Signal<boolean>;
  sshBrowsePath: Signal<string>;
  sshBrowseEntries: Signal<Array<{ name: string; type: string }>>;
  sshBrowseLoading: Signal<boolean>;
  sshBrowseError: Signal<string | null>;
  onBrowseSshDir: (targetPath: string) => Promise<void>;
}) {
  const tokens = () => activeTheme().tokens;
  const pillInputStyle = () => ({
    height: 36,
    paddingHorizontal: SPACE["3.5"],
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: themeColor("border-default", tokens().borderDefault),
    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
    fontSize: FONT["13"],
    color: themeColor("text-primary", tokens().textPrimary),
    placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
  });

  return (
    <View testID="team-proj-res-ssh-fields" style={{ gap: SPACE["2"] }}>
      <If when={sshHosts().length > 0}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
          <Button
            testID="team-proj-res-ssh-manual-btn"
            onPress={() => props.sshSourceHostId.set("")}
            style={{
              paddingHorizontal: SPACE["2.5"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: !props.sshSourceHostId()
                ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                : themeColor("border-default", tokens().borderDefault),
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.org.files.sshManual")}
            </Text>
          </Button>
          <Each of={sshHosts()} key={(h) => h.id}>
            {(h) => (
              <Button
                testID={`team-proj-res-ssh-host-${h().id}`}
                onPress={() => props.sshSourceHostId.set(props.sshSourceHostId() === h().id ? "" : h().id)}
                style={{
                  paddingHorizontal: SPACE["2.5"],
                  paddingVertical: SPACE["1"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor:
                    props.sshSourceHostId() === h().id
                      ? themeColor("accent-cta-bg-pure", tokens().accentBg)
                      : themeColor("border-default", tokens().borderDefault),
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {`${h().user}@${h().host}${h().port && h().port !== 22 ? `:${h().port}` : ""}`}
                </Text>
              </Button>
            )}
          </Each>
        </View>
      </If>

      <If when={!props.sshSourceHostId()}>
        <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
          <View style={{ flex: 2 }}>
            <Input
              autoCorrect={false}
              testID="team-proj-res-ssh-input"
              value={props.sshHostDraft()}
              placeholder={tr("team.org.files.sshHostPlaceholder")}
              onChange={({ value }) => props.sshHostDraft.set(value)}
              style={pillInputStyle()}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              autoCorrect={false}
              testID="team-proj-res-ssh-user"
              value={props.sshUserDraft()}
              placeholder={tr("team.org.files.sshUserPlaceholder")}
              onChange={({ value }) => props.sshUserDraft.set(value)}
              style={pillInputStyle()}
            />
          </View>
          <View style={{ width: 68 }}>
            <Input
              autoCorrect={false}
              testID="team-proj-res-ssh-port"
              value={props.sshPortDraft()}
              placeholder="22"
              onChange={({ value }) => props.sshPortDraft.set(value)}
              style={pillInputStyle()}
            />
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: SPACE["2"], alignItems: "center" }}>
          <Button
            testID="team-proj-res-ssh-auth-toggle"
            onPress={() => {
              props.sshAuthDraft.set(props.sshAuthDraft() === "key" ? "password" : "key");
              props.sshSecretDraft.set("");
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 36,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {trVars("team.org.files.sshAuth", { mode: props.sshAuthDraft() })}
            </Text>
          </Button>
          <View style={{ flex: 1 }}>
            <Input
              autoCorrect={false}
              testID="team-proj-res-ssh-secret"
              value={props.sshSecretDraft()}
              masked={props.sshAuthDraft() === "password"}
              multiline={props.sshAuthDraft() === "key"}
              placeholder={
                props.isEditing
                  ? tr("team.proj.res.sshSecretKeep")
                  : props.sshAuthDraft() === "key"
                    ? tr("team.org.files.sshKeyPlaceholder")
                    : tr("team.org.files.sshPasswordPlaceholder")
              }
              onChange={({ value }) => props.sshSecretDraft.set(value)}
              style={
                props.sshAuthDraft() === "key"
                  ? { ...pillInputStyle(), height: undefined, minHeight: 44, borderRadius: RADIUS.lg, paddingVertical: SPACE["2"] }
                  : pillInputStyle()
              }
            />
          </View>
        </View>
      </If>

      <View style={{ flexDirection: "row", gap: SPACE["2"], alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <Input
            autoCorrect={false}
            testID="team-proj-res-ssh-dir"
            value={props.sshDirDraft()}
            placeholder={tr("team.org.files.sshDirPlaceholder")}
            onChange={({ value }) => props.sshDirDraft.set(value)}
            style={pillInputStyle()}
          />
        </View>
        <Button
          testID="team-proj-res-ssh-browse-btn"
          disabled={props.sshBrowseLoading()}
          onPress={() => void props.onBrowseSshDir(props.sshDirDraft().trim() || "~")}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 36,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1.5"],
          }}
        >
          <Icon name="folder-open" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.proj.res.sshBrowse")}
          </Text>
        </Button>
      </View>

      <If when={props.sshBrowseOpen()}>
        <View
          testID="team-proj-res-ssh-browser"
          style={{
            padding: SPACE["2.5"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            gap: SPACE["2"],
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
            <Text
              style={{
                flex: 1,
                fontSize: FONT["11"],
                fontWeight: WEIGHT.medium,
                color: themeColor("text-secondary", tokens().textSecondary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {props.sshBrowsePath()}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
              <Button
                testID="team-proj-res-ssh-browse-up"
                onPress={() => {
                  const cur = props.sshBrowsePath().replace(/\/+$/, "");
                  if (!cur || cur === "/" || cur === "~") return;
                  const idx = cur.lastIndexOf("/");
                  void props.onBrowseSshDir(idx <= 0 ? "/" : cur.slice(0, idx));
                }}
                style={{
                  height: 24,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.sm,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-primary", tokens().textPrimary) }}>..</Text>
              </Button>
              <Button
                testID="team-proj-res-ssh-browse-use"
                onPress={() => {
                  props.sshDirDraft.set(props.sshBrowsePath());
                  props.sshBrowseOpen.set(false);
                }}
                style={{
                  height: 24,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.sm,
                  backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.medium, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                  {tr("team.proj.res.sshBrowseUse")}
                </Text>
              </Button>
            </View>
          </View>
          <If when={Boolean(props.sshBrowseError())}>
            <Text style={{ fontSize: FONT["11"], color: themeColor("error-fg", tokens().destructive) }}>
              {props.sshBrowseError() ?? ""}
            </Text>
          </If>
          <If when={!props.sshBrowseLoading() && !props.sshBrowseError()}>
            <If
              when={props.sshBrowseEntries().length > 0}
              else={
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {tr("team.proj.res.sshBrowseEmpty")}
                </Text>
              }
            >
              <Scroll style={{ maxHeight: 132 }} contentStyle={{ gap: 2 }}>
                <Each of={props.sshBrowseEntries()} key={(e) => e.name}>
                  {(entry) => (
                    <Button
                      testID={`team-proj-res-ssh-dir-entry-${entry().name}`}
                      onPress={() => {
                        const base = props.sshBrowsePath().replace(/\/+$/, "");
                        const nextPath = base === "/" ? `/${entry().name}` : `${base}/${entry().name}`;
                        void props.onBrowseSshDir(nextPath);
                      }}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{
                        height: 26,
                        paddingHorizontal: SPACE["2"],
                        borderRadius: RADIUS.sm,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE["1.5"],
                      }}
                    >
                      <Icon name="folder" size={12} color={themeColor("text-tertiary", tokens().textTertiary)} />
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {entry().name}
                      </Text>
                    </Button>
                  )}
                </Each>
              </Scroll>
            </If>
          </If>
        </View>
      </If>

      <Input
        autoCorrect={false}
        testID="team-proj-res-label-input"
        value={props.labelDraft()}
        placeholder={tr("team.proj.res.nameOptional")}
        onChange={({ value }) => props.labelDraft.set(value)}
        style={pillInputStyle()}
      />
    </View>
  );
}
