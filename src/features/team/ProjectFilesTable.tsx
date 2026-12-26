/**
 * [INPUT]:  Sorted `ProjectCloudFileEntry[]`, active resource, load error, inline rename signals,
 *           and file action callbacks from `ProjectFilesPage.tsx`.
 * [OUTPUT]: File table card (`名称 | 大小 | 最近修改 | 时间 | [actions]`) with up-directory navigation,
 *           load-error retry banner, empty state, inline rename, history, delete, and download actions.
 * [POS]:    Decomposed table presentation for `ProjectFilesPage.tsx` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor, wallpaperMode, withBackdropAlpha } from "../../theme/themeStore";
import type { ProjectCloudFileEntry, TeamProjectResource } from "../../transport/teamP1Client";
import { formatBytes, formatTeamTimestamp } from "./orgPagesModel";

export function ProjectFilesTable(props: {
  entries: () => ProjectCloudFileEntry[];
  currentPath: () => string;
  crumbs: () => string[];
  activeResource: () => TeamProjectResource | null;
  activeLoadError: () => string | null;
  isSharedWritable: () => boolean;
  gitSizesByRes: () => Record<string, Record<string, number>>;
  renamingPath: Signal<string | null>;
  renameNameDraft: Signal<string>;
  downloadingPath: () => string | null;
  onNavigateDir: (nextPath: string) => void;
  onRetryLoad: () => void;
  onOpenFilePreview: (entry: ProjectCloudFileEntry) => void;
  onCommitRename: (oldPath: string) => Promise<void>;
  onOpenFileHistory: (entry: ProjectCloudFileEntry) => void;
  onDeleteFile: (entryPath: string, entryName: string) => Promise<void>;
  onDownloadFile: (entry: ProjectCloudFileEntry) => Promise<void>;
}) {
  const tokens = () => activeTheme().tokens;

  return (
    <View
      testID="team-project-files-table"
      style={{
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
        backgroundColor: withBackdropAlpha(
          themeColor("content-area", tokens().surface),
          wallpaperMode(),
          "e6",
        ),
        overflow: "hidden",
      }}
    >
      {/* Table Header */}
      <View
        style={{
          height: 36,
          paddingHorizontal: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderSubtle),
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["3"],
        }}
      >
        <Text style={{ flex: 1, minWidth: 180, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {tr("team.proj.files.colName")}
        </Text>
        <Text style={{ width: 88, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {tr("team.proj.files.colSize")}
        </Text>
        <Text style={{ width: 120, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {tr("team.proj.files.colModifiedBy")}
        </Text>
        <Text style={{ width: 96, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
          {tr("team.proj.files.colTime")}
        </Text>
        <View style={{ width: props.isSharedWritable() ? 116 : 28, flexShrink: 0 }} />
      </View>

      {/* Up-directory row when inside a subdirectory */}
      <If when={Boolean(props.currentPath())}>
        <Button
          testID="team-proj-files-up"
          onPress={() => props.onNavigateDir(props.crumbs().slice(0, -1).join("/"))}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            minHeight: 36,
            paddingHorizontal: SPACE["4"],
            borderBottomWidth: 1,
            borderColor: themeColor("border-default", tokens().borderSubtle),
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
          }}
        >
          <Icon name="arrow-left" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.org.files.up")}
          </Text>
        </Button>
      </If>

      <If when={Boolean(props.activeLoadError())}>
        <View
          testID="team-proj-files-error"
          style={{
            padding: SPACE["4"],
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["3"],
            borderBottomWidth: 1,
            borderColor: themeColor("border-default", tokens().borderSubtle),
          }}
        >
          <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
            {String(props.activeLoadError() ?? "").includes("team_project_git_unbrowsable")
              ? `${tr("team.proj.res.gitUnbrowsable")}${
                  typeof props.activeResource()?.ref?.git_url === "string"
                    ? ` (${props.activeResource()!.ref!.git_url})`
                    : ""
                }`
              : trVars("team.proj.files.loadFailed", { error: props.activeLoadError() ?? "" })}
          </Text>
          <If when={!String(props.activeLoadError() ?? "").includes("team_project_git_unbrowsable")}>
            <Button
              testID="team-proj-files-retry-btn"
              onPress={props.onRetryLoad}
              style={{
                height: 26,
                paddingHorizontal: SPACE["2.5"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.inbox.list.retry")}
              </Text>
            </Button>
          </If>
        </View>
      </If>

      <If
        when={props.entries().length > 0}
        else={
          <If when={!props.activeLoadError()}>
            <View style={{ padding: SPACE["6"], alignItems: "center" }}>
              <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {props.isSharedWritable() ? tr("team.org.files.emptyShared") : tr("team.org.files.empty")}
              </Text>
            </View>
          </If>
        }
      >
        <Each of={props.entries()} key={(e) => e.path}>
          {(entry, idx) => {
            const isDir = () => entry().kind === "dir";
            const resolvedSize = (): number | null => {
              if (typeof entry().size_bytes === "number" && entry().size_bytes! >= 0) return entry().size_bytes!;
              const res = props.activeResource();
              if (!res) return null;
              const map = props.gitSizesByRes()[res.id];
              if (!map) return null;
              const oid = (entry() as { blob_oid?: string }).blob_oid;
              if (oid && Object.prototype.hasOwnProperty.call(map, oid)) return map[oid];
              if (Object.prototype.hasOwnProperty.call(map, entry().path)) return map[entry().path];
              return null;
            };
            const sizeText = () =>
              isDir()
                ? ""
                : resolvedSize() !== null
                  ? formatBytes(resolvedSize()!)
                  : "—";
            const timeText = () => (entry().updated_at ? formatTeamTimestamp(entry().updated_at!) : "");
            return (
              <View
                testID={`team-project-file-row-${entry().name}`}
                style={{
                  minHeight: 40,
                  paddingHorizontal: SPACE["4"],
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["3"],
                }}
              >
                <View style={{ flex: 1, minWidth: 180 }}>
                  <If
                    when={props.renamingPath() === entry().path}
                    else={
                      <Button
                        testID={`team-project-file-open-${entry().name}`}
                        onPress={() => {
                          if (isDir()) props.onNavigateDir(entry().path);
                          else props.onOpenFilePreview(entry());
                        }}
                        hoverStyle={{ opacity: 0.78 }}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE["2.5"],
                          justifyContent: "flex-start",
                          paddingVertical: SPACE["2"],
                        }}
                      >
                        <Icon
                          name={isDir() ? "folder" : "file-text"}
                          size={15}
                          color={themeColor("text-tertiary", tokens().textTertiary)}
                        />
                        <Text
                          style={{
                            fontSize: FONT["13"],
                            color: themeColor("text-primary", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {entry().name}
                        </Text>
                        <If when={Boolean(entry().conflict_of)}>
                          <View style={{ paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.full, backgroundColor: tokens().accentSoft }}>
                            <Text style={{ fontSize: FONT["10"], color: themeColor("card-status-awaiting", tokens().warning) }}>
                              {tr("team.org.files.conflictCopy")}
                            </Text>
                          </View>
                        </If>
                      </Button>
                    }
                  >
                    <View
                      onKeyDown={(e) => {
                        if (e.key === "Escape") props.renamingPath.set(null);
                      }}
                      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingVertical: 4 }}
                    >
                      <View style={{ flex: 1 }}>
                        <Input
                          autoCorrect={false}
                          testID={`team-proj-file-rename-input-${idx()}`}
                          value={props.renameNameDraft()}
                          onChange={({ value }) => props.renameNameDraft.set(value)}
                          onSubmit={() => void props.onCommitRename(entry().path)}
                          style={{
                            height: 28,
                            paddingHorizontal: SPACE["2"],
                            borderRadius: RADIUS.md,
                            borderWidth: 1,
                            borderColor: themeColor("border-default", tokens().borderDefault),
                            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                            fontSize: FONT.xs,
                            color: themeColor("text-primary", tokens().textPrimary),
                          }}
                        />
                      </View>
                      <Button
                        testID={`team-proj-file-rename-save-${idx()}`}
                        onPress={() => void props.onCommitRename(entry().path)}
                        style={{
                          height: 28,
                          paddingHorizontal: SPACE["2"],
                          borderRadius: RADIUS.md,
                          backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: FONT["11"], color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                          {tr("team.emp.detail.save")}
                        </Text>
                      </Button>
                    </View>
                  </If>
                </View>
                <Text style={{ width: 88, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {sizeText()}
                </Text>
                <Text style={{ width: 120, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {""}
                </Text>
                <Text style={{ width: 96, flexShrink: 0, fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {timeText()}
                </Text>
                <View style={{ width: props.isSharedWritable() ? 116 : 28, flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["1"] }}>
                  <If when={props.isSharedWritable()}>
                    <Button
                      testID={`team-proj-file-rename-${idx()}`}
                      accessibilityLabel={`${tr("team.org.files.rename")} ${entry().name}`}
                      onPress={() => {
                        props.renamingPath.set(entry().path);
                        props.renameNameDraft.set(entry().name);
                      }}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{ width: 24, height: 24, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}
                    >
                      <Icon name="pencil" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
                    </Button>
                    <Button
                      testID={`team-proj-file-hist-${idx()}`}
                      onPress={() => props.onOpenFileHistory(entry())}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{ height: 24, paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}
                    >
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                        {tr("team.p1.history")}
                      </Text>
                    </Button>
                    <Button
                      testID={`team-proj-file-del-${idx()}`}
                      accessibilityLabel={`${tr("team.org.projects.delete")} ${entry().name}`}
                      onPress={() => void props.onDeleteFile(entry().path, entry().name)}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      style={{ width: 24, height: 24, borderRadius: RADIUS.sm, alignItems: "center", justifyContent: "center" }}
                    >
                      <Icon name="trash-2" size={12} color={themeColor("error-fg", tokens().destructive)} />
                    </Button>
                  </If>
                  <Button
                    testID={`team-project-file-download-${entry().name}`}
                    accessibilityLabel={`${tr("team.proj.files.download")} ${entry().name}`}
                    disabled={props.downloadingPath() === entry().path}
                    onPress={() => void props.onDownloadFile(entry())}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: RADIUS.md,
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Icon name="download" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  </Button>
                </View>
              </View>
            );
          }}
        </Each>
      </If>
    </View>
  );
}
