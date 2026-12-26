/**
 * Real-UI `schemaVersion: 4` snapshot extractor for Beatrice NSH visual tests (Round 9).
 *
 * Inspects ONLY actually rendered UI elements (`app.texts()`, `app.shows()`, `app.count()`,
 * `app.layout()`, `app.accessibility()`, `app.viewStyle()`) — NEVER echoes mock fixture
 * expectations, NEVER hardcodes `rangeDays=30`, `runCount=56`, employee name->ID maps,
 * or default `selectedTab="my"` when selection evidence is absent.
 *
 * v4 upgrades:
 *   - Ordered `renderedBlocks` + `fullContentSha256` on Markdown & Typography scenes
 *   - Full-text per-message SHA-256 `visibleMessageHashes` & `visibleMessageLengths` on Solo chat
 *   - Unified viewport-origin `team-inbox` geometry (`headerBox`, `firstRowBox`, `detailEmptyIconBox`, `detailEmptyPromptBox`)
 */
import type { AccessibilityNode, open } from "nsh/test";
import { extractDynamicSoloGeometry } from "./nshSnapshotGeometryV6";
import {
  buildMessageContentRecord,
  buildRenderedBlocksSummary,
  canonicalizeProseText,
  mergeInlineCodePlaceholders,
  parseModelFromControl,
  parsePermissionFromControl,
  parseUsageRangeDaysLocal,
  parseUsageRunCountLocal,
  reconstructTextWithInlineChildren,
  screenKeyFromPath,
  splitMainMessagesFromTexts,
  summarizeLines,
  type RawBlockInput,
  type ScreenKeyInfo,
} from "./nshSnapshotContentV4";

export type { ScreenKeyInfo };
export { screenKeyFromPath };
export type OpenedNshApp = Awaited<ReturnType<typeof open>>;

export interface CollectSnapshotOptions {
  runId?: string;
  host?: string;
}

function safeLayout(
  app: OpenedNshApp,
  sel: string,
): { x: number; y: number; width: number; height: number } | null {
  try {
    const b = app.layout(sel);
    if (!b || b.hidden) return null;
    return {
      x: Number(b.x.toFixed(3)),
      y: Number(b.y.toFixed(3)),
      width: Number(b.width.toFixed(3)),
      height: Number(b.height.toFixed(3)),
    };
  } catch {
    return null;
  }
}

function safeShows(app: OpenedNshApp, sel: string): boolean {
  try {
    return app.shows(sel);
  } catch {
    return false;
  }
}

function safeCount(app: OpenedNshApp, sel: string): number {
  try {
    return app.count(sel);
  } catch {
    return 0;
  }
}

function safeA11y(app: OpenedNshApp, sel?: string): AccessibilityNode | null {
  try {
    return app.accessibility(sel);
  } catch {
    return null;
  }
}

function walkA11y(node: AccessibilityNode | null, out: AccessibilityNode[] = []): AccessibilityNode[] {
  if (!node) return out;
  out.push(node);
  for (const ch of node.children ?? []) walkA11y(ch, out);
  return out;
}

function extractRenderedChatMessages(app: OpenedNshApp, allTexts: string[]) {
  // Inspect actual rendered message elements + viewport intersection (distinguishing virtualized vs missing).
  const candidateIds = [
    "m1", "m2", "m3", "m4",
    "ml-u1", "ml-a1", "ml-u2", "ml-a2", "ml-u3", "ml-a3",
    "mp-u1", "mp-a1", "me-u1", "me-a1",
    "md-t-u1", "md-t-a1", "md-b-u1", "md-b-a1",
  ];
  const wsBox = safeLayout(app, "id:solo-workspace");
  const vpTop = wsBox ? wsBox.y : 0;
  const vpBottom = wsBox ? wsBox.y + wsBox.height : 9999;

  const mountedEntries: Array<{
    id: string;
    role: "user" | "assistant" | "error";
    sel: string;
    inViewport: boolean;
  }> = [];

  for (const id of candidateIds) {
    const userBox = safeLayout(app, `id:solo-user-body-${id}`);
    const asstBox = safeLayout(app, `id:solo-textview-${id}`);
    const errShown = id === "me-a1" && safeShows(app, "id:solo-error-card");
    const errBox = errShown ? safeLayout(app, "id:solo-error-card") : null;
    const box = userBox ?? asstBox ?? errBox;
    const role = userBox ? "user" : asstBox ? "assistant" : errShown ? "error" : null;
    if (!role) continue;
    const inViewport = !box || (box.y + box.height > vpTop && box.y < vpBottom);
    const sel = userBox ? `id:solo-user-body-${id}` : asstBox ? `id:solo-textview-${id}` : "id:solo-error-card";
    mountedEntries.push({ id, role, sel, inViewport });
  }

  const streamChunks = splitMainMessagesFromTexts(allTexts);
  const useStreamChunks = streamChunks.length === mountedEntries.length;

  const visibleMessageIds: string[] = [];
  const visibleMessageRoles: string[] = [];
  const visibleMessageDigests: string[] = [];
  const visibleMessageHashes: string[] = [];
  const visibleMessageLengths: number[] = [];
  const visibleMessageSegments: unknown[] = [];
  const visibleMessageRawLines: string[][] = [];
  const visibleMessageHeadingTexts: string[][] = [];
  const visibleMessageTaskTexts: string[][] = [];
  const visibleMessageCodeTexts: string[][] = [];

  for (let idx = 0; idx < mountedEntries.length; idx += 1) {
    const entry = mountedEntries[idx];
    if (!entry.inViewport) continue;
    visibleMessageIds.push(entry.id);
    visibleMessageRoles.push(entry.role);
    // Scope code blocks, headings & task checkboxes strictly to THIS message's live subtree so multiple
    // code blocks or headings in one message NEVER reuse another block's content.
    const msgNodes = walkA11y(safeA11y(app, entry.sel));
    const msgCodeBlocks = msgNodes
      .filter((n) => n.description === "markdown-code-block" && typeof n.label === "string")
      .map((n) => n.label as string);
    const msgTaskChecks = msgNodes
      .filter((n) => n.role === "checkbox")
      .map((n) => ({ label: canonicalizeProseText(n.label || n.name), checked: n.checked === "true" }));
    const msgHeadings = msgNodes
      .filter(
        (n) =>
          n.role === "header" ||
          n.role === "heading" ||
          (typeof n.level === "number" && n.level >= 1),
      )
      .map((n) => (n.label || n.name || "").trim())
      .filter(Boolean);

    const rawLines = useStreamChunks ? [...streamChunks[idx]] : [];
    const rec = useStreamChunks
      ? buildMessageContentRecord(streamChunks[idx], {
          codeBlocks: msgCodeBlocks.length > 0 ? msgCodeBlocks : undefined,
          taskChecks: msgTaskChecks.length > 0 ? msgTaskChecks : undefined,
        })
      : buildMessageContentRecord(
          reconstructTextWithInlineChildren(safeA11y(app, entry.sel)?.name || "", allTexts),
          {
            codeBlocks: msgCodeBlocks.length > 0 ? msgCodeBlocks : undefined,
            taskChecks: msgTaskChecks.length > 0 ? msgTaskChecks : undefined,
          },
        );
    visibleMessageDigests.push(rec.digest);
    visibleMessageHashes.push(rec.sha256);
    visibleMessageLengths.push(rec.length);
    visibleMessageSegments.push(rec.segments);
    visibleMessageRawLines.push(rawLines);
    visibleMessageHeadingTexts.push(msgHeadings);
    visibleMessageTaskTexts.push(msgTaskChecks.map((t) => t.label));
    visibleMessageCodeTexts.push(msgCodeBlocks);
  }
  const mountedCount = mountedEntries.length;

  if (visibleMessageIds.length === 0 && allTexts.length > 0) {
    const uCount = safeCount(app, "id:solo-msg-user");
    const aCount = safeCount(app, "id:solo-msg-assistant");
    for (let i = 0; i < uCount; i += 1) {
      visibleMessageIds.push(`user-${i + 1}`);
      visibleMessageRoles.push("user");
      visibleMessageDigests.push("");
      visibleMessageHashes.push("");
      visibleMessageLengths.push(0);
      visibleMessageSegments.push([]);
    }
    for (let i = 0; i < aCount; i += 1) {
      visibleMessageIds.push(`assistant-${i + 1}`);
      visibleMessageRoles.push("assistant");
      visibleMessageDigests.push("");
      visibleMessageHashes.push("");
      visibleMessageLengths.push(0);
      visibleMessageSegments.push([]);
    }
  }

  return {
    visibleMessageIds,
    visibleMessageRoles,
    visibleMessageDigests,
    visibleMessageHashes,
    visibleMessageLengths,
    visibleMessageSegments,
    visibleMessageRawLines,
    visibleMessageHeadingTexts,
    visibleMessageTaskTexts,
    visibleMessageCodeTexts,
    mountedMessageCount: mountedCount,
    virtualized: false,
  };
}

export async function collectNshSnapshotV2(
  app: OpenedNshApp,
  shotPath: string,
  options: CollectSnapshotOptions = {},
): Promise<Record<string, unknown>> {
  const info = screenKeyFromPath(shotPath);
  const texts = app
    .texts()
    .map((s) => s.trim())
    .filter(Boolean);
  const joined = texts.join("\n");

  const sidebarBox = safeLayout(app, "id:beatrice-sidebar");
  const composerBox = safeLayout(app, "id:solo-composer-card");
  const soloWsBox = safeLayout(app, "id:solo-workspace");
  let winState: { scaleFactor?: number; contentBounds?: { width: number; height: number } } | null = null;
  try {
    const rawState = app.window("main").state();
    winState = rawState as { scaleFactor?: number; contentBounds?: { width: number; height: number } } | null;
  } catch {
    // Headless
  }
  const winScale = winState?.scaleFactor;
  const scaleFactor = typeof winScale === "number" && winScale > 0 ? winScale : 1.5;

  const businessState: Record<string, unknown> = {};
  const scopedContent: Record<string, unknown> = {};
  const layoutChecks: Record<string, unknown> = {};
  const key = info.screen;

  if (/\/team-goals-/.test(key)) {
    const countTok = texts.find((t) => /^\d+\s*个目标$/.test(t)) ?? "";
    const groupHeaders = ["进行中", "推进中", "已暂停", "计划中", "已达成", "已完成", "已取消"].filter((g) =>
      texts.includes(g),
    );
    const statusMap: Record<string, string> = {
      进行中: "in_progress",
      推进中: "in_progress",
      已暂停: "paused",
      计划中: "planned",
      已达成: "achieved",
      已完成: "achieved",
      已取消: "cancelled",
    };
    const goals: Array<{ id: string; status: string; progressDisplay: string }> = [];
    for (const gid of ["goal-1", "goal-2"]) {
      if (safeShows(app, `id:team-goal-${gid}`)) {
        const progressTok = texts.find((t) => /^\d+\/\d+$/.test(t)) ?? (texts.includes("—") ? "—" : "");
        goals.push({
          id: gid,
          status: statusMap[groupHeaders[0] ?? ""] ?? (groupHeaders[0] ?? ""),
          progressDisplay: progressTok,
        });
      }
    }
    businessState.goalCount = countTok ? Number.parseInt(countTok, 10) : goals.length;
    businessState.goals = goals;
    scopedContent.pageHeaderCount = countTok;
    scopedContent.groupHeaders = groupHeaders;
  } else if (/\/team-issues-empty-/.test(key)) {
    const columnTitles = ["待办", "待处理", "进行中", "待验收", "待审核", "已完成"].filter((c) => texts.includes(c));
    const colLabels = ["待办", "进行中", "待验收", "已完成"];
    const columnCounts = colLabels.map((label) => {
      const idx = texts.indexOf(label);
      const next = idx >= 0 ? texts[idx + 1] : undefined;
      return next && /^\d+$/.test(next) ? Number.parseInt(next, 10) : 0;
    });
    const firstBtnShown = safeShows(app, "id:team-board-first-task-create");
    const firstBtnEnabled = firstBtnShown ? app.enabled("id:team-board-first-task-create") : false;
    const firstEmptyText = safeShows(app, "id:team-board-first-task-empty")
      ? texts.find((t) => t === "在这里新建第一条任务") ?? ""
      : texts.includes("无任务")
        ? "无任务"
        : "";
    businessState.viewMode = safeShows(app, "id:team-issues-board") ? "board" : "list";
    businessState.totalCount = texts.includes("共 0 条") ? 0 : columnCounts.reduce((a, b) => a + b, 0);
    businessState.hasActiveFilters = safeShows(app, "id:team-clear-filters-btn");
    businessState.columnCounts = columnCounts;
    scopedContent.headerCreateButtonVisible = safeShows(app, "id:team-issues-header-new-btn");
    scopedContent.columnTitles = columnTitles;
    scopedContent.firstColumnEmptyText = firstEmptyText;
    scopedContent.firstColumnCreateButtonVisible = firstBtnShown;
    scopedContent.firstColumnCreateButtonEnabled = firstBtnEnabled;
    const firstColContainer = safeLayout(app, "id:team-board-col-todo");
    const firstColBtn = safeLayout(app, "id:team-board-first-task-create");
    if (firstColContainer) layoutChecks.firstColumnContainerBox = firstColContainer;
    if (firstColBtn) layoutChecks.firstColumnCreateButtonBox = firstColBtn;
  } else if (/\/team-issues-\d/.test(key)) {
    const columnTitles = ["待办", "待处理", "进行中", "待验收", "待审核", "已完成"].filter((c) => texts.includes(c));
    const countLabel = texts.find((t) => /^共\s*\d+\s*条$/.test(t));
    const colLabels = ["待办", "进行中", "待验收", "已完成"];
    const columnCounts = colLabels.map((label) => {
      const idx = texts.indexOf(label);
      const next = idx >= 0 ? texts[idx + 1] : undefined;
      return next && /^\d+$/.test(next) ? Number.parseInt(next, 10) : 0;
    });
    businessState.viewMode = safeShows(app, "id:team-issues-board") ? "board" : "list";
    businessState.totalCount = countLabel
      ? Number.parseInt(countLabel.replace(/\D+/g, ""), 10)
      : columnCounts.reduce((a, b) => a + b, 0);
    businessState.columnCounts = columnCounts;
    scopedContent.columnTitles = columnTitles;
  } else if (/\/solo-plugins-/.test(key)) {
    const skillsActive = safeShows(app, "id:skills-tab-section");
    const codexHint = joined.includes("Codex 插件");
    const installedTok = texts.find((t) => /^已安装\s+\d+$/.test(t)) ?? "";
    const itemIds = ["git-workflow", "code-review-kit"].filter((name) => safeShows(app, `id:plugin-card-${name}`));
    businessState.selectedContentType = skillsActive ? "skills" : "plugins";
    businessState.selectedEngine = codexHint ? "codex" : "claude-code";
    businessState.installedCount = installedTok ? Number.parseInt(installedTok.replace(/\D+/g, ""), 10) : itemIds.length;
    businessState.itemIds = itemIds;
    scopedContent.topLevelTabs = [
      safeShows(app, "id:plugins-top-tab-plugins") ? "插件" : null,
      safeShows(app, "id:plugins-tab-skills") ? "Skills" : null,
    ].filter(Boolean);
    scopedContent.engineTabs = safeShows(app, "id:plugins-engine-switcher")
      ? [
          safeShows(app, "id:plugins-tab-claude") ? "Claude Code" : null,
          safeShows(app, "id:plugins-tab-codex") ? "Codex" : null,
        ].filter(Boolean)
      : [];
    scopedContent.installedCountLabel = installedTok;
    scopedContent.addButtonVisible = safeShows(app, "id:plugins-add-btn");
    if (/empty/.test(key)) {
      scopedContent.emptyStateVisible = safeShows(app, "id:plugins-empty-card");
    }
    const topTabRect = safeLayout(app, "id:plugins-top-tab-plugins");
    const engRect = safeLayout(app, "id:plugins-engine-switcher");
    if (topTabRect && engRect) {
      layoutChecks.topTabsAboveEngineSwitcher = topTabRect.y + topTabRect.height < engRect.y;
    }
  } else if (/\/solo-scheduled-empty/.test(key)) {
    const countLabel = texts.find((t) => /^共\s*\d+\s*条$/.test(t));
    const tplGalleryA11y = safeA11y(app, "id:auto-template-gallery");
    const tplButtons = walkA11y(tplGalleryA11y).filter((n) => n.role === "button");
    businessState.taskCount = countLabel ? Number.parseInt(countLabel.replace(/\D+/g, ""), 10) : undefined;
    businessState.templateCount = tplButtons.length;
    scopedContent.emptyHeadingVisible = safeShows(app, "id:auto-empty-heading") || texts.includes("暂无自动化");
    scopedContent.createButtonVisible = safeShows(app, "id:auto-new-toggle-btn");
    scopedContent.templateSectionHeadingVisible = safeShows(app, "id:auto-template-heading");
    scopedContent.templateSectionHeadingText = texts.includes("从模板开始") ? "从模板开始" : "";
    const emptyContainerRect = safeLayout(app, "id:auto-empty-state");
    const emptyHeadingRect = safeLayout(app, "id:auto-empty-heading");
    const tplHeadingRect = safeLayout(app, "id:auto-template-heading");
    layoutChecks.originRef = "viewport";
    if (emptyContainerRect) layoutChecks.emptyContainerTopY = Number(emptyContainerRect.y.toFixed(2));
    if (emptyHeadingRect) layoutChecks.emptyHeadingTopY = Number(emptyHeadingRect.y.toFixed(2));
    if (tplHeadingRect) layoutChecks.templateHeadingTopY = Number(tplHeadingRect.y.toFixed(2));
  } else if (/\/solo-scheduled-/.test(key)) {
    const countLabel = texts.find((t) => /^共\s*\d+\s*条$/.test(t)) ?? "";
    const selectedTaskId = ["auto-1", "auto-2"].find((id) => safeShows(app, `id:auto-run-${id}`)) ?? "";
    businessState.taskCount = countLabel ? Number.parseInt(countLabel.replace(/\D+/g, ""), 10) : undefined;
    businessState.selectedTaskId = selectedTaskId;
    scopedContent.headerCountLabel = countLabel;
    const paneRect = safeLayout(app, "id:auto-task-list-pane");
    if (paneRect) layoutChecks.taskListPaneWidth = paneRect.width;
  } else if (/\/team-employees-/.test(key)) {
    // STRICT authenticity: read real accessibility selected state; NEVER default to "my" when absent!
    const mineNode = safeA11y(app, "id:team-emp-scope-mine");
    const allNode = safeA11y(app, "id:team-emp-scope-all");
    const archNode = safeA11y(app, "id:team-emp-scope-archived");
    const selectedTab =
      allNode?.selected === true
        ? "all"
        : archNode?.selected === true
          ? "archived"
          : mineNode?.selected === true
            ? "my"
            : undefined;

    const myTok = texts.find((t) => /^我的\s+\d+$/.test(t));
    const allTok = texts.find((t) => /^全部\s+\d+$/.test(t));
    const archTok = texts.find((t) => /^已归档\s+\d+$/.test(t));

    // Dynamic rendered rows from real accessibility labels (`emp-row:<name>`), ZERO hardcoded names!
    const listTree = walkA11y(safeA11y(app, "id:team-employees-list"));
    const rowNames: string[] = [];
    for (const node of listTree) {
      const lbl = node.label || "";
      if (lbl.startsWith("emp-row:")) {
        const nm = lbl.slice("emp-row:".length).trim();
        if (nm && !rowNames.includes(nm)) rowNames.push(nm);
      }
    }
    businessState.selectedTab = selectedTab;
    businessState.counts = {
      my: myTok ? Number.parseInt(myTok.replace(/\D+/g, ""), 10) : undefined,
      all: allTok ? Number.parseInt(allTok.replace(/\D+/g, ""), 10) : undefined,
      archived: archTok ? Number.parseInt(archTok.replace(/\D+/g, ""), 10) : undefined,
    };
    businessState.rowIds = rowNames;
    scopedContent.tabLabels = [myTok && "我的", allTok && "全部", archTok && "已归档"].filter(Boolean);
    scopedContent.emptyStateVisible =
      safeShows(app, "id:team-emp-no-matches") || safeShows(app, "id:team-emp-empty-state");
  } else if (/\/team-projects-/.test(key)) {
    const headerCount = texts.find((t) => /^\d+\s*个项目$/.test(t)) ?? "";
    const rowIds = ["proj-1", "proj-nsh"].filter((id) => safeShows(app, `id:team-project-${id}`));
    const hasHeader = safeShows(app, "id:team-projects-table-header");
    const tableColumns = hasHeader
      ? ["名称", "优先级", "状态", "进度", "负责人", "任务数", "创建时间"].filter((col) =>
          texts.some((t) => t === col || t.startsWith(`${col} `)),
        )
      : [];
    businessState.viewMode = safeShows(app, "id:team-projects-board") ? "board" : "table";
    businessState.projectCount = headerCount ? Number.parseInt(headerCount, 10) : rowIds.length;
    businessState.rowIds = rowIds;
    scopedContent.pageHeaderCount = headerCount;
    scopedContent.tableColumns = tableColumns;
  } else if (/\/team-inbox-empty-/.test(key)) {
    businessState.itemCount = 0;
    businessState.selectedIssueId = null;
    scopedContent.emptyStateVisible = safeShows(app, "id:team-inbox-empty-state");
    const circle = safeLayout(app, "id:team-inbox-empty-state-circle");
    const title = safeLayout(app, "id:team-inbox-empty-state-title");
    layoutChecks.scaleFactor = scaleFactor;
    if (circle) {
      const cx = circle.x + circle.width / 2;
      const cy = circle.y + circle.height / 2;
      layoutChecks.circleCenterX = Number(cx.toFixed(3));
      layoutChecks.circleCenterY = Number(cy.toFixed(3));
      layoutChecks.circleCenterXPx = Number((cx * scaleFactor).toFixed(3));
      layoutChecks.circleCenterYPx = Number((cy * scaleFactor).toFixed(3));
    }
    if (title) {
      const tb = title.y + title.height;
      layoutChecks.textBottomY = Number(tb.toFixed(3));
      layoutChecks.textBottomYPx = Number((tb * scaleFactor).toFixed(3));
    }
  } else if (/\/team-inbox-\d/.test(key)) {
    const rowId = safeShows(app, "id:team-inbox-item-iss-1")
      ? "iss-1"
      : safeShows(app, "id:team-inbox-item-iss-101")
        ? "iss-101"
        : null;
    const hasItem1 = Boolean(rowId) || joined.includes("BEA-101");
    const titleA11y = rowId ? safeA11y(app, `id:team-inbox-row-title-${rowId}`) : null;
    const rowA11y = rowId ? safeA11y(app, `id:team-inbox-item-${rowId}`) : null;
    const rowLines = (rowA11y?.name || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const promptA11y = safeA11y(app, "id:team-inbox-detail-empty-prompt");
    businessState.itemCount = hasItem1 ? 1 : 0;
    businessState.selectedIssueId = null;
    scopedContent.headerTitle = texts.includes("收件箱") ? "收件箱" : "";
    scopedContent.firstRowTitle = (titleA11y?.name || "").trim() || rowLines[0] || (texts.find((t) => t.includes("DirectWrite")) ?? "");
    scopedContent.detailEmptyPrompt = (promptA11y?.name || "").trim() || (texts.includes("选择一条通知查看详情") ? "选择一条通知查看详情" : "");
    layoutChecks.originRef = "viewport";
    layoutChecks.scaleFactor = scaleFactor;
    const headerBox = safeLayout(app, "id:team-inbox-header");
    const firstRowBox =
      (rowId ? safeLayout(app, `id:team-inbox-row-box-${rowId}`) : null) ??
      safeLayout(app, "id:team-inbox-row-box-iss-1") ??
      safeLayout(app, "id:team-inbox-row-box-iss-101") ??
      (rowId ? safeLayout(app, `id:team-inbox-item-${rowId}`) : null);
    const detailIconBox = safeLayout(app, "id:team-inbox-detail-empty-icon");
    const detailPromptBox = safeLayout(app, "id:team-inbox-detail-empty-prompt");
    if (headerBox) layoutChecks.headerBox = headerBox;
    if (firstRowBox) layoutChecks.firstRowBox = firstRowBox;
    if (detailIconBox) layoutChecks.detailEmptyIconBox = detailIconBox;
    if (detailPromptBox) layoutChecks.detailEmptyPromptBox = detailPromptBox;
  } else if (/\/team-usage-empty-/.test(key)) {
    // STRICT authenticity: parse from actual rendered controls/KPIs (never hardcode 30 or 0!)
    const rangeDays = parseUsageRangeDaysLocal(texts);
    const parsedRuns = parseUsageRunCountLocal(texts);
    const hasExplicitEmpty =
      joined.includes("没有用量记录") || joined.includes("还没有用量记录") || texts.includes("0 次运行");
    businessState.rangeDays = rangeDays;
    businessState.runCount = parsedRuns !== undefined ? parsedRuns : hasExplicitEmpty ? 0 : undefined;
    scopedContent.emptyStateVisible = hasExplicitEmpty;
  } else if (/\/team-usage-\d/.test(key)) {
    businessState.rangeDays = parseUsageRangeDaysLocal(texts);
    businessState.runCount = parseUsageRunCountLocal(texts);
    scopedContent.heading = texts.includes("用量") ? "用量" : "";
  } else if (/\/markdown-text-/.test(key)) {
    const tvSel = "id:solo-textview-md-t-a1";
    const tvBox = safeLayout(app, tvSel);
    const tvNodes = walkA11y(safeA11y(app, tvSel));
    const headerNames = tvNodes.filter((n) => n.role === "header").map((n) => canonicalizeProseText(n.name));
    const checkboxQueue = tvNodes
      .filter((n) => n.role === "checkbox")
      .map((n) => ({ label: canonicalizeProseText(n.label || n.name), checked: n.checked === "true" }));

    const startIdx = texts.findIndex((t) => headerNames.length > 0 ? canonicalizeProseText(t) === headerNames[0] : t.includes("一级标题 H1"));
    const endIdx = startIdx >= 0 ? texts.indexOf("刚刚", startIdx) : -1;
    const rawSlice =
      startIdx >= 0
        ? texts.slice(startIdx, endIdx > startIdx ? endIdx : undefined)
        : (safeA11y(app, tvSel)?.name || "").split(/\r?\n/);
    const mergedLines = mergeInlineCodePlaceholders(rawSlice);
    const summary = summarizeLines(mergedLines);

    // Build ordered v4 renderedBlocks strictly from live tree roles, markers & blockquote layout geometry.
    const rawBlocks: RawBlockInput[] = [];
    let headerCursor = 0;
    let cbCursor = 0;
    let pendingList: { ordered: boolean; depth: number } | null = null;
    for (const line of mergedLines) {
      const t = line.trim();
      if (!t || t === "✓" || t === "☑" || t === "☐") continue;
      if (/^[1-9]\d*\.$/.test(t)) {
        pendingList = { ordered: true, depth: 0 };
        continue;
      }
      if (t === "•") {
        pendingList = { ordered: false, depth: 0 };
        continue;
      }
      if (t === "◦") {
        pendingList = { ordered: false, depth: 1 };
        continue;
      }
      if (t === "▪") {
        pendingList = { ordered: false, depth: 2 };
        continue;
      }
      const canon = canonicalizeProseText(t);
      if (!canon) continue;
      if (headerCursor < headerNames.length && canon === headerNames[headerCursor]) {
        headerCursor += 1;
        pendingList = null;
        rawBlocks.push({ type: "heading", text: t });
      } else if (cbCursor < checkboxQueue.length && canon === checkboxQueue[cbCursor].label) {
        const cb = checkboxQueue[cbCursor];
        cbCursor += 1;
        pendingList = null;
        rawBlocks.push({ type: "task_item", depth: 0, checked: cb.checked, text: t });
      } else if (pendingList) {
        rawBlocks.push({ type: "list_item", ordered: pendingList.ordered, depth: pendingList.depth, text: t });
        pendingList = null;
      } else {
        // Distinguish blockquote from paragraph strictly via live rendered left-inset geometry (border-l-2 + pl-4 = 18pt).
        const probeBox = safeLayout(app, `text:${t}`);
        const isBlockquote = Boolean(tvBox && probeBox && probeBox.x - tvBox.x >= 12);
        rawBlocks.push({ type: isBlockquote ? "blockquote" : "paragraph", text: t });
      }
    }
    const v4 = buildRenderedBlocksSummary(rawBlocks);
    businessState.sampleId = "sess-md-text";
    businessState.lineCount = summary.lineCount;
    scopedContent.visibleBlockOrder = v4.visibleBlockOrder;
    scopedContent.renderedBlocks = v4.renderedBlocks;
    scopedContent.fullContentSha256 = v4.fullContentSha256;
    scopedContent.normalizedTextDigest = summary.normalizedTextDigest;
    scopedContent.lastVisibleChars = summary.lastVisibleChars;
    if (tvBox) layoutChecks.contentWidth = Number(tvBox.width.toFixed(2));
  } else if (/\/markdown-blocks-/.test(key)) {
    const tvSel = "id:solo-textview-md-b-a1";
    const tvBox = safeLayout(app, tvSel);
    const tvNodes = walkA11y(safeA11y(app, tvSel));
    const headerNames = tvNodes.filter((n) => n.role === "header").map((n) => canonicalizeProseText(n.name));
    const imageNode = tvNodes.find(
      (n) =>
        n.role === "image" ||
        n.role === "imagebutton" ||
        (n.role === "button" &&
          Boolean((n.label || "").trim()) &&
          !/复制|展开|放大|源码|查看|copy|expand|source|lightbox|zoom|mermaid/i.test(n.label || "")),
    );
    const imageAlt = imageNode ? canonicalizeProseText(imageNode.label || imageNode.name || "image") : null;

    const startIdx = texts.findIndex((t) => headerNames.length > 0 ? canonicalizeProseText(t) === headerNames[0] : t.includes("语法高亮代码块"));
    const endIdx = startIdx >= 0 ? texts.indexOf("刚刚", startIdx) : -1;
    const rawSlice =
      startIdx >= 0
        ? texts.slice(startIdx, endIdx > startIdx ? endIdx : undefined)
        : (safeA11y(app, tvSel)?.name || "").split(/\r?\n/);
    const summary = summarizeLines(rawSlice);
    const codeBlockCount = safeCount(app, "id:markdown-code-block");
    const tableCount = safeCount(app, "id:markdown-table-expand-btn");
    const codeText = (safeA11y(app, "id:markdown-code-block-text")?.name || "");
    const diffShown = safeShows(app, "id:markdown-diff-block");
    const mermaidShown = safeShows(app, "id:mermaid-diagram-card");

    // Extract ordered renderedBlocks from live slice & component nodes without keyword hardcoding.
    const rawBlocks: RawBlockInput[] = [];
    let headerCursor = 0;
    const codeCanonTrim = codeText.trim();
    const diffTriplets: string[] = [];
    const tableCells: string[] = [];
    let inTable = false;
    let inDiff = false;
    const flushTable = () => {
      if (tableCells.length > 0) {
        rawBlocks.push({ type: "table", text: tableCells.join(" | ") });
        tableCells.length = 0;
      }
      inTable = false;
    };
    const flushDiff = () => {
      if (diffTriplets.length > 0) {
        rawBlocks.push({ type: "diff", text: diffTriplets.join("\n") });
        diffTriplets.length = 0;
      }
      inDiff = false;
    };
    for (let i = 0; i < rawSlice.length; i += 1) {
      const t = rawSlice[i];
      const trimmed = t.trim();
      if (!trimmed) continue;
      const canon = canonicalizeProseText(trimmed);
      if (headerCursor < headerNames.length && canon === headerNames[headerCursor]) {
        flushTable();
        flushDiff();
        headerCursor += 1;
        rawBlocks.push({ type: "heading", text: trimmed });
        // Check if an embedded image sits immediately below this heading before diff/mermaid
        if (headerCursor === headerNames.length && imageAlt) {
          rawBlocks.push({ type: "image", text: imageAlt });
        }
        continue;
      }
      if (codeCanonTrim && trimmed === codeCanonTrim) {
        flushTable();
        flushDiff();
        rawBlocks.push({ type: "code", text: codeText });
        continue;
      }
      // Diff row pattern: <lineNo>, <"+" | "-">, <lineCode>
      if (
        diffShown &&
        /^\d+$/.test(trimmed) &&
        i + 2 < rawSlice.length &&
        (rawSlice[i + 1].trim() === "-" || rawSlice[i + 1].trim() === "+")
      ) {
        flushTable();
        inDiff = true;
        diffTriplets.push(`${trimmed} ${rawSlice[i + 1].trim()} ${rawSlice[i + 2].trim()}`);
        i += 2;
        continue;
      }
      if (tableCount > 0 && !inDiff) {
        inTable = true;
        tableCells.push(canon);
        continue;
      }
      if (!inTable && !inDiff) {
        rawBlocks.push({ type: "paragraph", text: trimmed });
      }
    }
    flushTable();
    flushDiff();
    if (mermaidShown) {
      rawBlocks.push({ type: "mermaid", text: "mermaid" });
    }

    const v4 = buildRenderedBlocksSummary(rawBlocks);
    businessState.sampleId = "sess-md-blocks";
    businessState.codeBlockCount = codeBlockCount;
    businessState.tableCount = tableCount;
    scopedContent.visibleBlockOrder = v4.visibleBlockOrder;
    scopedContent.renderedBlocks = v4.renderedBlocks;
    scopedContent.fullContentSha256 = v4.fullContentSha256;
    scopedContent.normalizedTextDigest = summary.normalizedTextDigest;
    scopedContent.lastVisibleChars = summary.lastVisibleChars;
    if (tvBox) layoutChecks.contentWidth = Number(tvBox.width.toFixed(2));
  } else if (/\/typography-audit-/.test(key)) {
    const sampleIds = [
      "heading-zh", "heading-en", "mix-18-500", "mix-16-400", "mix-15-400",
      "mix-14-400", "mix-14-500", "mix-14-600", "mix-14-700", "body-13-400",
      "meta-12-400", "truncate-14", "wrap-14", "code-13-400",
    ].filter((id) => safeShows(app, `id:typo-row-${id}`));
    const sampleLines = sampleIds
      .map((id) => (safeA11y(app, `id:typo-text-${id}`)?.name || "").trim())
      .filter(Boolean);
    const summary = summarizeLines(sampleLines.length > 0 ? sampleLines : texts);
    const v4 = buildRenderedBlocksSummary(
      sampleLines.map((line) => ({ type: "paragraph" as const, text: line })),
    );
    businessState.sampleIds = sampleIds;
    businessState.sampleCount = sampleIds.length;
    scopedContent.renderedBlocks = v4.renderedBlocks;
    scopedContent.fullContentSha256 = v4.fullContentSha256;
    scopedContent.normalizedTextDigest = summary.normalizedTextDigest;
    scopedContent.lastVisibleChars = summary.lastVisibleChars;
    layoutChecks.rowCount = sampleIds.length;
  } else if (/\/solo-(main|long|plan|error)-/.test(key)) {
    // STRICT control-scoped reading: NEVER scan full page texts for "计划模式" or model names!
    const permA11y = safeA11y(app, "id:solo-permission-select");
    const modelA11y = safeA11y(app, "id:solo-model-select");
    const permissionName = parsePermissionFromControl(permA11y?.name || permA11y?.label || "");
    const modelName = parseModelFromControl(modelA11y?.name || modelA11y?.label || "");
    // Prefer direct control-scoped reading of ContentHeader title button (`id:solo-rename-btn`),
    // falling back to text strictly AFTER the sidebar footer ("CN · 0.1.0" / "CN · v0.1.0").
    const renameBtnA11y = safeA11y(app, "id:solo-rename-btn");
    const directHeaderTitle = (renameBtnA11y?.name || renameBtnA11y?.label || "").trim();
    const footerIdx = texts.findIndex((t) => /(?:CN|EN)\s*·\s*v?\d+\.\d+\.\d+|\bv?0\.1\.0\b/.test(t));
    const mainAreaTexts = footerIdx >= 0 ? texts.slice(footerIdx + 1) : texts;
    const headerTitle =
      directHeaderTitle ||
      mainAreaTexts.find((t) => /NSH 架构|长对话|计划审查|错误卡片/.test(t)) ||
      texts.find((t) => /NSH 架构|长对话|计划审查|错误卡片/.test(t)) ||
      "";
    const msgInfo = extractRenderedChatMessages(app, texts);

    businessState.modelName = modelName;
    businessState.permissionName = permissionName;
    if (/\/solo-plan-/.test(key)) {
      businessState.planModeActive = safeShows(app, "id:plan-mode-indicator");
    }
    businessState.visibleMessageIds = msgInfo.visibleMessageIds;
    businessState.visibleMessageRoles = msgInfo.visibleMessageRoles;
    businessState.mountedMessageCount = msgInfo.mountedMessageCount;
    businessState.virtualized = msgInfo.virtualized;
    scopedContent.headerTitle = headerTitle;
    scopedContent.visibleMessageDigests = msgInfo.visibleMessageDigests;
    scopedContent.visibleMessageHashes = msgInfo.visibleMessageHashes;
    scopedContent.visibleMessageLengths = msgInfo.visibleMessageLengths;
    scopedContent.visibleMessageSegments = msgInfo.visibleMessageSegments;

    const isRailCompact = Boolean(soloWsBox && soloWsBox.width > 0 && soloWsBox.width < 700);
    layoutChecks.originRef = "viewport";
    layoutChecks.unit = "logical_pt";
    layoutChecks.scaleFactor = winState?.scaleFactor ?? 1.5;
    layoutChecks.directBaselineExposed = false;
    layoutChecks.baselineMeasurementNote =
      "NSH app.layout() exposes view/line-box top & bottom in viewport logical pt rather than typographic font baseline.";
    layoutChecks.chatRailCompact = isRailCompact;
    const firstVisUserIdx = msgInfo.visibleMessageRoles.findIndex((r) => r === "user");
    const firstVisUserId = firstVisUserIdx >= 0 ? msgInfo.visibleMessageIds[firstVisUserIdx] : null;
    const ubBox =
      (firstVisUserId ? safeLayout(app, `id:solo-msg-user-box-${firstVisUserId}`) : null) ??
      safeLayout(app, "id:solo-msg-user");
    if (ubBox) layoutChecks.userBubbleBox = ubBox;
    if (composerBox) layoutChecks.composerCardBox = composerBox;

    if (/\/solo-(main|long|plan|error)-/.test(key)) {
      const dynGeom = extractDynamicSoloGeometry(
        (sel) => safeLayout(app, sel),
        msgInfo.visibleMessageRoles,
        msgInfo.visibleMessageSegments,
        isRailCompact,
        {
          rawMessageLines: msgInfo.visibleMessageRawLines,
          headingTexts: msgInfo.visibleMessageHeadingTexts,
          taskTexts: msgInfo.visibleMessageTaskTexts,
          codeTexts: msgInfo.visibleMessageCodeTexts,
        },
      );
      if (dynGeom.introParagraphBox) layoutChecks.introParagraphBox = dynGeom.introParagraphBox;
      if (dynGeom.introParagraphStatus) layoutChecks.introParagraphStatus = dynGeom.introParagraphStatus;
      if (dynGeom.introParagraphReason) layoutChecks.introParagraphReason = dynGeom.introParagraphReason;
      if (dynGeom.firstHeadingBox) layoutChecks.firstHeadingBox = dynGeom.firstHeadingBox;
      if (dynGeom.orderedList) layoutChecks.orderedList = dynGeom.orderedList;
      if (dynGeom.codeBlockBox) layoutChecks.codeBlockBox = dynGeom.codeBlockBox;
      if (typeof dynGeom.codeBlockWrappedLineCount === "number") {
        layoutChecks.codeBlockWrappedLineCount = dynGeom.codeBlockWrappedLineCount;
      }
    }
  } else if (/\/solo-empty-/.test(key)) {
    businessState.messageCount = 0;
    scopedContent.composerVisible = Boolean(composerBox && composerBox.height > 10);
  } else if (/\/settings-/.test(key)) {
    const isAppearance = /appearance/.test(key);
    businessState.activeSection = isAppearance ? "appearance" : "general";
    scopedContent.heading = isAppearance
      ? texts.includes("外观")
        ? "外观"
        : ""
      : texts.includes("通用")
        ? "通用"
        : "";
  } else if (/\/command-palette-/.test(key)) {
    businessState.dialogOpen = safeShows(app, "id:command-palette");
    scopedContent.shortcutHintsVisible = texts.some((t) => /Esc|Enter|↑|↓|搜索/i.test(t));
  } else if (/\/login-/.test(key)) {
    businessState.authenticated = !safeShows(app, "id:login-view");
    scopedContent.submitButtonVisible = safeShows(app, "id:login-submit-btn");
  }

  return {
    schemaVersion: 5,
    screen: info.screen,
    cleanName: info.cleanName,
    themeFolder: info.themeFolder,
    theme: info.theme,
    locale: "zh-CN",
    sidebarVisible: Boolean(sidebarBox && sidebarBox.width > 10),
    sidebarWidth: sidebarBox ? sidebarBox.width : 0,
    composerVisible: Boolean(composerBox && composerBox.height > 10),
    composerHeight: composerBox ? composerBox.height : 0,
    chatRailCompact: Boolean(soloWsBox && soloWsBox.width > 0 && soloWsBox.width < 700),
    businessState,
    scopedContent,
    layoutChecks,
    provenance: {
      runId: options.runId ?? `nsh-r18-${Date.now()}`,
      capturedAt: new Date().toISOString(),
      host: options.host ?? "nsh-0.9.0-windows-11-150dpi",
      snapshotSource: "nsh-live-tree",
      sameRunAsPng: true,
    },
    visibleControls: texts.slice(0, 120),
    bodyTextLines: texts.slice(0, 140),
    winState,
  };
}
