/**
 * [INPUT]:  `open`, `files`, `activeIndex`, `onSelectIndex`, `onClose`, `resourceId`, and optional `contentByPath`.
 * [OUTPUT]: Near-fullscreen `ProjectFilePreviewModal` matching Electron 2.2.1 (`#95`: `.gitignore` title,
 *           `< 2 / 15 >` sequence pager, `复制内容`, `下载`, `用系统程序打开`, `×`, ArrowLeft/ArrowRight
 *           navigation, Escape close, and scrollable text/code content preview).
 * [POS]:    Team Project File Preview Lightbox (`src/features/team/ProjectFilePreviewModal.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { effect, Image, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { CodeText } from "../../components/chat/CodeText";
import { languageOfFile } from "../../components/chat/codeHighlightTokens";
import { MarkdownRenderer } from "../../components/chat/MarkdownRenderer";
import { Icon } from "../../components/Icon";
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { ProjectCloudFileEntry } from "../../transport/teamP1Client";
import {
  fetchProjectResourceFileBytes,
  fetchProjectResourceFileContent,
} from "../../transport/teamP2/employeesProjectsApi";
import { copyTextToClipboard } from "../../utils/clipboard";
import { saveBytesLocally } from "../../utils/desktopDownload";
import {
  detectProjectFilePreviewKind,
  imageMimeFromFileName,
  parseDelimitedTable,
  PROJECT_PREVIEW_MAX_IMAGE_BYTES,
  PROJECT_PREVIEW_MAX_TEXT_BYTES,
  type ProjectFilePreviewKind,
} from "./projectPreviewHelpers";
import { imageDataUri } from "./teamBlobImages";
import { TeamDialogShell } from "./TeamDialogShell";
import { messageOf } from "../../utils/errors";

export const projectPreviewContentCache = signal<Record<string, string>>({});
export const projectPreviewImageUriCache = signal<Record<string, string>>({});

export function ProjectFilePreviewModal(props: {
  open: () => boolean;
  resourceId: () => string;
  resourceKind?: () => "shared" | "git" | "ssh" | string;
  files: () => ProjectCloudFileEntry[];
  activeIndex: () => number;
  onSelectIndex: (next: number) => void;
  onClose: () => void;
  /** Where the bytes come from when `files` are not project files (Team attachments). */
  loadBytes?: (file: ProjectCloudFileEntry) => Promise<{ bytes: Uint8Array; contentType: string }>;
  /** `null` for a type that can only be downloaded. */
  previewKindOf?: (file: ProjectCloudFileEntry) => ProjectFilePreviewKind | null;
}) {
  const currentFile = () => {
    const list = props.files();
    const idx = props.activeIndex();
    return idx >= 0 && idx < list.length ? list[idx] : null;
  };
  return (
    <If when={props.open() && Boolean(currentFile())}>
      <ProjectFilePreviewModalInner
        resourceId={props.resourceId}
        resourceKind={props.resourceKind}
        files={props.files}
        activeIndex={props.activeIndex}
        onSelectIndex={props.onSelectIndex}
        onClose={props.onClose}
        loadBytes={props.loadBytes}
        previewKindOf={props.previewKindOf}
      />
    </If>
  );
}

function ProjectFilePreviewModalInner(props: {
  resourceId: () => string;
  resourceKind?: () => "shared" | "git" | "ssh" | string;
  files: () => ProjectCloudFileEntry[];
  activeIndex: () => number;
  onSelectIndex: (next: number) => void;
  onClose: () => void;
  /** Where the bytes come from when `files` are not project files (Team attachments). */
  loadBytes?: (file: ProjectCloudFileEntry) => Promise<{ bytes: Uint8Array; contentType: string }>;
  /** `null` for a type that can only be downloaded. */
  previewKindOf?: (file: ProjectCloudFileEntry) => ProjectFilePreviewKind | null;
}) {
  const tokens = () => activeTheme().tokens;
  const remoteErrorByKey = signal<Record<string, string>>({});
  const rawModeByKey = signal<Record<string, boolean>>({});
  const csvSort = signal<{ key: string; col: number; dir: "asc" | "desc" } | null>(null);

  const currentFile = () => {
    const list = props.files();
    const idx = props.activeIndex();
    return idx >= 0 && idx < list.length ? list[idx] : null;
  };
  const currentKind = () => props.resourceKind?.() ?? "shared";
  const previewKind = (): ProjectFilePreviewKind | null => {
    const f = currentFile();
    if (!f) return "text";
    return props.previewKindOf ? props.previewKindOf(f) : detectProjectFilePreviewKind(f.name);
  };
  const fetchBytes = (file: ProjectCloudFileEntry) =>
    props.loadBytes
      ? props.loadBytes(file)
      : fetchProjectResourceFileBytes(
          credentials()!,
          props.resourceId(),
          { path: file.path, kind: currentKind() },
          refreshCurrentCredentials,
        );
  const isTooLarge = () => {
    const f = currentFile();
    if (!f || typeof f.size_bytes !== "number") return false;
    return previewKind() === "image"
      ? f.size_bytes > PROJECT_PREVIEW_MAX_IMAGE_BYTES
      : f.size_bytes > PROJECT_PREVIEW_MAX_TEXT_BYTES;
  };
  const currentLegacyCacheKey = () => {
    const f = currentFile();
    const resId = props.resourceId();
    return f && resId ? `${resId}:${f.path}` : "";
  };
  const currentCacheKey = () => {
    const f = currentFile();
    const resId = props.resourceId();
    return f && resId ? `${resId}:${currentKind()}:${f.path}` : "";
  };
  const isRawMode = () => {
    const key = currentCacheKey();
    return key ? Boolean(rawModeByKey()[key]) : false;
  };
  const toggleRawMode = () => {
    const key = currentCacheKey();
    if (!key) return;
    rawModeByKey.set({ ...rawModeByKey(), [key]: !rawModeByKey()[key] });
  };
  const cachedContentForCurrent = (): string | undefined => {
    const cache = projectPreviewContentCache();
    const key = currentCacheKey();
    if (key && cache[key] !== undefined) return cache[key];
    const legacy = currentLegacyCacheKey();
    if (legacy && cache[legacy] !== undefined) return cache[legacy];
    return undefined;
  };
  const cachedImageUriForCurrent = (): string | undefined => {
    const cache = projectPreviewImageUriCache();
    const key = currentCacheKey();
    if (key && cache[key] !== undefined) return cache[key];
    const legacy = currentLegacyCacheKey();
    if (legacy && cache[legacy] !== undefined) return cache[legacy];
    return undefined;
  };

  let fetchSeq = 0;
  effect(() => {
    const f = currentFile();
    const resId = props.resourceId();
    const kind = currentKind();
    const cacheKey = currentCacheKey();
    const pKind = previewKind();
    if (!f || !resId || !cacheKey || !pKind || isTooLarge()) return;
    if (pKind === "image") {
      if (cachedImageUriForCurrent() !== undefined) return;
      if (connectionMode() === "real" && credentials()) {
        const seq = ++fetchSeq;
        void fetchBytes(f)
          .then(({ bytes, contentType }) => {
            if (seq !== fetchSeq) return;
            if (bytes.byteLength > PROJECT_PREVIEW_MAX_IMAGE_BYTES) {
              remoteErrorByKey.set({
                ...remoteErrorByKey(),
                [cacheKey]: tr("team.proj.files.previewTooLarge"),
              });
              return;
            }
            const byName = imageMimeFromFileName(f.name);
            const uri = imageDataUri(bytes, byName.startsWith("image/") ? byName : contentType.split(";")[0]);
            projectPreviewImageUriCache.set({ ...projectPreviewImageUriCache(), [cacheKey]: uri });
          })
          .catch((err: unknown) => {
            if (seq !== fetchSeq) return;
            remoteErrorByKey.set({
              ...remoteErrorByKey(),
              [cacheKey]: messageOf(err),
            });
          });
      }
      return;
    }
    if (cachedContentForCurrent() !== undefined) return;
    if (connectionMode() === "real" && credentials()) {
      const seq = ++fetchSeq;
      const loading = props.loadBytes
        ? props.loadBytes(f).then(({ bytes }) => new TextDecoder().decode(bytes))
        : fetchProjectResourceFileContent(credentials()!, resId, { path: f.path, kind }, refreshCurrentCredentials);
      void loading
        .then((decoded: string) => {
          if (seq !== fetchSeq) return;
          projectPreviewContentCache.set({ ...projectPreviewContentCache(), [cacheKey]: decoded });
        })
        .catch((err: unknown) => {
          if (seq !== fetchSeq) return;
          remoteErrorByKey.set({
            ...remoteErrorByKey(),
            [cacheKey]: messageOf(err),
          });
        });
    }
  });

  const errorText = () => {
    const key = currentCacheKey();
    return key ? (remoteErrorByKey()[key] ?? null) : null;
  };
  const loading = () => {
    const key = currentCacheKey();
    if (!key || !previewKind() || isTooLarge() || connectionMode() !== "real" || !credentials()) return false;
    if (previewKind() === "image") {
      return cachedImageUriForCurrent() === undefined && !remoteErrorByKey()[key];
    }
    return cachedContentForCurrent() === undefined && !remoteErrorByKey()[key];
  };
  const contentText = () => {
    const f = currentFile();
    const key = currentCacheKey();
    if (!f || !key) return "";
    const cached = cachedContentForCurrent();
    if (cached !== undefined) return cached;
    if (connectionMode() !== "real") return `// ${f.name}\n// Path: ${f.path}`;
    return "";
  };
  const parsedCsv = () => {
    if (previewKind() !== "csv") return null;
    const f = currentFile();
    return parseDelimitedTable(contentText(), f?.name);
  };
  const sortedCsvRows = () => {
    const tbl = parsedCsv();
    if (!tbl) return [];
    const sort = csvSort();
    const key = currentCacheKey();
    if (!sort || sort.key !== key) return tbl.rows;
    const col = sort.col;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...tbl.rows].sort((a, b) => {
      const av = a[col] ?? "";
      const bv = b[col] ?? "";
      const an = Number(av);
      const bn = Number(bv);
      if (av !== "" && bv !== "" && Number.isFinite(an) && Number.isFinite(bn)) {
        return (an - bn) * dir;
      }
      return av.localeCompare(bv) * dir;
    });
  };
  const toggleCsvSort = (colIdx: number) => {
    const key = currentCacheKey();
    const cur = csvSort();
    if (!cur || cur.key !== key || cur.col !== colIdx) {
      csvSort.set({ key, col: colIdx, dir: "asc" });
    } else if (cur.dir === "asc") {
      csvSort.set({ key, col: colIdx, dir: "desc" });
    } else {
      csvSort.set(null);
    }
  };

  const canPrev = () => props.activeIndex() > 0;
  const canNext = () => props.activeIndex() < props.files().length - 1;

  const downloading = signal(false);

  async function handleCopy(): Promise<void> {
    const text = contentText();
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    showToast({
      title: ok ? tr("team.proj.files.copied") : tr("chat.media.copyFailed"),
      tone: ok ? "success" : "error",
    });
  }

  async function handleDownload(): Promise<void> {
    const f = currentFile();
    const resId = props.resourceId();
    if (!f || !resId || downloading()) return;
    downloading.set(true);
    try {
      let bytes: Uint8Array;
      let contentType = "text/plain; charset=utf-8";
      if (connectionMode() === "real" && credentials()) {
        const fetched = await fetchBytes(f);
        bytes = fetched.bytes;
        contentType = fetched.contentType;
      } else {
        bytes = new TextEncoder().encode(contentText() || `// ${f.name}\n// Path: ${f.path}\n`);
      }
      const saved = await saveBytesLocally(f.name, bytes, contentType);
      showToast({
        title: trVars("team.proj.files.downloaded", { path: saved.path }),
        tone: "success",
      });
    } catch (err) {
      showToast({
        title: err instanceof Error ? err.message : tr("team.proj.files.downloadFailed"),
        tone: "error",
      });
    } finally {
      downloading.set(false);
    }
  }

  return (
    <TeamDialogShell
      testID="team-project-file-preview-modal"
      escapeId="team-project-file-preview-modal"
      onClose={props.onClose}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" && canPrev()) props.onSelectIndex(props.activeIndex() - 1);
        if (e.key === "ArrowRight" && canNext()) props.onSelectIndex(props.activeIndex() + 1);
      }}
      overlayStyle={() => ({ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["6"] })}
      cardStyle={() => ({
        width: 984,
        maxWidth: "97%",
        height: 604,
        maxHeight: "88%",
        overflow: "hidden",
      })}
    >
          {/* Top Bar (`#95`: `.gitignore` | `< 2 / 15 >` | `复制内容` | `下载` | `用系统程序打开` | `×`) */}
          <View
            style={{
              height: 48,
              paddingHorizontal: SPACE["5"],
              borderBottomWidth: 1,
              borderColor: themeColor("border-default", tokens().borderSubtle),
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: SPACE["3"],
              flexShrink: 0,
            }}
          >
            <Text
              testID="team-project-preview-filename"
              style={{
                flex: 1,
                fontSize: FONT.sm,
                fontWeight: WEIGHT.medium,
                color: themeColor("text-primary", tokens().textPrimary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {currentFile()?.name ?? ""}
            </Text>

            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2.5"], flexShrink: 0 }}>
              {/* Sequence Pager `< 2 / 15 >` */}
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"] }}>
                <Button
                  testID="team-project-preview-prev"
                  disabled={!canPrev()}
                  onPress={() => canPrev() && props.onSelectIndex(props.activeIndex() - 1)}
                  hoverStyle={canPrev() ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) } : undefined}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: RADIUS.md,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: canPrev() ? 1 : 0.35,
                  }}
                >
                  <Icon name="chevron-left" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                </Button>
                <Text
                  testID="team-project-preview-counter"
                  style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}
                >
                  {`${props.activeIndex() + 1} / ${props.files().length}`}
                </Text>
                <Button
                  testID="team-project-preview-next"
                  disabled={!canNext()}
                  onPress={() => canNext() && props.onSelectIndex(props.activeIndex() + 1)}
                  hoverStyle={canNext() ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) } : undefined}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: RADIUS.md,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: canNext() ? 1 : 0.35,
                  }}
                >
                  <Icon name="chevron-right" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                </Button>
              </View>

              <If when={previewKind() === "markdown" || previewKind() === "csv"}>
                <Button
                  testID="team-project-preview-mode-toggle"
                  onPress={toggleRawMode}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: themeColor("border-default", tokens().borderDefault),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1"],
                  }}
                >
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {isRawMode()
                      ? previewKind() === "csv"
                        ? tr("team.proj.files.previewTable")
                        : tr("team.proj.files.previewRendered")
                      : tr("team.proj.files.previewRaw")}
                  </Text>
                </Button>
              </If>

              <If when={previewKind() !== "image" && previewKind() !== null}>
                <Button
                  testID="team-project-preview-copy"
                  onPress={() => void handleCopy()}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 28,
                    paddingHorizontal: SPACE["2"],
                    borderRadius: RADIUS.md,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["1.5"],
                  }}
                >
                  <Icon name="copy" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                    {tr("team.proj.files.copyContent")}
                  </Text>
                </Button>
              </If>

              <Button
                testID="team-project-preview-download"
                disabled={downloading()}
                onPress={() => void handleDownload()}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 28,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.md,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Icon name="download" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.proj.files.download")}
                </Text>
              </Button>

              <If when={!props.loadBytes}>
              <Button
                testID="team-project-preview-open-system"
                onPress={() =>
                  showToast({
                    title: tr("team.proj.files.openSystemUnsupported"),
                    tone: "info",
                  })
                }
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 28,
                  paddingHorizontal: SPACE["2"],
                  borderRadius: RADIUS.md,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["1.5"],
                }}
              >
                <Icon name="external-link" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.proj.files.openSystem")}
                </Text>
              </Button>
              </If>

              <Button
                testID="team-project-preview-close"
                accessibilityLabel={tr("common.close")}
                onPress={() => props.onClose()}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{ width: 28, height: 28, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="x" size={15} color={themeColor("text-secondary", tokens().textSecondary)} />
              </Button>
            </View>
          </View>

          {/* Scrollable Preview Body (Image / Markdown / CSV Table / Monospace Source) */}
          <Scroll
            style={{ flex: 1, minHeight: 0 }}
            contentStyle={{
              paddingHorizontal: SPACE["8"],
              paddingVertical: SPACE["5"],
            }}
          >
            <If
              when={previewKind() !== null && !isTooLarge() && !loading() && !errorText()}
              else={
                <View style={{ alignItems: "center", justifyContent: "center", paddingVertical: SPACE["8"], gap: SPACE["2"] }}>
                  <Text style={{ fontSize: FONT["13"], color: errorText() ? themeColor("error-fg", tokens().destructive) : themeColor("text-tertiary", tokens().textTertiary) }}>
                    {previewKind() === null
                      ? tr("team.attachment.previewUnsupported")
                      : isTooLarge()
                      ? tr("team.proj.files.previewTooLarge")
                      : (errorText() ?? tr("team.inbox.list.loadingMore"))}
                  </Text>
                </View>
              }
            >
              <If
                when={previewKind() === "image"}
                else={
                  <If
                    when={previewKind() === "markdown" && !isRawMode()}
                    else={
                      <If
                        when={previewKind() === "csv" && !isRawMode() && Boolean(parsedCsv()?.headers.length)}
                        else={
                          <CodeText testID="team-project-preview-body" code={contentText()} language={languageOfFile(currentFile()?.name ?? "")} fontSize={FONT["13"]} lineHeight={20} />
                        }
                      >
                        {() => {
                          const tbl = parsedCsv()!;
                          const sort = csvSort();
                          const activeKey = currentCacheKey();
                          return (
                            <View testID="team-project-preview-csv" style={{ gap: SPACE["2"] }}>
                              <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                                {tbl.truncated
                                  ? trVars("team.proj.files.csvTruncated", {
                                      total: String(tbl.totalRows),
                                      shown: String(tbl.rows.length),
                                    })
                                  : trVars("team.proj.files.csvSummary", { total: String(tbl.totalRows) })}
                              </Text>
                              <View
                                style={{
                                  borderRadius: RADIUS.lg,
                                  borderWidth: 1,
                                  borderColor: themeColor("border-default", tokens().borderDefault),
                                  overflow: "hidden",
                                }}
                              >
                                <View
                                  style={{
                                    flexDirection: "row",
                                    backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                                    borderBottomWidth: 1,
                                    borderColor: themeColor("border-default", tokens().borderSubtle),
                                    paddingVertical: SPACE["1.5"],
                                    paddingHorizontal: SPACE["2"],
                                    gap: SPACE["2"],
                                  }}
                                >
                                  <Text style={{ width: 34, fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                                    #
                                  </Text>
                                  {tbl.headers.map((h, cIdx) => {
                                    const activeDir = sort && sort.key === activeKey && sort.col === cIdx ? sort.dir : null;
                                    return (
                                      <Button
                                        testID={`team-project-preview-csv-col-${cIdx}`}
                                        onPress={() => toggleCsvSort(cIdx)}
                                        style={{ flex: 1, minWidth: 80, flexDirection: "row", alignItems: "center", gap: 4, justifyContent: "flex-start" }}
                                      >
                                        <Text style={{ fontSize: FONT["11"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                                          {h}
                                        </Text>
                                        <If when={Boolean(activeDir)}>
                                          <Text style={{ fontSize: FONT["10"], color: themeColor("accent-cta-bg-pure", tokens().accentBg) }}>
                                            {activeDir === "asc" ? "↑" : "↓"}
                                          </Text>
                                        </If>
                                      </Button>
                                    );
                                  })}
                                </View>
                                <Each of={sortedCsvRows()} key={(_, rIdx) => `csv-r-${rIdx}`}>
                                  {(row, rIdx) => (
                                    <View
                                      style={{
                                        flexDirection: "row",
                                        borderBottomWidth: 1,
                                        borderColor: themeColor("border-default", tokens().borderSubtle),
                                        paddingVertical: SPACE["1.5"],
                                        paddingHorizontal: SPACE["2"],
                                        gap: SPACE["2"],
                                      }}
                                    >
                                      <Text style={{ width: 34, fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
                                        {String(rIdx() + 1)}
                                      </Text>
                                      {row().map((cell) => (
                                        <Text
                                          style={{
                                            flex: 1,
                                            minWidth: 80,
                                            fontSize: FONT.xs,
                                            color: themeColor("text-primary", tokens().textPrimary),
                                            numberOfLines: 2,
                                            textOverflow: "ellipsis",
                                          }}
                                        >
                                          {cell}
                                        </Text>
                                      ))}
                                    </View>
                                  )}
                                </Each>
                              </View>
                            </View>
                          );
                        }}
                      </If>
                    }
                  >
                    <MarkdownRenderer
                      testID="team-project-preview-markdown"
                      content={contentText()}
                      selectable
                    />
                  </If>
                }
              >
                <View style={{ alignItems: "center", justifyContent: "center", minHeight: 360 }}>
                  <If
                    when={Boolean(cachedImageUriForCurrent())}
                    else={
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                        {currentFile()?.name ?? ""}
                      </Text>
                    }
                  >
                    <Image
                      testID="team-project-preview-image"
                      src={cachedImageUriForCurrent()!}
                      style={{ width: "100%", height: 460, objectFit: "contain" }}
                    />
                  </If>
                </View>
              </If>
            </If>
          </Scroll>
    </TeamDialogShell>
  );
}
