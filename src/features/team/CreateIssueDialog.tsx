/**
 * INPUT:  Global `createIssueDialogOpen` / `createIssueDialogDefaults` from `createIssueDialogStore`,
 *         active space catalog (statuses, members, employees, squads, projects, issues, labels),
 *         and Control Plane `POST /team/v1/spaces/{spaceId}/issues` via `createIssueInActiveSpace`.
 * OUTPUT: Centered global `CreateIssueDialogHost` matching Electron 2.2.1 (`#59` compact, `#83` expanded,
 *         `#77–#82` mutually-exclusive Status/Priority/Assignee/Project/Parent/Labels/Date pickers,
 *         `D-215` pre-create trigger preview hint, `继续创建` toggle, `用数字员工创建` mode switch,
 *         `Ctrl/Cmd+Enter` submit, and `pushModalEscape` global Escape layering).
 * POS:    Global Team Create Issue modal (`src/features/team/`).
 */
import { cleanup, effect, linkedSignal, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSelect, beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  activeSpace,
  activeTeamNav,
  addServerIssue,
  connectionMode,
  createIssueInActiveSpace,
  credentials,
  issuesById,
  openIssue,
  refreshCurrentCredentials,
} from "../../state/appStore";
import {
  clearCreateIssueDraft,
  getCreateIssueDraft,
  saveCreateIssueDraft,
} from "../../state/createIssueDraftStore";
import {
  closeCreateIssueDialog,
  createIssueDialogDefaults,
  createIssueDialogOpen,
} from "../../state/createIssueDialogStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { HostWindow, shownHere } from "../../state/frontWindow";
import { announceIssueDispatch, workflowHandlerFor } from "../../state/issueWriteGuard";
import { spaceCustomProperties } from "../../state/teamP1Store";
import { spaceLabels, spaceMembers, spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { spaceEmployees, spaceIssues, spaceProjects, spaceSquads } from "../../state/teamStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { fetchTeamIssueDetail } from "../../transport/teamClient";
import {
  createSubIssueFromComment,
  fetchCommentSubIssuePreview,
  previewSpaceIssueTriggers,
  quickCreateSpaceIssue,
} from "../../transport/teamP2/issuesInboxApi";
import type { TeamIssueDetail, TeamIssueSummary, TeamSpaceMember } from "../../transport/types";
import { CopyParentFieldsButton, customPropertyText, parentCopyFields, type ParentCopyField } from "./CopyParentFields";
import {
  resolveCreateStatusChoices,
  type CreateAssigneeValue,
  type CreatePickerId,
} from "./CreateIssuePickers";
import {
  CreateIssueDraftAndDuplicateBanners,
  CreateIssueFooterBar,
  CreateIssuePickerToolbar,
  localSourcePreview,
} from "./CreateIssueDialogParts";
import { parseStage } from "./issueStages";
import { SourceContextPreviewCard, type SourcePreviewState } from "./SourceContextViews";
import { describeSourceFailure, isSourceContextError, sourceContextChanged } from "./sourceContextModel";
import { TeamDialogShell } from "./TeamDialogShell";
import { TeamAvatarBadge } from "./TeamNavBits";
import {
  createTrayUploads,
  type UploadedTeamAttachment,
  stillIn,
} from "./teamAttachmentUpload";
import { RichTextField, type FieldFiles } from "./RichTextField";
import { messageOf } from "../../utils/errors";
import { registerAccountResetHook, resolveActiveSpaceId } from "../../state/app/coreSignals";

/** Hosts in each window: the board brings one of its own where there is none. */
const dialogHosts = new Set<string>();

/** Those a text shows: it may be kept as a draft, and sent by a later dialog. */
const filesInTexts = signal<UploadedTeamAttachment[]>([]);
registerAccountResetHook(() => filesInTexts.set([]));

export function CreateIssueDialogHost() {
  const window = HostWindow();
  const isOwner = !dialogHosts.has(window);
  if (isOwner) dialogHosts.add(window);
  cleanup(() => {
    if (isOwner) dialogHosts.delete(window);
  });
  const open = shownHere(createIssueDialogOpen);

  return (
    <If when={isOwner && open()}>
      <CreateIssueDialogInner />
    </If>
  );
}

function CreateIssueDialogInner() {
  const defs = createIssueDialogDefaults();
  const hasExplicitDefaults = Boolean(
    defs.title ||
      defs.description ||
      defs.statusKey ||
      defs.priority ||
      defs.assigneeId ||
      defs.projectId ||
      defs.parentId ||
      defs.anchorCommentId ||
      defs.properties,
  );
  /** Creating from a comment: a digital employee writes it by default, and the parent cannot change. */
  const anchorCommentId = defs.anchorCommentId;
  const initialSpaceId = resolveActiveSpaceId();
  const restored = !hasExplicitDefaults ? getCreateIssueDraft(initialSpaceId) : null;
  const tokens = () => activeTheme().tokens;
  const expanded = signal(false);
  const mode = signal<"manual" | "agent">(anchorCommentId ? "agent" : (restored?.mode ?? "manual"));
  const titleDraft = signal(defs.title ?? restored?.title ?? "");
  const descDraft = signal(defs.description ?? restored?.description ?? "");
  const agentPrompt = signal((anchorCommentId ? defs.title : restored?.agentPrompt) ?? "");
  const statusKey = signal(defs.statusKey || restored?.statusKey || "todo");
  const priority = signal<TeamIssueSummary["priority"]>(defs.priority ?? restored?.priority ?? "none");
  const assignee = signal<CreateAssigneeValue | null>(
    defs.assigneeType && defs.assigneeId
      ? { type: defs.assigneeType, id: defs.assigneeId, name: defs.assigneeName ?? defs.assigneeId }
      : restored?.assignee ?? null,
  );
  const projectId = signal<string | null>(defs.projectId ?? restored?.projectId ?? null);
  const parentId = signal<string | null>(defs.parentId ?? restored?.parentId ?? null);
  const stageText = signal("");
  const labelIds = signal<string[]>(restored?.labelIds ?? []);
  const startDate = signal<string | null>(restored?.startDate ?? null);
  const dueDate = signal<string | null>(restored?.dueDate ?? null);
  /** Custom property values copied from the parent. */
  const properties = signal<Record<string, unknown>>({ ...defs.properties });
  const parentDetail = linkedSignal<TeamIssueDetail | null>(() => {
    const id = parentId();
    return id ? (untracked(issuesById)[id] ?? null) : null;
  });
  const source = signal<SourcePreviewState>({ preview: null, loading: Boolean(anchorCommentId), error: null });
  const submitError = signal("");
  const createAnother = signal(false);
  const activePicker = signal<CreatePickerId | null>(null);
  const remoteTriggerPreview = signal<{ key: string; count: number } | null>(null);
  const draftRestoredBanner = signal(Boolean(restored));
  const duplicateConflict = signal<{ id: string; identifier: string; title: string } | null>(null);
  const submitting = signal(false);
  const uploads = createTrayUploads();
  const pendingAttachments = signal<UploadedTeamAttachment[]>([]);
  const agentExecutorId = signal<string>("");
  const titleInputRef = signal<ViewRef | null>(null);
  let triggerPreviewGen = 0;
  let focusTimer: ReturnType<typeof setTimeout> | null = null;
  let live = true;
  const scheduleTitleFocus = (): void => {
    if (focusTimer !== null) clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      focusTimer = null;
      if (live) titleInputRef()?.focus();
    }, 0);
  };
  scheduleTitleFocus();

  cleanup(() => {
    live = false;
    triggerPreviewGen += 1;
    if (focusTimer !== null) {
      clearTimeout(focusTimer);
      focusTimer = null;
    }
  });

  async function loadSource(): Promise<void> {
    if (!anchorCommentId) return;
    source.set({ preview: null, loading: true, error: null });
    try {
      const creds = credentials();
      const preview =
        connectionMode() === "real" && creds
          ? await fetchCommentSubIssuePreview(creds, anchorCommentId, refreshCurrentCredentials)
          : localSourcePreview(anchorCommentId);
      if (live) source.set({ preview, loading: false, error: null });
    } catch (error) {
      if (live) source.set({ preview: null, loading: false, error });
    }
  }
  void loadSource();

  /** The picker only knows summaries; copying needs the parent's custom properties. */
  async function loadParent(id: string | null): Promise<void> {
    const cached = id ? (untracked(issuesById)[id] ?? null) : null;
    const creds = credentials();
    if (!id || cached || connectionMode() !== "real" || !creds) return;
    try {
      const detail = await fetchTeamIssueDetail(creds, id, refreshCurrentCredentials);
      if (live && parentId() === id) parentDetail.set(detail);
    } catch (err) {
      reportSilentError("team.create.loadParent", err);
    }
  }
  let shownParentId: string | null = null;
  effect(() => {
    const id = parentId();
    if (id === shownParentId) return;
    shownParentId = id;
    void loadParent(id);
  });

  const memberName = (ref: string): string | undefined => {
    const id = /^member:(.+)$/.exec(ref)?.[1];
    const member = id ? membersList().find((m) => m.user_id === id) : undefined;
    return member && (member.display_name || member.username);
  };
  const copyableFields = () => {
    const parent = parentDetail();
    return parent ? parentCopyFields(parent, labelsList(), spaceCustomProperties(), memberName) : [];
  };
  function copyFromParent(picked: ParentCopyField[]): void {
    for (const { patch } of picked) {
      if (patch.priority) priority.set(patch.priority);
      if (patch.labelIds) labelIds.set(patch.labelIds);
      if (patch.startDate) startDate.set(patch.startDate);
      if (patch.dueDate) dueDate.set(patch.dueDate);
      if (patch.properties) properties.set({ ...properties(), ...patch.properties });
    }
  }
  const copiedProperties = () => spaceCustomProperties().filter((p) => properties()[p.id] !== undefined);

  const spId = resolveActiveSpaceId;

  // B7: Autosave per-space draft in memory when opened without pre-filled defaults
  effect(() => {
    if (hasExplicitDefaults) return;
    const sp = spId();
    const t = titleDraft();
    const d = descDraft();
    const p = agentPrompt();
    const m = mode();
    const st = statusKey();
    const pr = priority();
    const pid = projectId();
    const par = parentId();
    const lbs = labelIds();
    const sd = startDate();
    const dd = dueDate();
    const asg = assignee();
    let alive = true;
    queueMicrotask(() => {
      if (!alive || !live) return;
      saveCreateIssueDraft(sp, {
        mode: m,
        title: t,
        description: d,
        agentPrompt: p,
        statusKey: st,
        priority: pr,
        projectId: pid,
        parentId: par,
        labelIds: lbs,
        startDate: sd,
        dueDate: dd,
        assignee: asg,
      });
    });
    return () => {
      alive = false;
    };
  });

  function discardRestoredDraft(): void {
    clearCreateIssueDraft(spId());
    draftRestoredBanner.set(false);
    duplicateConflict.set(null);
    titleDraft.set("");
    descDraft.set("");
    agentPrompt.set("");
    statusKey.set("todo");
    priority.set("none");
    assignee.set(null);
    projectId.set(null);
    parentId.set(null);
    labelIds.set([]);
    startDate.set(null);
    dueDate.set(null);
  }
  const statusChoices = () => resolveCreateStatusChoices(spaceStatuses());
  const membersList = (): TeamSpaceMember[] => {
    const direct = spaceMembers();
    if (direct.length > 0) return direct;
    const cat = getSpaceCatalog(spId());
    const fromCat = Object.values(cat.members).map<TeamSpaceMember>((m) => ({
      user_id: m.id,
      username: m.name,
      display_name: m.display_name || m.name,
      role: "member",
    }));
    if (fromCat.length > 0) return fromCat;
    const creds = credentials();
    if (creds?.userId) {
      return [
        {
          user_id: creds.userId,
          username: creds.username || creds.displayName || "Member",
          display_name: creds.displayName || creds.username || "Member",
          role: "owner",
        },
      ];
    }
    return [];
  };
  const labelsList = () => {
    const direct = spaceLabels();
    if (direct.length > 0) return direct;
    return Object.values(getSpaceCatalog(spId()).labels);
  };
  const selectedProjectName = () => {
    const pid = projectId();
    return pid ? (spaceProjects().find((p) => p.id === pid)?.name ?? null) : null;
  };

  // D-215: async Real-mode trigger preview (Demo/parked derived purely without effect writes)
  const triggerKey = () => {
    const asg = assignee();
    return `${spId()}:${mode()}:${statusKey()}:${projectId() ?? ""}:${asg ? `${asg.type}:${asg.id}` : ""}`;
  };

  effect(() => {
    const asg = assignee();
    const st = statusKey();
    const pid = projectId();
    const sp = spId();
    const creds = credentials();
    const connMode = connectionMode();
    const key = triggerKey();
    if (mode() !== "manual" || !asg || (asg.type !== "employee" && asg.type !== "squad") || !sp) {
      triggerPreviewGen += 1;
      return;
    }
    if (connMode !== "real" || !creds) return;
    const parked = st === "backlog" || st === "done" || st === "cancelled";
    const gen = ++triggerPreviewGen;
    void previewSpaceIssueTriggers(
      creds,
      sp,
      {
        is_create: true,
        status: st,
        assignee_type: asg.type,
        assignee_id: asg.id,
        project_id: pid,
      },
      refreshCurrentCredentials,
    )
      .then((res) => {
        if (!live || gen !== triggerPreviewGen || spId() !== sp) return;
        remoteTriggerPreview.set({ key, count: res.total_count });
      })
      .catch(() => {
        if (!live || gen !== triggerPreviewGen) return;
        remoteTriggerPreview.set({ key, count: parked ? 0 : 1 });
      });
  });

  const triggerHint = (): string | null => {
    const asg = assignee();
    if (mode() !== "manual") return null;
    if (!asg) {
      const handler = workflowHandlerFor(projectId(), statusKey());
      return handler
        ? trVars("team.issues.handoff.createHint", { name: resolveActorName(spId(), handler.type, handler.id) })
        : null;
    }
    if (asg.type !== "employee" && asg.type !== "squad") return null;
    const st = statusKey();
    const parked = st === "backlog" || st === "done" || st === "cancelled";
    const remote = remoteTriggerPreview();
    const cnt = remote && remote.key === triggerKey() ? remote.count : parked ? 0 : 1;
    if (parked || cnt === 0) return tr("team.issues.createHintParked");
    return trVars("team.issues.createHintWillStart", { name: asg.name });
  };

  /** Who can write the issue: employees by plain id, squads as `squad:<id>` when their leader can be invoked. */
  const executors = (): Array<{ value: string; label: string; description?: string }> => {
    const usable = spaceEmployees().filter((e) => !e.archived_at && e.status !== "archived" && e.can_invoke !== false);
    return [
      ...usable.map((e) => ({ value: e.id, label: e.display_name })),
      ...spaceSquads()
        .filter((s) => !s.archived_at && usable.some((e) => e.id === s.leader_id))
        .map((s) => ({ value: `squad:${s.id}`, label: s.name, description: tr("team.mention.squad") })),
    ];
  };
  const effectiveAgentExecutorId = () => {
    const list = executors();
    const asg = assignee();
    const seeded = asg?.type === "squad" ? `squad:${asg.id}` : asg?.type === "employee" ? asg.id : "";
    return [agentExecutorId(), seeded].find((id) => id && list.some((e) => e.value === id)) ?? list[0]?.value ?? "";
  };

  const uploadPlace = () => ({
    mode: connectionMode(),
    creds: credentials(),
    spaceId: spId(),
    refreshToken: refreshCurrentCredentials,
  });
  const besideText = (file: UploadedTeamAttachment): void => pendingAttachments.update((list) => [...list, file]);
  const handleAttachFiles = (): Promise<void> => uploads.pick(uploadPlace(), besideText);
  /** Some are on their way into the text. */
  const embedding = signal(false);
  const fieldFiles: FieldFiles = {
    place: uploadPlace,
    embedded: (file) => filesInTexts.update((list) => [...list, file]),
    beside: (files) => void uploads.add(files, uploadPlace(), besideText),
  };

  const canSubmit = () => {
    if (submitting() || activeSpace()?.role === "guest") return false;
    if (anchorCommentId && !source().preview) return false;
    return mode() === "agent" ? Boolean(agentPrompt().trim()) : Boolean(titleDraft().trim());
  };

  /** The source can change between preview and submit; the dialog then shows it afresh for a second look. */
  function reportSubmitFailure(err: unknown): void {
    if (!isSourceContextError(err)) {
      showToast({ title: messageOf(err), tone: "error" });
      return;
    }
    submitError.set(describeSourceFailure(err).message);
    if (sourceContextChanged(err)) void loadSource();
  }

  async function handleSubmit(allowDuplicate = false): Promise<void> {
    if (!canSubmit()) {
      titleInputRef()?.focus();
      return;
    }
    if (uploads.busy() || embedding()) {
      submitError.set(tr("team.comment.uploadBlocked"));
      return;
    }
    duplicateConflict.set(null);
    submitError.set("");
    const submitSpaceId = spId();
    const attachmentIds = pendingAttachments().map((a) => a.id);
    const inlineIds = stillIn(mode() === "agent" ? agentPrompt() : descDraft(), filesInTexts());
    if (mode() === "agent") {
      const execId = effectiveAgentExecutorId();
      if (connectionMode() === "real" && !execId) {
        showToast({ title: tr("team.create.agentExecutorRequired"), tone: "error" });
        return;
      }
      submitting.set(true);
      activePicker.set(null);
      try {
        const prompt = agentPrompt().trim();
        const creds = credentials();
        if (connectionMode() === "real" && creds) {
          const squadId = /^squad:(.+)$/.exec(execId)?.[1];
          const quickCreate = {
            ...(squadId ? { squad_id: squadId } : { employee_id: execId }),
            prompt,
            ...(projectId() ? { project_id: projectId()! } : {}),
            ...(priority() !== "none" ? { priority: priority() } : {}),
            ...(dueDate() ? { due_date: dueDate()! } : {}),
            ...(attachmentIds.length > 0 ? { attachment_ids: attachmentIds } : {}),
            ...(inlineIds.length > 0 ? { inline_attachment_ids: inlineIds } : {}),
          };
          if (anchorCommentId) {
            await createSubIssueFromComment(
              creds,
              anchorCommentId,
              { mode: "agent", capture_token: source().preview?.capture_token ?? "", quick_create: quickCreate },
              refreshCurrentCredentials,
            );
          } else {
            await quickCreateSpaceIssue(
              creds,
              spId(),
              { ...quickCreate, ...(parentId() ? { parent_issue_id: parentId()! } : {}) },
              refreshCurrentCredentials,
            );
          }
        } else {
          await createIssueInActiveSpace(prompt.slice(0, 80), priority(), statusKey(), {
            description: prompt,
            projectId: projectId(),
            parentId: parentId(),
            dueDate: dueDate(),
            assigneeType: execId ? "employee" : null,
            assigneeId: execId || null,
            assigneeName: executors().find((e) => e.value === execId)?.label ?? null,
            attachmentIds: attachmentIds.length > 0 ? attachmentIds : undefined,
            inlineAttachmentIds: inlineIds,
            openAfterCreate: false,
          });
        }
        clearCreateIssueDraft(submitSpaceId);
        if (!live) return;
        draftRestoredBanner.set(false);
        showToast({ title: tr("team.create.quickCreated"), tone: "success" });
        if (createAnother()) {
          agentPrompt.set("");
          pendingAttachments.set([]);
          priority.set("none");
          projectId.set(null);
          dueDate.set(null);
          scheduleTitleFocus();
        } else {
          closeCreateIssueDialog({ restoreFocus: false });
        }
      } catch (err) {
        if (live) reportSubmitFailure(err);
      } finally {
        if (live) submitting.set(false);
      }
      return;
    }
    const rawTitle = titleDraft().trim();
    if (!allowDuplicate && connectionMode() === "demo") {
      const normalizedTitle = rawTitle.toLowerCase();
      const dup = spaceIssues().find(
        (it) =>
          !it.archived_at &&
          it.status_category !== "done" &&
          it.status_category !== "closed" &&
          it.status_key !== "done" &&
          it.status_key !== "cancelled" &&
          (it.project_id ?? null) === (projectId() ?? null) &&
          (it.parent_issue_id ?? null) === (parentId() ?? null) &&
          it.title.trim().toLowerCase() === normalizedTitle,
      );
      if (dup) {
        duplicateConflict.set({ id: dup.id, identifier: dup.identifier, title: dup.title });
        return;
      }
    }
    submitting.set(true);
    activePicker.set(null);
    try {
      const asg = assignee();
      const rawDesc = descDraft().trim();
      const creds = credentials();
      const createFromComment = async (commentId: string) => {
        const raw = await createSubIssueFromComment(
          creds!,
          commentId,
          {
            mode: "manual",
            capture_token: source().preview?.capture_token ?? "",
            issue: {
              title: rawTitle,
              description: rawDesc,
              status: statusKey(),
              priority: priority(),
              project_id: projectId(),
              assignee_type: asg?.type ?? null,
              assignee_id: asg?.id ?? null,
              stage: parseStage(stageText()),
              start_date: startDate(),
              due_date: dueDate(),
              label_ids: labelIds(),
              attachment_ids: attachmentIds,
              inline_attachment_ids: inlineIds,
              properties: properties(),
            },
          },
          refreshCurrentCredentials,
        );
        announceIssueDispatch(raw, String(raw.identifier ?? ""));
        return addServerIssue(raw);
      };
      const created =
        anchorCommentId && connectionMode() === "real" && creds
          ? await createFromComment(anchorCommentId)
          : await createIssueInActiveSpace(rawTitle, priority(), statusKey(), {
              description: rawDesc || undefined,
              projectId: projectId(),
              parentId: parentId(),
              stage: parentId() ? parseStage(stageText()) : null,
              startDate: startDate(),
              dueDate: dueDate(),
              labelIds: labelIds().length > 0 ? labelIds() : undefined,
              attachmentIds: attachmentIds.length > 0 ? attachmentIds : undefined,
              inlineAttachmentIds: inlineIds,
              assigneeType: asg ? asg.type : null,
              assigneeId: asg ? asg.id : null,
              assigneeName: asg ? asg.name : null,
              allowDuplicate,
              properties: Object.keys(properties()).length > 0 ? properties() : undefined,
              openAfterCreate: false,
            });
      clearCreateIssueDraft(submitSpaceId);
      if (!live) return;
      draftRestoredBanner.set(false);
      duplicateConflict.set(null);
      if (created) {
        showToast({ title: `${created.identifier} · ${created.title}`, tone: "success" });
      }
      if (createAnother()) {
        titleDraft.set("");
        descDraft.set("");
        agentPrompt.set("");
        pendingAttachments.set([]);
        priority.set("none");
        projectId.set(null);
        labelIds.set([]);
        startDate.set(null);
        dueDate.set(null);
        properties.set({});
        scheduleTitleFocus();
      } else {
        closeCreateIssueDialog({ restoreFocus: false });
      }
    } catch (err) {
      if (!live) return;
      const apiErr = err as {
        status?: number;
        code?: string;
        data?: { issue?: { id?: string; identifier?: string; title?: string } };
      };
      if (apiErr?.code === "active_duplicate_issue" || (apiErr?.status === 409 && apiErr?.data?.issue?.id)) {
        const dup = apiErr.data?.issue;
        if (dup?.id) {
          duplicateConflict.set({
            id: String(dup.id),
            identifier: String(dup.identifier ?? ""),
            title: String(dup.title ?? rawTitle),
          });
          return;
        }
      }
      reportSubmitFailure(err);
    } finally {
      if (live) submitting.set(false);
    }
  }

  const togglePicker = (id: CreatePickerId, next: boolean) => {
    activePicker.set(next ? id : activePicker() === id ? null : activePicker());
  };

  return (
    <TeamDialogShell
      testID="team-new-issue-panel"
      escapeId="team-create-issue-dialog"
      onClose={() => closeCreateIssueDialog()}
      canDismiss={() => !submitting()}
      onEscape={() => {
        if (!activePicker()) return false;
        activePicker.set(null);
        return true;
      }}
      onSubmitShortcut={() => void handleSubmit()}
      cardStyle={() => ({
        width: expanded() ? 960 : 760,
        maxWidth: "96%",
        maxHeight: expanded() ? "84%" : "80%",
        overflow: "visible",
      })}
    >
      {/* Header (`#59`, `#83`) */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: SPACE["6"],
          paddingRight: SPACE["4"],
          paddingTop: SPACE["5"],
          paddingBottom: SPACE["2"],
          gap: SPACE["3"],
        }}
      >
        <Text
          style={{
            fontSize: 18,
            fontWeight: WEIGHT.semibold,
            color: themeColor("text-primary", tokens().textPrimary),
          }}
        >
          {mode() === "agent" ? tr("team.create.quickTitle") : tr("team.create.title")}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
          <If when={mode() === "manual" ? parentDetail() : null}>
            {(parent) => (
              <CopyParentFieldsButton
                parentIdentifier={parent().identifier}
                fields={copyableFields}
                disabled={submitting()}
                onApply={copyFromParent}
              />
            )}
          </If>
          <Button
            testID="team-new-issue-expand-btn"
            accessibilityLabel={expanded() ? tr("team.create.collapse") : tr("team.create.expand")}
            tooltip={beatriceTooltip(expanded() ? tr("team.create.collapse") : tr("team.create.expand"))}
            onPress={() => expanded.set(!expanded())}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 30,
              height: 30,
              borderRadius: RADIUS.md,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={expanded() ? "minimize-2" : "maximize-2"}
              size={15}
              color={themeColor("text-secondary", tokens().textSecondary)}
            />
          </Button>
          <Button
            testID="team-new-issue-cancel"
            accessibilityLabel={tr("common.close")}
            tooltip={beatriceTooltip(tr("common.close"))}
            disabled={submitting()}
            onPress={() => {
              if (!submitting()) closeCreateIssueDialog();
            }}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              width: 30,
              height: 30,
              borderRadius: RADIUS.md,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="x" size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
          </Button>
        </View>
      </View>

      {/* Body: Title + Description (`#59` compact / `#83` expanded) */}
      <Scroll
        style={{
          flexShrink: 1,
          minHeight: expanded() ? 420 : 165,
          maxHeight: expanded() ? 480 : 320,
        }}
        contentStyle={{
          paddingHorizontal: SPACE["6"],
          paddingTop: SPACE["1"],
          paddingBottom: SPACE["3"],
          gap: SPACE["2"],
        }}
      >
        <If
          when={mode() === "manual"}
          else={
            <View style={{ gap: SPACE["2.5"] }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.create.selectExecutor")}
                </Text>
                <AppSelect
                  testID="team-new-issue-agent-executor-select"
                  value={effectiveAgentExecutorId()}
                  minWidth={168}
                  options={executors()}
                  onChange={(id) => agentExecutorId.set(id)}
                />
              </View>
              <RichTextField
                testID="team-new-issue-agent-prompt"
                autoFocus
                value={agentPrompt()}
                onChange={(text) => agentPrompt.set(text)}
                onSubmit={() => void handleSubmit()}
                onUploading={(on) => embedding.set(on)}
                files={fieldFiles}
                placeholder={tr("team.create.agentPlaceholder")}
                minHeight={expanded() ? 350 : 120}
              />
            </View>
          }
        >
          <CreateIssueDraftAndDuplicateBanners
            draftRestored={draftRestoredBanner}
            onDiscardDraft={discardRestoredDraft}
            duplicateConflict={duplicateConflict}
            anchorCommentId={anchorCommentId}
            onOpenDuplicate={(targetId) => {
              closeCreateIssueDialog({ restoreFocus: false });
              activeTeamNav.set("issues");
              void openIssue(targetId);
            }}
            onCreateAnyway={() => void handleSubmit(true)}
          />
          <Input
            autoCorrect={false}
            ref={(node) => titleInputRef.set(node)}
            testID="team-new-issue-title"
            value={titleDraft()}
            placeholder={tr("team.create.titlePlaceholder")}
            onChange={({ value }) => {
              titleDraft.set(value);
              if (duplicateConflict()) duplicateConflict.set(null);
            }}
            onSubmit={() => void handleSubmit()}
            style={{
              paddingHorizontal: 0,
              paddingVertical: SPACE["1"],
              borderWidth: 0,
              backgroundColor: "transparent",
              fontSize: 17,
              fontWeight: WEIGHT.medium,
              color: themeColor("text-primary", tokens().textPrimary),
              placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
            }}
          />
          <RichTextField
            testID="team-new-issue-desc"
            value={descDraft()}
            onChange={(text) => descDraft.set(text)}
            onSubmit={() => void handleSubmit()}
            onUploading={(on) => embedding.set(on)}
            files={fieldFiles}
            placeholder={tr("team.create.descPlaceholder")}
            minHeight={expanded() ? 320 : 120}
          />
        </If>
      </Scroll>

      <If when={mode() === "manual" && copiedProperties().length > 0}>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: SPACE["1"],
            paddingHorizontal: SPACE["6"],
            paddingBottom: SPACE["2"],
          }}
        >
          <Each of={copiedProperties()} key={(p) => p.id}>
            {(prop) => (
              <Button
                testID={`team-new-issue-property-${prop().id}`}
                accessibilityLabel={`${tr("common.delete")} ${prop().name}`}
                onPress={() => {
                  const { [prop().id]: _removed, ...rest } = properties();
                  properties.set(rest);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1"],
                  maxWidth: 260,
                  paddingHorizontal: SPACE["2"],
                  paddingVertical: 3,
                  borderRadius: RADIUS.full,
                  backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                }}
              >
                <Text
                  style={{
                    fontSize: FONT["11"],
                    color: themeColor("text-primary", tokens().textPrimary),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {`${prop().name}: ${customPropertyText(prop(), properties()[prop().id], memberName)}`}
                </Text>
                <Icon name="x" size={10} color={themeColor("text-tertiary", tokens().textTertiary)} />
              </Button>
            )}
          </Each>
        </View>
      </If>

      <If when={Boolean(anchorCommentId)}>
        <SourceContextPreviewCard state={source()} onRetry={() => void loadSource()} />
      </If>
      <If when={Boolean(submitError())}>
        <Text
          testID="team-new-issue-error"
          style={{
            paddingHorizontal: SPACE["6"],
            paddingBottom: SPACE["2"],
            fontSize: FONT.xs,
            color: themeColor("error-fg", tokens().destructive),
          }}
        >
          {submitError()}
        </Text>
      </If>

      {/* D-215 Pre-create trigger preview hint (no alertdialog) */}
      <If when={Boolean(triggerHint())}>
        <View
          testID="team-new-issue-trigger-hint-box"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1.5"],
            paddingHorizontal: SPACE["6"],
            paddingBottom: SPACE["1.5"],
          }}
        >
          <If when={Boolean(assignee())}>
            <TeamAvatarBadge
              name={assignee()!.name}
              kind={assignee()!.type === "employee" ? "employee" : "member"}
              size="sm"
            />
          </If>
          <Text
            testID="team-new-issue-trigger-hint"
            style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}
          >
            {triggerHint()!}
          </Text>
        </View>
      </If>

      {/* Mutually-exclusive 8-picker toolbar row (`#59`, `#77–#82`), respecting Space Settings Create Fields Matrix */}
      <CreateIssuePickerToolbar
        mode={mode}
        anchorCommentId={anchorCommentId}
        activePicker={activePicker}
        onTogglePicker={togglePicker}
        statusKey={statusKey}
        statuses={statusChoices}
        selectedProjectName={selectedProjectName}
        onSelectStatus={(k) => statusKey.set(k)}
        priority={priority}
        onSelectPriority={(p) => priority.set(p)}
        assignee={assignee}
        members={membersList}
        employees={spaceEmployees}
        squads={spaceSquads}
        onSelectAssignee={(next) => assignee.set(next)}
        projectId={projectId}
        projects={spaceProjects}
        onSelectProject={(pid) => projectId.set(pid)}
        parentId={parentId}
        issues={spaceIssues}
        onSelectParent={(pid) => parentId.set(pid)}
        stageText={stageText}
        onStageChange={(digits) => stageText.set(digits)}
        labelIds={labelIds}
        labels={labelsList}
        onToggleLabel={(lid) =>
          labelIds.set(
            labelIds().includes(lid)
              ? labelIds().filter((x) => x !== lid)
              : [...labelIds(), lid],
          )
        }
        startDate={startDate}
        onSelectStartDate={(iso) => startDate.set(iso)}
        dueDate={dueDate}
        onSelectDueDate={(iso) => dueDate.set(iso)}
      />

      {/* Footer (`#59`, `#83`): attach + 用数字员工创建 + 继续创建 switch + 创建任务 Ctrl ↵ */}
      <CreateIssueFooterBar
        mode={mode}
        createAnother={createAnother}
        canSubmit={canSubmit}
        uploads={uploads}
        pendingAttachments={pendingAttachments}
        onAttachFiles={() => void handleAttachFiles()}
        onRemoveAttachment={(id) => pendingAttachments.set(pendingAttachments().filter((a) => a.id !== id))}
        onToggleMode={() => {
          activePicker.set(null);
          mode.set(mode() === "manual" ? "agent" : "manual");
        }}
        onToggleCreateAnother={() => createAnother.set(!createAnother())}
        onSubmit={() => void handleSubmit()}
      />
    </TeamDialogShell>
  );
}
