/**
 * [INPUT]:  CreateIssueDialog form state, picker/status/member/project/label catalogs, and attachment tray hooks.
 * [OUTPUT]: `localSourcePreview`, `CreateIssueDraftAndDuplicateBanners`, `CreateIssuePickerToolbar`, and `CreateIssueFooterBar` for `CreateIssueDialog.tsx`.
 * [POS]:    `src/features/team/` (deferred `TeamWorkspace` chunk).
 */
import { platform, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, DigitsInput } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { activeSpaceId, issuesById } from "../../state/appStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type {
  SourceContextPreview,
  TeamEmployeeDetail,
  TeamIssueSummary,
  TeamLabelEntry,
  TeamProjectDetail,
  TeamSpaceMember,
  TeamSquadDetail,
} from "../../transport/types";
import {
  CreateAssigneePicker,
  CreateDatePicker,
  CreateLabelPicker,
  CreateParentPicker,
  CreatePriorityPicker,
  CreateProjectPicker,
  CreateStatusPicker,
  type CreateAssigneeValue,
  type CreatePickerId,
  type CreateStatusChoice,
} from "./CreateIssuePickers";
import { getSpaceCreateFields } from "./spaceSettingsModel";
import { TeamAttachmentChipTray, type TrayUploads, type UploadedTeamAttachment } from "./teamAttachmentUpload";

/** Demo stand-in for the server's preview, from the issue already on screen. */
export function localSourcePreview(commentId: string): SourceContextPreview {
  const issue = Object.values(issuesById()).find((it) => it.comments.some((c) => c.id === commentId));
  const anchor = issue?.comments.find((c) => c.id === commentId);
  if (!issue || !anchor) throw new Error("comment not found");
  const root = anchor.thread_root_id || anchor.id;
  const thread = issue.comments.filter(
    (c) => (c.thread_root_id || c.id) === root && c.created_at <= anchor.created_at,
  );
  return {
    source_issue: {
      id: issue.id,
      identifier: issue.identifier,
      title: issue.title,
      description: issue.description || null,
      attachments: [],
    },
    comment_thread: thread.map((c) => ({
      id: c.id,
      parent_id: c.parent_id ?? null,
      content: c.content,
      author: { type: c.author_type, id: c.author_id ?? "", name: c.author_name },
      created_at: c.created_at,
      attachments: [],
    })),
    anchor_comment_id: commentId,
    capture_token: "",
  };
}

export function CreateIssueDraftAndDuplicateBanners(props: {
  draftRestored: () => boolean;
  onDiscardDraft: () => void;
  duplicateConflict: () => { id: string; identifier: string; title: string } | null;
  anchorCommentId?: string;
  onOpenDuplicate: (id: string) => void;
  onCreateAnyway: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <>
      <If when={props.draftRestored()}>
        <View
          testID="team-create-draft-banner"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: SPACE["2.5"],
            paddingVertical: SPACE["1.5"],
            borderRadius: RADIUS.md,
            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            gap: SPACE["2"],
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.create.draftRestored")}
          </Text>
          <Button
            testID="team-create-draft-discard"
            onPress={props.onDiscardDraft}
            style={{ paddingHorizontal: 6, paddingVertical: 2 }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive) }}>
              {tr("team.create.draftDiscard")}
            </Text>
          </Button>
        </View>
      </If>
      <If when={props.duplicateConflict()}>
        {(dup) => (
          <View
            testID="team-create-duplicate-banner"
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              paddingHorizontal: SPACE["2.5"],
              paddingVertical: SPACE["2"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("warning-accent", tokens().warning),
              backgroundColor: themeColor("warning-bg-soft", tokens().surfaceCard),
              gap: SPACE["2"],
            }}
          >
            <Text style={{ flex: 1, fontSize: FONT.xs, color: themeColor("warning-fg", tokens().warning) }}>
              {trVars("team.create.duplicateTitle", {
                ref: `${dup().identifier ? `${dup().identifier} ` : ""}${dup().title}`,
              })}
            </Text>
            <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
              <Button
                testID="team-create-open-duplicate-btn"
                onPress={() => props.onOpenDuplicate(dup().id)}
                style={{
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: 3,
                  borderRadius: RADIUS.md,
                  borderWidth: 1,
                  borderColor: themeColor("warning-accent", tokens().warning),
                }}
              >
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                  {tr("team.create.openDuplicate")}
                </Text>
              </Button>
              <If when={!props.anchorCommentId}>
                <Button
                  testID="team-create-allow-duplicate-btn"
                  onPress={props.onCreateAnyway}
                  style={{
                    paddingHorizontal: SPACE["2"],
                    paddingVertical: 3,
                    borderRadius: RADIUS.md,
                    backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
                    {tr("team.create.createAnyway")}
                  </Text>
                </Button>
              </If>
            </View>
          </View>
        )}
      </If>
    </>
  );
}

export function CreateIssuePickerToolbar(props: {
  mode: () => "manual" | "agent";
  anchorCommentId?: string;
  activePicker: () => CreatePickerId | null;
  onTogglePicker: (id: CreatePickerId, next: boolean) => void;
  statusKey: () => string;
  statuses: () => CreateStatusChoice[];
  selectedProjectName: () => string | null;
  onSelectStatus: (k: string) => void;
  priority: () => TeamIssueSummary["priority"];
  onSelectPriority: (p: TeamIssueSummary["priority"]) => void;
  assignee: () => CreateAssigneeValue | null;
  members: () => TeamSpaceMember[];
  employees: () => TeamEmployeeDetail[];
  squads: () => TeamSquadDetail[];
  onSelectAssignee: (next: CreateAssigneeValue | null) => void;
  projectId: () => string | null;
  projects: () => TeamProjectDetail[];
  onSelectProject: (pid: string | null) => void;
  parentId: () => string | null;
  issues: () => TeamIssueSummary[];
  onSelectParent: (pid: string | null) => void;
  stageText: () => string;
  onStageChange: (digits: string) => void;
  labelIds: () => string[];
  labels: () => TeamLabelEntry[];
  onToggleLabel: (lid: string) => void;
  startDate: () => string | null;
  onSelectStartDate: (iso: string | null) => void;
  dueDate: () => string | null;
  onSelectDueDate: (iso: string | null) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const fields = () => getSpaceCreateFields(activeSpaceId() || "space-eng");
  const showField = (field: string) =>
    props.mode() === "manual"
      ? (fields().manual as readonly string[]).includes(field)
      : (fields().quick as readonly string[]).includes(field);

  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: SPACE["1"],
        paddingHorizontal: SPACE["4"],
        paddingVertical: SPACE["2"],
        borderTopWidth: 1,
        borderColor: themeColor("border-default", tokens().borderSubtle),
      }}
    >
      <If when={props.mode() === "manual" && showField("status")}>
        <CreateStatusPicker
          open={props.activePicker() === "status"}
          onOpenChange={(v) => props.onTogglePicker("status", v)}
          value={props.statusKey()}
          statuses={props.statuses()}
          projectName={props.selectedProjectName()}
          onSelect={props.onSelectStatus}
        />
      </If>
      <If when={showField("priority")}>
        <CreatePriorityPicker
          open={props.activePicker() === "priority"}
          onOpenChange={(v) => props.onTogglePicker("priority", v)}
          value={props.priority()}
          onSelect={props.onSelectPriority}
        />
      </If>
      <If when={props.mode() === "manual" && showField("assignee")}>
        <CreateAssigneePicker
          open={props.activePicker() === "assignee"}
          onOpenChange={(v) => props.onTogglePicker("assignee", v)}
          value={props.assignee()}
          members={props.members()}
          employees={props.employees()}
          squads={props.squads()}
          onSelect={props.onSelectAssignee}
        />
      </If>
      <If when={showField("project")}>
        <CreateProjectPicker
          open={props.activePicker() === "project"}
          onOpenChange={(v) => props.onTogglePicker("project", v)}
          value={props.projectId()}
          projects={props.projects()}
          onSelect={props.onSelectProject}
        />
      </If>
      <If when={props.mode() === "manual" && !props.anchorCommentId}>
        <CreateParentPicker
          open={props.activePicker() === "parent"}
          onOpenChange={(v) => props.onTogglePicker("parent", v)}
          value={props.parentId()}
          issues={props.issues()}
          onSelect={props.onSelectParent}
        />
      </If>
      <If when={props.mode() === "manual" && Boolean(props.parentId())}>
        <DigitsInput
          testID="team-new-issue-stage"
          label={tr("team.issues.stage.field")}
          value={props.stageText()}
          placeholder={tr("team.issues.stage.field")}
          onChange={props.onStageChange}
          style={{
            width: 64,
            height: 28,
            paddingHorizontal: SPACE["2"],
            borderWidth: 0,
            borderRadius: RADIUS.md,
            backgroundColor: "transparent",
            fontSize: FONT.xs,
            color: themeColor("text-primary", tokens().textPrimary),
            placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
          }}
        />
      </If>
      <If when={props.mode() === "manual" && showField("labels")}>
        <CreateLabelPicker
          open={props.activePicker() === "label"}
          onOpenChange={(v) => props.onTogglePicker("label", v)}
          value={props.labelIds()}
          labels={props.labels()}
          onToggle={props.onToggleLabel}
        />
      </If>
      <If when={props.mode() === "manual" && showField("start_date")}>
        <CreateDatePicker
          testIDPrefix="team-new-issue-start-date"
          icon="calendar-days"
          placeholder={tr("team.create.startDate")}
          open={props.activePicker() === "startDate"}
          onOpenChange={(v) => props.onTogglePicker("startDate", v)}
          value={props.startDate()}
          onSelect={props.onSelectStartDate}
        />
      </If>
      <If when={showField("due_date")}>
        <CreateDatePicker
          testIDPrefix="team-new-issue-due-date"
          icon="calendar"
          placeholder={tr("team.create.dueDate")}
          open={props.activePicker() === "dueDate"}
          onOpenChange={(v) => props.onTogglePicker("dueDate", v)}
          value={props.dueDate()}
          onSelect={props.onSelectDueDate}
        />
      </If>
    </View>
  );
}

export function CreateIssueFooterBar(props: {
  mode: () => "manual" | "agent";
  createAnother: () => boolean;
  canSubmit: () => boolean;
  uploads: TrayUploads;
  pendingAttachments: () => UploadedTeamAttachment[];
  onAttachFiles: () => void;
  onRemoveAttachment: (id: string) => void;
  onToggleMode: () => void;
  onToggleCreateAnother: () => void;
  onSubmit: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const submitKeyLabel = () => (platform.os === "macos" ? "⌘ ↵" : "Ctrl ↵");

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["3"],
        paddingHorizontal: SPACE["5"],
        paddingTop: SPACE["1.5"],
        paddingBottom: SPACE["4"],
      }}
    >
      <Button
        testID="team-new-issue-attach-btn"
        accessibilityLabel={tr("team.create.attach")}
        tooltip={beatriceTooltip(tr("team.create.attach"))}
        onPress={props.onAttachFiles}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{
          width: 30,
          height: 30,
          borderRadius: RADIUS.md,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="paperclip" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
      </Button>

      <View style={{ flex: 1, minWidth: 0 }}>
        <TeamAttachmentChipTray
          testIDPrefix="team-new-issue"
          uploads={props.uploads}
          items={props.pendingAttachments}
          onRemove={props.onRemoveAttachment}
        />
      </View>

      <Button
        testID="team-new-issue-agent-mode-btn"
        onPress={props.onToggleMode}
        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
        style={{
          height: 30,
          paddingHorizontal: SPACE["2.5"],
          borderRadius: RADIUS.full,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["1.5"],
        }}
      >
        <Icon name="arrow-left-right" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {props.mode() === "agent" ? tr("team.create.toManual") : tr("team.create.toAgent")}
        </Text>
      </Button>

      <Button
        testID="team-new-issue-create-another"
        onPress={props.onToggleCreateAnother}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
        }}
      >
        <View
          style={{
            width: 36,
            height: 20,
            borderRadius: RADIUS.full,
            padding: 2,
            backgroundColor: props.createAnother()
              ? themeColor("accent-cta-bg-pure", tokens().accentBg)
              : themeColor("text-tertiary", "#8C8C8A"),
            justifyContent: "center",
            alignItems: props.createAnother() ? "flex-end" : "flex-start",
          }}
        >
          <View
            style={{
              width: 16,
              height: 16,
              borderRadius: RADIUS.full,
              backgroundColor: "#ffffff",
            }}
          />
        </View>
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {tr("team.create.createAnother")}
        </Text>
      </Button>

      <Button
        testID="team-new-issue-submit"
        onPress={props.onSubmit}
        hoverStyle={props.canSubmit() ? { opacity: 0.92 } : undefined}
        style={{
          height: 36,
          paddingHorizontal: 18,
          borderRadius: RADIUS.full,
          backgroundColor: props.canSubmit()
            ? themeColor("accent-cta-bg-pure", tokens().accentBg)
            : themeColor("text-tertiary", "#8C8C8A"),
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
        }}
      >
        <Text
          style={{
            fontSize: FONT["13"],
            fontWeight: WEIGHT.medium,
            color: "#ffffff",
          }}
        >
          {props.mode() === "agent" ? tr("team.create.quickSubmit") : tr("team.create.submit")}
        </Text>
        <Text
          style={{
            fontSize: FONT["11"],
            color: "#ffffff",
            opacity: 0.88,
          }}
        >
          {submitKeyLabel()}
        </Text>
      </Button>
    </View>
  );
}
