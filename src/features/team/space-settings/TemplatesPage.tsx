/**
 * [INPUT]:  The templates of the company and what was installed into this Team space.
 * [OUTPUT]: The page "templates": publish, the library with a drawer for each template, and the installations with undo.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `TemplatesSettings.tsx`, `templates/TemplateDrawer.tsx`.
 */
import { Scroll, Text, View, effect, signal, type JSX } from "nsh";
import { beatriceTooltip, requestConfirm, showToast } from "../../../components/ui";
import { currentLocale, tr, trCount, trVars } from "../../../i18n";
import { connectionMode, credentials } from "../../../state/appStore";
import {
  loadTeamTemplatesAction,
  loadTemplateInstalls,
  teamTemplates,
  templateInstalls,
  templateInstallsError,
  templatesState,
  undoInstall,
  withdrawTemplate,
} from "../../../state/teamTemplatesStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamTemplateInstallRecord, TeamTemplateItem } from "../../../transport/types";
import { Card, Chip, FullDivider, Hint, Notice, PillButton, RoundIconButton, SearchField, Section, paint } from "../../settings/SettingsKit";
import { TeamDialogShell } from "../TeamDialogShell";
import { canWithdraw, templateKind } from "../teamTemplatesModel";
import { InstallDialog } from "../templates/InstallDialog";
import { PublishDialog, templateErrorKey } from "../templates/PublishDialog";
import { TemplateDetail, TemplateRow } from "../templates/TemplateDetail";
import { canManage, forSpace, showSpaceError, spaceId } from "./parts";

const SEARCH_FROM = 5;

function TemplateDrawer(props: { template: TeamTemplateItem; actions: JSX.Element; onClose: () => void }): JSX.Element {
  return (
    <TeamDialogShell
      testID="team-template-drawer"
      escapeId="team-template-drawer"
      onClose={props.onClose}
      overlayStyle={() => ({ alignItems: "flex-end", padding: 0 })}
      cardStyle={() => ({ width: 600, maxWidth: "92%", height: "100%", borderRadius: 0, borderWidth: 0, borderLeftWidth: 1 })}
    >
      <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: SPACE["3"], paddingTop: SPACE["3"] }}>
        <RoundIconButton testID="team-template-drawer-close" icon="x" label={tr("teamTemplates.detail.close")} onPress={props.onClose} />
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingHorizontal: 28, paddingBottom: 28 }}>
        <TemplateDetail template={props.template} />
      </Scroll>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2.5"], paddingHorizontal: 28, paddingVertical: SPACE["3"], borderTopWidth: 1, borderColor: paint.cardBorder() }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Hint color={paint.tertiary()} text={canManage() ? "" : tr("teamTemplates.detail.memberHint")} />
        </View>
        {props.actions}
      </View>
    </TeamDialogShell>
  );
}

function Installs(props: { onView: (templateId: string) => void }): JSX.Element {
  const busy = signal("");
  const load = () => void loadTemplateInstalls(forSpace());
  async function undo(record: TeamTemplateInstallRecord): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("teamTemplates.installs.undoTitle", { name: record.template_name }),
      description: tr("teamTemplates.installs.undoDesc"),
      confirmLabel: tr("teamTemplates.installs.undo"),
      destructive: true,
    });
    if (!ok) return;
    busy.set(record.id);
    try {
      const { removed, kept } = await undoInstall(forSpace(), record.id);
      const reasonOf = (reason: string) => {
        const key = `teamTemplates.installs.reason.${reason}`;
        const text = tr(key);
        return text.endsWith(key) ? reason : text;
      };
      if (kept.length > 0) {
        const names = kept.map((item) => trVars("teamTemplates.installs.keptItem", { name: item.name, reason: reasonOf(item.reason) })).join("；");
        showToast({ title: trVars("teamTemplates.installs.undoneKept", { removed: removed.length, kept: names }), tone: "info" });
      } else {
        showToast({ title: trCount("teamTemplates.installs.undone", removed.length), tone: "success" });
      }
    } catch (err) {
      showSpaceError("undoInstall", err, templateErrorKey);
    } finally {
      busy.set("");
    }
  }
  const time = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(currentLocale(), { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  };
  return (
    <If when={templateInstallsError() || templateInstalls().length > 0}>
      <Section title={tr("teamTemplates.installs.title")}>
        <If when={!templateInstallsError()} else={<Notice text={tr("teamTemplates.errors.generic")} retry={tr("team.settings.retry")} onRetry={load} />}>
          <Card>
            <Each of={templateInstalls()} key={(record) => record.id}>
              {(record, index) => {
                const newer = () => (!record().undone && (record().latest_version ?? 0) > (record().template_version ?? 1) ? record().latest_version! : null);
                return (
                  <>
                    <If when={index() > 0}>
                      <FullDivider />
                    </If>
                    <View testID={`template-install-row-${record().id}`} style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"], paddingHorizontal: SPACE["3.5"], paddingVertical: SPACE["3"] }}>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
                          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{record().template_name || tr("teamTemplates.installs.unknownTemplate")}</Text>
                          <Hint text={trVars("teamTemplates.installs.version", { version: record().template_version ?? 1 })} color={paint.tertiary()} />
                          <If when={record().undone}>
                            <Chip text={tr("teamTemplates.installs.undoneBadge")} />
                          </If>
                          <If when={newer()}>{(version) => <Chip text={trVars("teamTemplates.installs.newer", { version: version() })} color={paint.warning()} />}</If>
                        </View>
                        <Hint text={trVars("teamTemplates.installs.meta", { name: record().installed_by_name ?? "", time: time(record().installed_at) })} color={paint.tertiary()} />
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingTop: SPACE["1"] }}>
                          <Each of={record().items ?? []} key={(item) => `${item.kind}:${item.id}`}>
                            {(item) => {
                              const kind = templateKind(item().kind);
                              return (
                                <View
                                  tooltip={item().present ? undefined : beatriceTooltip(tr("teamTemplates.installs.gone"))}
                                  style={{ flexDirection: "row", gap: SPACE["1"], paddingHorizontal: SPACE["2"], paddingVertical: 2, borderRadius: RADIUS.full, backgroundColor: paint.chip() }}
                                >
                                  <Hint text={kind ? tr(`teamTemplates.kinds.${kind}`) : item().kind} color={paint.tertiary()} />
                                  <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: item().present ? paint.secondary() : paint.tertiary(), textDecorationLine: item().present ? "none" : "line-through" }}>{item().name}</Text>
                                </View>
                              );
                            }}
                          </Each>
                        </View>
                      </View>
                      <If when={newer()}>
                        <PillButton testID={`team-template-newer-${record().id}`} size="sm" label={tr("teamTemplates.installs.viewNewer")} onPress={() => props.onView(record().template_id)} />
                      </If>
                      <If when={canManage() && !record().undone && record().items?.some((item) => item.present)}>
                        <PillButton testID={`team-template-undo-${record().id}`} size="sm" tone="danger" label={tr("teamTemplates.installs.undo")} loading={busy() === record().id} disabled={busy() !== ""} onPress={() => void undo(record())} />
                      </If>
                    </View>
                  </>
                );
              }}
            </Each>
          </Card>
        </If>
      </Section>
    </If>
  );
}

export function TemplatesPage(): JSX.Element {
  const query = signal("");
  const viewing = signal<TeamTemplateItem | null>(null);
  const installing = signal<TeamTemplateItem | null>(null);
  /** `"new"` for a new template; else the one that gets a new version. */
  const publishing = signal<TeamTemplateItem | "new" | null>(null);
  const load = () => void loadTeamTemplatesAction(connectionMode(), credentials(), forSpace().refreshToken);
  effect(() => {
    load();
    void loadTemplateInstalls(forSpace());
  });
  const shown = () => {
    const words = query().trim().toLowerCase();
    if (!words) return teamTemplates();
    return teamTemplates().filter((template) => [template.name, template.description, template.published_by_name, template.source_space_name].some((text) => text?.toLowerCase().includes(words)));
  };
  const me = () => credentials()?.userId;
  const failed = () => typeof templatesState() === "object";
  async function withdraw(template: TeamTemplateItem): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: trVars("teamTemplates.library.withdrawTitle", { name: template.name }),
      description: tr("teamTemplates.library.withdrawDesc"),
      confirmLabel: tr("teamTemplates.library.withdraw"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await withdrawTemplate(forSpace(), template.id);
      showToast({ title: trVars("teamTemplates.library.withdrawn", { name: template.name }), tone: "success" });
      viewing.set(null);
    } catch (err) {
      showSpaceError("withdrawTemplate", err, templateErrorKey);
    }
  }
  return (
    <View testID="team-settings-templates-tab" style={{ gap: SPACE["6"] }}>
      <If when={canManage()}>
        <Section
          title={tr("teamTemplates.publish.section")}
          aside={<PillButton testID="team-template-publish-open" size="sm" tone="cta" icon="upload" label={tr("teamTemplates.publish.open")} onPress={() => publishing.set("new")} />}
        />
      </If>
      <Section
        title={tr("teamTemplates.library.title")}
        aside={
          <If when={teamTemplates().length > SEARCH_FROM}>
            <View style={{ width: 224 }}>
              <SearchField testID="team-template-search" value={query()} placeholder={tr("teamTemplates.library.search")} onChange={(value) => query.set(value)} />
            </View>
          </If>
        }
      >
        <If when={failed()}>
          <Notice testID="team-templates-error" text={tr("teamTemplates.errors.generic")} retry={tr("team.settings.retry")} onRetry={load} />
        </If>
        <If when={!failed() && shown().length === 0}>
          <Hint
            size={FONT["13"]}
            text={tr(teamTemplates().length > 0 ? "teamTemplates.library.noMatch" : templatesState() === "loading" ? "teamTemplates.loading" : "teamTemplates.library.empty")}
          />
        </If>
        <If when={shown().length > 0}>
          <Card padding={6} gap={2}>
            <Each of={shown()} key={(template) => template.id}>
              {(template) => <TemplateRow template={template()} open={viewing()?.id === template().id} onPress={() => viewing.set(template())} />}
            </Each>
          </Card>
        </If>
      </Section>
      <Installs onView={(id) => viewing.set(teamTemplates().find((template) => template.id === id) ?? null)} />

      <If when={viewing()}>
        {(template) => (
          <TemplateDrawer
            template={template()}
            onClose={() => viewing.set(null)}
            actions={
              <>
                <If when={canManage() && template().source_space_id === spaceId() && canWithdraw(template(), me())}>
                  <PillButton
                    testID="team-template-new-version"
                    label={tr("teamTemplates.library.newVersion")}
                    onPress={() => {
                      publishing.set(template());
                      viewing.set(null);
                    }}
                  />
                </If>
                <If when={canWithdraw(template(), me())}>
                  <PillButton testID="team-template-withdraw" tone="danger" label={tr("teamTemplates.library.withdraw")} onPress={() => void withdraw(template())} />
                </If>
                <If when={canManage()}>
                  <PillButton
                    testID="team-template-install"
                    tone="cta"
                    label={tr("teamTemplates.library.install")}
                    onPress={() => {
                      installing.set(template());
                      viewing.set(null);
                    }}
                  />
                </If>
              </>
            }
          />
        )}
      </If>
      <If when={publishing()}>
        {(target) => <PublishDialog template={target() === "new" ? null : (target() as TeamTemplateItem)} onClose={() => publishing.set(null)} />}
      </If>
      <If when={installing()}>{(template) => <InstallDialog template={template()} onClose={() => installing.set(null)} />}</If>
    </View>
  );
}
