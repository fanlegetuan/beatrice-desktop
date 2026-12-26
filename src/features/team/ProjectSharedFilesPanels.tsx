/**
 * [INPUT]:  Active writable `shared` project resource ID, current directory path, `projectFileHistory`,
 *           `projectDeletedFiles`, and `mutateProjectSharedFileAction`.
 * [OUTPUT]: Shared cloud folder toolbar (`Mkdir` bar + `Recently Deleted` trigger) and collapsible
 *           Version History / Recently Deleted restore cards (`ProjectSharedFilesPanels.tsx`).
 *           Strictly zero SVN references per ADR-0039.
 * [POS]:    Companion subpanels for `ProjectFilesPage` (`src/features/team/ProjectSharedFilesPanels.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import {
  mutateProjectSharedFileAction,
  projectDeletedFiles,
  projectFileHistory,
} from "../../state/teamP1Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  formatBytes,
  formatTeamTimestamp,
  isValidProjectFileName,
  visibleFileVersions,
} from "./orgPagesModel";
import { messageOf } from "../../utils/errors";

export function ProjectSharedFilesFooterPanels(props: {
  resourceId: () => string;
  currentPath: () => string;
}) {
  const tokens = () => activeTheme().tokens;
  const mkdirDraft = signal("");

  async function handleMkdir(): Promise<void> {
    const resId = props.resourceId();
    const clean = mkdirDraft().trim();
    if (!resId || !clean) return;
    if (!isValidProjectFileName(clean)) {
      showToast({ title: tr("team.org.files.badName"), tone: "error" });
      return;
    }
    const base = props.currentPath();
    const targetPath = base ? `${base}/${clean}` : clean;
    try {
      await mutateProjectSharedFileAction(
        connectionMode(),
        credentials(),
        resId,
        { kind: "mkdir", path: targetPath },
        refreshCurrentCredentials,
      );
      mkdirDraft.set("");
      showToast({ title: `${tr("rsb.mkdir")}: ${clean}`, tone: "success" });
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    }
  }

  return (
    <View testID="team-proj-shared-panels" style={{ gap: SPACE["2.5"] }}>
      {/* Create folder bar (`shared` writable resources only) */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <View style={{ flex: 1 }}>
          <Input
            autoCorrect={false}
            testID="team-proj-mkdir-input"
            value={mkdirDraft()}
            placeholder={tr("rsb.mkdirPlaceholder")}
            onChange={({ value }) => mkdirDraft.set(value)}
            onSubmit={() => void handleMkdir()}
            style={{
              height: 32,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.lg,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              fontSize: FONT.xs,
              color: themeColor("text-primary", tokens().textPrimary),
              placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
            }}
          />
        </View>
        <Button
          testID="team-proj-mkdir-btn"
          onPress={() => void handleMkdir()}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 32,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("rsb.mkdir")}
          </Text>
        </Button>
      </View>

      {/* File Version History & Restore (excludes delete/moved records per upstream ProjectFilesPage.tsx:581) */}
      <If when={visibleFileVersions(projectFileHistory()).length > 0}>
        <View
          testID="team-proj-file-versions-panel"
          style={{
            padding: SPACE["3"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderSubtle),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            gap: SPACE["1.5"],
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.p1.fileVersions")}
          </Text>
          <Each of={visibleFileVersions(projectFileHistory())} key={(v) => v.id}>
            {(ver) => (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {`${ver().path} · ${ver().action} · ${formatBytes(ver().size_bytes)}${ver().created_at ? ` (${formatTeamTimestamp(ver().created_at)})` : ""}`}
                </Text>
                <Button
                  testID={`team-proj-restore-ver-${ver().id}`}
                  onPress={() =>
                    void mutateProjectSharedFileAction(
                      connectionMode(),
                      credentials(),
                      props.resourceId(),
                      { kind: "restore", versionId: ver().id },
                      refreshCurrentCredentials,
                    ).catch((err) => showToast({ title: messageOf(err), tone: "error" }))
                  }
                  style={{
                    paddingHorizontal: SPACE["2"],
                    paddingVertical: 2,
                    borderRadius: RADIUS.sm,
                    backgroundColor: tokens().accentSoft,
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                    {tr("team.skills.restore")}
                  </Text>
                </Button>
              </View>
            )}
          </Each>
        </View>
      </If>

      {/* Recently Deleted Files & Restore */}
      <If when={projectDeletedFiles().length > 0}>
        <View
          testID="team-proj-deleted-files-panel"
          style={{
            padding: SPACE["3"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderSubtle),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            gap: SPACE["1.5"],
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("card-status-awaiting", tokens().warning) }}>
            {tr("team.p1.recentlyDeleted")}
          </Text>
          <Each of={projectDeletedFiles()} key={(d) => d.id}>
            {(del) => (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {del().path}
                </Text>
                <Button
                  testID={`team-proj-restore-del-${del().id}`}
                  onPress={() =>
                    void mutateProjectSharedFileAction(
                      connectionMode(),
                      credentials(),
                      props.resourceId(),
                      { kind: "restore", versionId: del().id },
                      refreshCurrentCredentials,
                    ).catch((err) => showToast({ title: messageOf(err), tone: "error" }))
                  }
                  style={{
                    paddingHorizontal: SPACE["2"],
                    paddingVertical: 2,
                    borderRadius: RADIUS.sm,
                    backgroundColor: tokens().accentSoft,
                  }}
                >
                  <Text style={{ fontSize: FONT["11"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                    {tr("team.skills.restore")}
                  </Text>
                </Button>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
