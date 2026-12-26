/**
 * [INPUT]:  Active `TeamSkillDetail`, version list (`skillVersionsById`), `fetchTeamSkillVersionDetail`,
 *           and `restoreSkillVersionAction`.
 * [OUTPUT]: Centered `SkillHistoryModal` matching Electron `SkillHistoryDialog.tsx` — left version list,
 *           right metadata + per-file unified line diff vs current version, and inline restore confirmation.
 * [POS]:    Team Skill Version History modal (`src/features/team/SkillHistoryModal.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View, effect, computed, linkedSignal, signal } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { reportSilentError } from "../../utils/diagnostics";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { restoreSkillVersionAction, skillVersionsById } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { fetchSkillVersions } from "../../transport/teamClient";
import { fetchTeamSkillVersionDetail } from "../../transport/teamP2/orgSpaceApi";
import type { TeamSkillDetail, TeamSkillVersion } from "../../transport/types";
import { formatBytes } from "./orgPagesModel";
import {
  computeSkillSnapshotChanges,
  formatSkillUpdatedShort,
  type SkillSnapshotLike,
} from "./skillTreeModel";
import { SkillFileDiff } from "./SkillFileDiff";
import { TeamDialogShell } from "./TeamDialogShell";
import { messageOf } from "../../utils/errors";

export function SkillHistoryModal(props: {
  skill: () => TeamSkillDetail;
  open: () => boolean;
  onClose: () => void;
  onRestored: (next: TeamSkillDetail) => void;
}) {
  const tokens = () => activeTheme().tokens;
  /** Only another skill resets what is chosen here, not the same one read again. */
  const skillId = computed(() => props.skill().id);
  const selectedVer = linkedSignal<number | null>(() => {
    void props.open();
    void skillId();
    return null;
  });
  const restoring = signal(false);
  const loadedSnapshots = signal<Record<string, SkillSnapshotLike>>({});
  const snapshotLoading = signal(false);

  const versions = () => skillVersionsById()[props.skill().id] ?? [];
  const currentVersion = () => props.skill().version ?? versions()[0]?.version ?? 1;
  const shownVersion = computed((): number | null => {
    const picked = selectedVer();
    if (picked !== null) return picked;
    const prev = versions().find((v) => v.version !== currentVersion());
    return prev?.version ?? versions()[0]?.version ?? null;
  });
  const confirming = linkedSignal(() => {
    void props.open();
    void skillId();
    void shownVersion();
    return false;
  });
  const shownRecord = () => versions().find((v) => v.version === shownVersion()) ?? null;

  let lastOpenedSkillId = "";
  effect(() => {
    if (!props.open()) {
      lastOpenedSkillId = "";
      return;
    }
    const skillId = props.skill().id;
    if (skillId && skillId !== lastOpenedSkillId && connectionMode() === "real" && credentials()) {
      lastOpenedSkillId = skillId;
      void fetchSkillVersions(credentials()!, skillId, refreshCurrentCredentials)
        .then((list) => {
          if (Array.isArray(list)) {
            skillVersionsById.update((m) => ({ ...m, [skillId]: list }));
          }
        })
        .catch((err) => reportSilentError("team.skillHistory.loadVersions", err));
    }
    const ver = shownVersion();
    if (ver === null || !skillId) return;
    const cacheKey = `${skillId}:${ver}`;
    if (loadedSnapshots()[cacheKey]) return;
    const rec = versions().find((v) => v.version === ver);
    if (connectionMode() !== "real" || !credentials()) {
      if (rec) {
        const snap = {
          name: rec.name ?? props.skill().name,
          description: rec.description ?? props.skill().description,
          content: rec.content,
          files: rec.files ?? [],
        };
        let aliveDemo = true;
        queueMicrotask(() => {
          if (!aliveDemo) return;
          loadedSnapshots.update((m) => (m[cacheKey] ? m : { ...m, [cacheKey]: snap }));
        });
        return () => {
          aliveDemo = false;
        };
      }
      return;
    }
    let alive = true;
    const creds = credentials()!;
    queueMicrotask(() => {
      if (!alive) return;
      snapshotLoading.set(true);
      void fetchTeamSkillVersionDetail(creds, skillId, ver, refreshCurrentCredentials)
        .then((raw) => {
          if (!alive || !raw || typeof raw !== "object") return;
          const files = Array.isArray(raw.files)
            ? (raw.files as Array<Record<string, unknown>>).map((f) => ({
                path: String(f.path ?? ""),
                content: String(f.content ?? ""),
              }))
            : [];
          loadedSnapshots.update((m) => ({
            ...m,
            [cacheKey]: {
              name: typeof raw.name === "string" ? raw.name : (rec?.name ?? props.skill().name),
              description:
                typeof raw.description === "string" ? raw.description : (rec?.description ?? props.skill().description),
              content: typeof raw.content === "string" ? raw.content : (rec?.content ?? ""),
              files,
            },
          }));
        })
        .catch((err) => {
          reportSilentError("team.skillHistory.loadSnapshot", err);
          if (!alive || !rec) return;
          loadedSnapshots.update((m) => ({
            ...m,
            [cacheKey]: {
              name: rec.name ?? props.skill().name,
              description: rec.description ?? props.skill().description,
              content: rec.content,
              files: rec.files ?? [],
            },
          }));
        })
        .finally(() => {
          if (alive) snapshotLoading.set(false);
        });
    });
    return () => {
      alive = false;
    };
  });

  const activeSnapshot = (): SkillSnapshotLike | null => {
    const ver = shownVersion();
    if (ver === null) return null;
    const cached = loadedSnapshots()[`${props.skill().id}:${ver}`];
    if (cached) return cached;
    const rec = shownRecord();
    if (!rec) return null;
    return {
      name: rec.name ?? props.skill().name,
      description: rec.description ?? props.skill().description,
      content: rec.content,
      files: rec.files ?? [],
    };
  };

  const currentSnapshot = (): SkillSnapshotLike => ({
    name: props.skill().name,
    description: props.skill().description,
    content: props.skill().content,
    files: props.skill().files.map((f) => ({ path: f.path, content: f.content ?? "" })),
  });

  const changes = () => {
    const snap = activeSnapshot();
    const ver = shownVersion();
    if (!snap || ver === null || ver === currentVersion()) return null;
    return computeSkillSnapshotChanges(snap, currentSnapshot());
  };

  function authorLine(v: TeamSkillVersion): string {
    const who =
      v.created_by_type === "system"
        ? tr("team.skills.detail.historyByLegacy")
        : v.created_by_type === "employee" && v.author_name
          ? trVars("team.skills.detail.historyByEmployee", { name: v.author_name })
          : (v.author_name ?? "");
    const when = formatSkillUpdatedShort(v.created_at);
    return [who, when].filter(Boolean).join(" · ");
  }

  async function handleRestore(): Promise<void> {
    const ver = shownVersion();
    if (ver === null || restoring()) return;
    restoring.set(true);
    try {
      const next = await restoreSkillVersionAction({
        mode: connectionMode(),
        creds: credentials(),
        skillId: props.skill().id,
        version: ver,
        expectedVersion: currentVersion(),
        refreshToken: refreshCurrentCredentials,
      });
      if (next) {
        props.onRestored(next);
        showToast({
          title: trVars("team.skills.detail.historyRestored", {
            from: String(ver),
            version: String(next.version ?? currentVersion() + 1),
          }),
          tone: "success",
        });
      }
      selectedVer.set(null);
      confirming.set(false);
    } catch (err) {
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      restoring.set(false);
    }
  }

  return (
    <If when={props.open()}>
      <TeamDialogShell
        testID="team-skill-history-modal"
        escapeId="team-skill-history-modal"
        onClose={props.onClose}
        cardStyle={() => ({
          width: 920,
          maxWidth: "94%",
          height: 600,
          maxHeight: "84%",
          padding: SPACE["4"],
          gap: SPACE["3"],
        })}
      >
        {/* Header */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexShrink: 0 }}>
          <Icon name="history" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: FONT.sm,
              fontWeight: WEIGHT.semibold,
              color: themeColor("text-primary", tokens().textPrimary),
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {trVars("team.skills.detail.historyTitle", { name: props.skill().name })}
          </Text>
          <Button
            testID="team-skill-history-close"
            accessibilityLabel={tr("common.close")}
            onPress={props.onClose}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 28,
              height: 28,
              borderRadius: RADIUS.md,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="x" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        </View>

        {/* Body: left version list + right diff */}
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: SPACE["3"] }}>
          <Scroll style={{ width: 248, flexShrink: 0, minHeight: 0 }}>
            <View testID="team-skill-versions" style={{ gap: SPACE["1"] }}>
              <Each of={versions()} key={(v) => String(v.version)}>
                {(ver) => {
                  const active = () => ver().version === shownVersion();
                  const isCurrent = () => ver().version === currentVersion();
                  return (
                    <Button
                      testID={`team-skill-diff-v${ver().version}`}
                      onPress={() => selectedVer.set(ver().version)}
                      hoverStyle={
                        active()
                          ? undefined
                          : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
                      }
                      style={{
                        paddingHorizontal: SPACE["2.5"],
                        paddingVertical: SPACE["2"],
                        borderRadius: RADIUS.md,
                        backgroundColor: active()
                          ? themeColor("sidebar-item-active", tokens().surfaceChip)
                          : "transparent",
                        alignItems: "flex-start",
                        gap: 3,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                        <Text
                          style={{
                            fontSize: FONT["13"],
                            fontWeight: WEIGHT.medium,
                            color: themeColor("text-primary", tokens().textPrimary),
                          }}
                        >
                          {trVars("team.skills.detail.historyVersion", { version: String(ver().version) })}
                        </Text>
                        <If when={isCurrent()}>
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 1,
                              borderRadius: RADIUS.sm,
                              backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                            }}
                          >
                            <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                              {tr("team.skills.detail.historyCurrent")}
                            </Text>
                          </View>
                        </If>
                      </View>
                      <If when={Boolean(authorLine(ver()))}>
                        <Text
                          style={{
                            fontSize: FONT.xs,
                            color: themeColor("text-secondary", tokens().textSecondary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {authorLine(ver())}
                        </Text>
                      </If>
                      <If when={ver().restored_from_version !== null && ver().restored_from_version !== undefined}>
                        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                          {trVars("team.skills.detail.historyRestoredFrom", {
                            version: String(ver().restored_from_version ?? ""),
                          })}
                        </Text>
                      </If>
                      <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {trVars("team.skills.detail.historySize", {
                          size: formatBytes(ver().content_size ?? ver().content.length),
                          files: String(ver().file_count ?? ver().files?.length ?? 0),
                        })}
                      </Text>
                    </Button>
                  );
                }}
              </Each>
            </View>
          </Scroll>

          {/* Right comparison pane */}
          <View
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              borderLeftWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              paddingLeft: SPACE["3.5"],
              gap: SPACE["2.5"],
            }}
          >
            <If when={shownVersion() !== null}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
                <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary), flex: 1 }}>
                  {shownVersion() === currentVersion()
                    ? tr("team.skills.detail.historyIsCurrent")
                    : trVars("team.skills.detail.historyCompare", {
                        version: String(shownVersion()),
                        current: String(currentVersion()),
                      })}
                </Text>
                <If when={props.skill().can_manage !== false && shownVersion() !== currentVersion() && !confirming()}>
                  <Button
                    testID={`team-skill-restore-v${shownVersion()}`}
                    onPress={() => confirming.set(true)}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      height: 28,
                      paddingHorizontal: SPACE["3"],
                      borderRadius: RADIUS.full,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderDefault),
                      backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                      {tr("team.skills.detail.historyRestore")}
                    </Text>
                  </Button>
                </If>
              </View>
            </If>

            <If when={confirming() && shownVersion() !== null}>
              <View
                testID="team-skill-history-restore-confirm-bar"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: SPACE["2"],
                  paddingHorizontal: SPACE["3"],
                  paddingVertical: SPACE["2"],
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                }}
              >
                <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                  {trVars("team.skills.detail.historyRestoreConfirm", {
                    version: String(shownVersion()),
                    next: String(currentVersion() + 1),
                    current: String(currentVersion()),
                  })}
                </Text>
                <Button
                  onPress={() => confirming.set(false)}
                  style={{ height: 26, paddingHorizontal: SPACE["2.5"], borderRadius: RADIUS.full, justifyContent: "center" }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("common.cancel")}
                  </Text>
                </Button>
                <Button
                  testID="team-skill-history-restore-submit"
                  disabled={restoring()}
                  onPress={() => void handleRestore()}
                  style={{
                    height: 26,
                    paddingHorizontal: SPACE["3"],
                    borderRadius: RADIUS.full,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {tr("team.skills.detail.historyRestoreBtn")}
                  </Text>
                </Button>
              </View>
            </If>

            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <View style={{ gap: SPACE["3"], paddingBottom: SPACE["4"] }}>
                <If when={snapshotLoading()}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {tr("common.loading")}
                  </Text>
                </If>
                <If
                  when={
                    !snapshotLoading() &&
                    shownVersion() !== currentVersion() &&
                    changes() !== null &&
                    changes()!.meta.length === 0 &&
                    changes()!.files.length === 0
                  }
                >
                  <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {tr("team.skills.detail.diffUnchanged")}
                  </Text>
                </If>

                <If when={Boolean(changes() && changes()!.meta.length > 0)}>
                  <View style={{ gap: SPACE["1.5"] }}>
                    {(changes()?.meta ?? []).map((m) => (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
                        <Text style={{ fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                          {trVars("team.skills.detail.historyField", {
                            field: m.field === "name" ? tr("team.org.skills.col.name") : tr("team.skills.detail.fieldDescription"),
                          })}
                        </Text>
                        <Text style={{ fontSize: FONT["13"], color: themeColor("diff-del-fg", tokens().destructive) }}>
                          {m.before || "—"}
                        </Text>
                        <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                          {"→"}
                        </Text>
                        <Text style={{ fontSize: FONT["13"], color: themeColor("diff-add-fg", "#16a34a") }}>
                          {m.after || "—"}
                        </Text>
                      </View>
                    ))}
                  </View>
                </If>

                <If when={Boolean(changes() && changes()!.files.length > 0)}>
                  <View testID={`team-skill-diff-view-v${shownVersion()}`} style={{ gap: SPACE["3"] }}>
                    {(changes()?.files ?? []).map((file) => (
                      <SkillFileDiff file={file} />
                    ))}
                  </View>
                </If>
              </View>
            </Scroll>
          </View>
        </View>
      </TeamDialogShell>
    </If>
  );
}
