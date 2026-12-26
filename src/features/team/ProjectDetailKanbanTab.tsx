/**
 * [INPUT]:  A project, its issues, and which of them the overview was left for.
 * [OUTPUT]: `ProjectDetailKanbanTab`: them as on the issue pages, first as a board with the steps of the project's workflow as columns and who takes
 *           over at their heads; issues that are there already can be added.
 * [POS]:    `src/features/team/`, in `ProjectDetailPanel.tsx`. Upstream: the tab "issues" of `pages/ProjectDetailPage.tsx`.
 */
import { Scroll, signal, Text, View, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { openCreateIssueDialog } from "../../state/createIssueDialogStore";
import { spaceStatuses, spaceWorkflows } from "../../state/teamSpaceSettingsStore";
import { myIssues, spaceIssues, spaceProjects } from "../../state/teamStore";
import { resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { patchTeamIssue } from "../../transport/team/issuesApi";
import type { TeamIssueSummary } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { resolveActiveSpaceId } from "../../state/app/coreSignals";
import { ColumnHandoff } from "./ColumnHandoff";
import { DialogButton } from "./DialogControls";
import { EmbeddedIssuesView } from "./EmbeddedIssuesView";
import type { GroupDefaults } from "./IssueBoard";
import { TeamDialogShell } from "./TeamDialogShell";
import { TeamEmptyState } from "./TeamNavBits";
import { IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { projectStatuses } from "./issueListActions";
import type { IssueViewFilters } from "./issueViewsModel";
import { projectWorkflow } from "./workflowDraft";

export interface ProjectDrilldown {
  assigneeKey?: string;
  labelId?: string;
}

export function ProjectDetailKanbanTab(props: {
  projectId: () => string;
  drilldownFilter?: () => ProjectDrilldown | null;
  onClearDrilldown?: () => void;
}): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const addExistingOpen = signal(false);
  const addExistingQuery = signal("");
  const addingIssueId = signal<string | null>(null);

  const project = () => spaceProjects().find((other) => other.id === props.projectId()) ?? null;
  const workflow = () => projectWorkflow(spaceWorkflows(), project());
  const archived = () => Boolean(project()?.archived_at);
  const drilldown = () => props.drilldownFilter?.() ?? null;
  const only = (): IssueViewFilters | null => {
    const { assigneeKey, labelId } = drilldown() ?? {};
    return assigneeKey || labelId ? { ...(assigneeKey ? { assignee: [assigneeKey] } : {}), ...(labelId ? { label: [labelId] } : {}) } : null;
  };

  function create(defaults: GroupDefaults = {}): void {
    const { assignee } = defaults;
    openCreateIssueDialog({
      projectId: props.projectId(),
      statusKey: defaults.status,
      ...(defaults.properties ? { properties: defaults.properties } : {}),
      ...(assignee ? { assigneeType: assignee.type, assigneeId: assignee.id, assigneeName: resolveActorName(resolveActiveSpaceId(), assignee.type, assignee.id) } : {}),
    });
  }
  function addExisting(): void {
    addExistingQuery.set("");
    addExistingOpen.set(true);
  }

  const availableExistingIssues = (): TeamIssueSummary[] => {
    const pid = props.projectId();
    const q = addExistingQuery().trim().toLowerCase();
    return spaceIssues().filter((it) => {
      if (it.project_id === pid) return false;
      if (!q) return true;
      return `${it.identifier} ${it.title}`.toLowerCase().includes(q);
    });
  };

  async function handleAttachExistingIssue(issue: TeamIssueSummary): Promise<void> {
    if (addingIssueId()) return;
    const pid = props.projectId();
    if (!pid) return;
    addingIssueId.set(issue.id);
    const prevSpace = spaceIssues();
    const prevMine = myIssues();
    const attachLocal = (it: TeamIssueSummary): TeamIssueSummary =>
      it.id === issue.id ? { ...it, project_id: pid } : it;
    spaceIssues.set(prevSpace.map(attachLocal));
    myIssues.set(prevMine.map(attachLocal));
    try {
      if (connectionMode() === "real" && credentials()) {
        await patchTeamIssue(
          credentials()!,
          issue.id,
          { project_id: pid },
          refreshCurrentCredentials,
          spaceStatuses(),
        );
      }
      showToast({ title: `${tr("team.proj.addedToProject")}: ${issue.identifier}`, tone: "success" });
    } catch (err) {
      spaceIssues.set(prevSpace);
      myIssues.set(prevMine);
      showToast({ title: messageOf(err), tone: "error" });
    } finally {
      addingIssueId.set(null);
    }
  }

  return (
    <View testID="team-project-detail-issues" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      {/* Coming for others begins anew. */}
      <Each of={[JSON.stringify([props.projectId(), only()])]} key={(which) => which}>
        {() => (
          <EmbeddedIssuesView
            testID="team-project-issues"
            viewKey={`team.issues.view.${resolveActiveSpaceId()}.project.${props.projectId()}`}
            holds={(issue) => issue.project_id === props.projectId()}
            fixed="project"
            facetsFixed={{ project: [props.projectId()] }}
            only={only()}
            statuses={projectStatuses(props.projectId())}
            columnExtra={(status, hovered) => <If when={project() && workflow()}><ColumnHandoff project={project()!} workflow={workflow()!} statusKey={status} hovered={hovered()} /></If>}
            extra={() => (
              <>
                <If when={drilldown()}>
                  <DialogButton testID="team-proj-kanban-clear-drilldown" label={tr("team.proj.progress.drilldownClear")} onPress={() => props.onClearDrilldown?.()} />
                </If>
                <If when={!archived()}>
                  <DialogButton testID="team-proj-add-existing-issue" label={tr("team.proj.detail.addExistingIssue")} onPress={addExisting} />
                </If>
              </>
            )}
            empty={() => (
              <TeamEmptyState
                testID="team-project-issues-empty"
                icon="list-todo"
                title={tr("teamProjects.detail.issuesEmpty")}
                action={
                  <If when={!archived()}>
                    <View style={{ flexDirection: "row", gap: SPACE["2"] }}>
                      <DialogButton testID="team-proj-kanban-new-issue" primary label={tr("team.newIssue")} onPress={() => create()} />
                      <DialogButton testID="team-proj-empty-add-existing" label={tr("team.proj.detail.addExistingIssue")} onPress={addExisting} />
                    </View>
                  </If>
                }
              />
            )}
            onCreate={archived() ? undefined : create}
          />
        )}
      </Each>

      {/* Add Existing Issue Picker Modal */}
      <If when={addExistingOpen()}>
        <TeamDialogShell
          testID="team-proj-add-existing-modal"
          escapeId="team-proj-add-existing-modal"
          onClose={() => addExistingOpen.set(false)}
          cardStyle={() => ({
            width: 480,
            maxWidth: "92%",
            maxHeight: "76%",
            padding: SPACE["4"],
            gap: SPACE["3"],
          })}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.proj.addExistingTitle")}
            </Text>
            <Button
              accessibilityLabel={tr("common.close")}
              onPress={() => addExistingOpen.set(false)}
              style={{ width: 24, height: 24, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="x" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
            </Button>
          </View>
          <Input
            autoCorrect={false}
            testID="team-proj-add-existing-search"
            value={addExistingQuery()}
            placeholder={tr("team.proj.addExistingPlaceholder")}
            onChange={({ value }) => addExistingQuery.set(value)}
            style={{
              height: 34,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.lg,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              fontSize: FONT["13"],
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          />
          <Scroll style={{ maxHeight: 300 }} contentStyle={{ gap: SPACE["1.5"] }}>
            <If
              when={availableExistingIssues().length > 0}
              else={
                <View style={{ paddingVertical: SPACE["5"], alignItems: "center" }}>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                    {tr("team.proj.addExistingEmpty")}
                  </Text>
                </View>
              }
            >
              <Each of={availableExistingIssues()} key={(it) => it.id}>
                {(it) => (
                  <Button
                    testID={`team-proj-add-existing-item-${it().id}`}
                    disabled={Boolean(addingIssueId())}
                    onPress={() => void handleAttachExistingIssue(it())}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      paddingHorizontal: SPACE["3"],
                      paddingVertical: SPACE["2"],
                      borderRadius: RADIUS.lg,
                      borderWidth: 1,
                      borderColor: themeColor("border-default", tokens().borderSubtle),
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: SPACE["2"],
                    }}
                  >
                    <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                      <IssueStatusSvgIcon statusKey={it().status_key ?? "backlog"} statusCategory={it().status_category} size={13} />
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {it().identifier}
                      </Text>
                      <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                        {it().title}
                      </Text>
                    </View>
                    <Icon name="plus" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                  </Button>
                )}
              </Each>
            </If>
          </Scroll>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: SPACE["1"] }}>
            <Button
              testID="team-proj-add-existing-create-new"
              onPress={() => {
                addExistingOpen.set(false);
                openCreateIssueDialog({ projectId: props.projectId() });
              }}
              hoverStyle={{ opacity: 0.8 }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {`+ ${tr("team.newIssue")}`}
              </Text>
            </Button>
            <Button
              onPress={() => addExistingOpen.set(false)}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 30,
                paddingHorizontal: SPACE["3.5"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("common.close")}
              </Text>
            </Button>
          </View>
        </TeamDialogShell>
      </If>
    </View>
  );
}
