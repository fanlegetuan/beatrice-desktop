import { effect, Image, Scroll, Text, View } from "nsh";
import { Button, Editor, type EditorRef } from "nsh/base";
import { Mermaid } from "beatrice-native";
import { Icon } from "../../components/Icon";
import { MarkdownRenderer } from "../../components/chat/MarkdownRenderer";
import { tr } from "../../i18n";
import { hasOpenModal, settingsOpen } from "../../state/app/coreSignals";
import type { FileEditorConflict } from "../../state/fileEditorDraftStore";
import { openImageLightbox, openMermaidLightbox } from "../../state/lightboxStore";
import { codeFontSize, resolvedCodeFontFamily } from "../../theme/fontPreferences";
import { activeTheme } from "../../theme/themeStore";
import { InlineHtmlPreview } from "./files/InlineHtmlPreview";
import { isHtmlFilePath } from "./files/fileBrowserViewsModel";

export type FilePreviewKind = "code" | "markdown" | "html" | "svg" | "image" | "pdf" | "drawio";

export function classifyFileKind(path: string): FilePreviewKind {
  const lower = path.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".mdx")) return "markdown";
  if (isHtmlFilePath(lower)) return "html";
  if (lower.endsWith(".svg")) return "svg";
  if (/\.(png|jpe?g|gif|webp|bmp|ico)$/.test(lower)) return "image";
  if (lower.endsWith(".pdf")) return "pdf";
  if (lower.endsWith(".drawio")) return "drawio";
  return "code";
}

export function drawioXmlToMermaid(xml: string): string {
  const labels = [...xml.matchAll(/value="([^"]+)"/g)]
    .map((m) => m[1].replace(/<[^>]+>/g, "").trim())
    .filter((v) => v.length > 0 && v.length < 48)
    .slice(0, 8);
  if (labels.length === 0) return "flowchart LR\n  A[Drawio Diagram] --> B[XML Source]";
  const lines = ["flowchart LR"];
  labels.forEach((lbl, i) => {
    const safe = lbl.replace(/["[\]]/g, "");
    if (i === 0) lines.push(`  N${i}["${safe}"]`);
    else lines.push(`  N${i - 1} --> N${i}["${safe}"]`);
  });
  return lines.join("\n");
}

export interface FilePreviewPaneProps {
  selectedFilePath: () => string;
  editorDraft: () => string;
  onChangeDraft: (next: string) => void;
  savingFile: () => boolean;
  saveError?: () => string | null;
  loadError?: () => string | null;
  fetchingLarge?: () => boolean;
  readOnlyReason?: () => { kind: "truncated" | "binary" | "large-image"; totalBytes?: number; message: string } | null;
  onRetryLoad?: () => void;
  conflict?: () => FileEditorConflict | null;
  onReloadRemote?: () => void;
  onForceOverwrite?: () => void;
  renderPreviewMode: () => boolean;
  onLinkPress?: (url: string) => void;
  previewActive?: boolean;
  archiveMsg: () => string | null;
}

/** The open file filling the file tab: Markdown, HTML, SVG, images and Draw.io shown, everything else (or on request) edited. */
export function FilePreviewPane(props: FilePreviewPaneProps) {
  const tokens = () => activeTheme().tokens;
  const fileKind = () => classifyFileKind(props.selectedFilePath());
  let codeEditorRef: EditorRef | null = null;

  // Release native <Editor> focus whenever Settings or a modal dialog covers FilesTab so
  // Editor's built-in Escape/key bindings never swallow dialog Escape or background input (W04).
  effect(() => {
    if (settingsOpen() || hasOpenModal()) {
      try {
        codeEditorRef?.blur();
      } catch {
        // Ignore on targets without programmatic blur
      }
    }
  });

  return (
    <View
      testID="rsb-file-preview"
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        gap: 6,
      }}
    >
      <If when={props.archiveMsg()}>
        {(m) => <Text style={{ marginHorizontal: 12, marginTop: 8, fontSize: 11, color: tokens().success }}>{m()}</Text>}
      </If>

      <If when={props.saveError?.() ?? null}>
        {(errText) => (
          <View
            testID="rsb-file-save-error"
            role="alert"
            style={{
              marginHorizontal: 12,
              marginTop: 8,
              paddingHorizontal: 8,
              paddingVertical: 5,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: tokens().destructive,
              backgroundColor: tokens().surfaceElevated,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Icon name="circle-alert" size={12} color={tokens().destructive} />
            <Text style={{ flex: 1, minWidth: 0, fontSize: 11, color: tokens().destructive }}>
              {errText()}
            </Text>
          </View>
        )}
      </If>

      <If when={props.conflict?.() ?? null}>
        {(conflictInfo) => (
          <View
            testID="rsb-file-conflict-banner"
            role="alert"
            style={{
              marginHorizontal: 12,
              marginTop: 8,
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: tokens().warning,
              backgroundColor: tokens().surfaceElevated,
              gap: 6,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="triangle-alert" size={12} color={tokens().warning} />
              <Text style={{ flex: 1, minWidth: 0, fontSize: 11, color: tokens().textPrimary }}>
                {conflictInfo().message}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Button
                testID="rsb-file-conflict-reload-btn"
                onPress={() => props.onReloadRemote?.()}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: tokens().surfaceCard,
                  borderWidth: 1,
                  borderColor: tokens().borderSubtle,
                }}
              >
                <Text style={{ fontSize: 11, color: tokens().textPrimary }}>
                  {tr("rsb.files.conflictReload")}
                </Text>
              </Button>
              <Button
                testID="rsb-file-conflict-overwrite-btn"
                disabled={props.savingFile()}
                onPress={() => props.onForceOverwrite?.()}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: tokens().warning,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().accentFg }}>
                  {tr("rsb.files.conflictOverwrite")}
                </Text>
              </Button>
            </View>
          </View>
        )}
      </If>

      <View style={{ flex: 1, minHeight: 0 }}>
        <If
          when={Boolean(props.loadError?.())}
          else={
            <If
              when={Boolean(props.fetchingLarge?.())}
              else={
                <If
                  when={Boolean(props.readOnlyReason?.())}
                  else={
                    <If
                      when={props.renderPreviewMode() && fileKind() === "pdf"}
                      else={
                        <If
                          when={props.renderPreviewMode() && fileKind() === "html"}
                          else={
                            <If
                              when={props.renderPreviewMode() && (fileKind() === "svg" || fileKind() === "image")}
                              else={
                                <If
                                  when={props.renderPreviewMode() && fileKind() === "drawio"}
                                  else={
                                    <If
                                      when={props.renderPreviewMode() && fileKind() === "markdown"}
                                      else={
                                        <Editor
                                          testID="rsb-file-code-editor"
                                          ref={(node) => {
                                            codeEditorRef = node;
                                          }}
                                          value={props.editorDraft()}
                                          language={props.selectedFilePath() || "plaintext"}
                                          lineNumbers
                                          fontFamily={resolvedCodeFontFamily()}
                                          fontSize={codeFontSize()}
                                          onChange={({ value }) => props.onChangeDraft(value)}
                                          style={{ flex: 1 }}
                                        />
                                      }
                                    >
                                      <Scroll
                                        testID="rsb-file-markdown"
                                        style={{ flex: 1 }}
                                        contentStyle={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 96 }}
                                      >
                                        <MarkdownRenderer
                                          content={props.editorDraft()}
                                          railCompact
                                          onLinkPress={({ url }) => props.onLinkPress?.(url)}
                                          onImagePress={({ image }) => openImageLightbox(image.src, image.alt || "Image")}
                                        />
                                      </Scroll>
                                    </If>
                                  }
                                >
                                  <View testID="rsb-drawio-preview" style={{ flex: 1, gap: 4 }}>
                                    <Button
                                      onPress={() => {
                                        const mmd = drawioXmlToMermaid(props.editorDraft());
                                        openMermaidLightbox(Mermaid.renderDataUri(mmd), mmd, props.selectedFilePath());
                                      }}
                                      style={{ flex: 1 }}
                                    >
                                      <Image
                                        src={Mermaid.renderDataUri(drawioXmlToMermaid(props.editorDraft()))}
                                        style={{ width: "100%", height: "100%", objectFit: "contain" }}
                                      />
                                    </Button>
                                  </View>
                                </If>
                              }
                            >
                              <Button
                                testID="rsb-image-preview-btn"
                                onPress={() => {
                                  const uri =
                                    fileKind() === "svg"
                                      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(props.editorDraft())}`
                                      : props.editorDraft();
                                  openImageLightbox(uri, props.selectedFilePath());
                                }}
                                style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
                              >
                                <Image
                                  src={
                                    fileKind() === "svg"
                                      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(props.editorDraft())}`
                                      : props.editorDraft()
                                  }
                                  style={{ width: "100%", height: "100%", objectFit: "contain" }}
                                />
                              </Button>
                            </If>
                          }
                        >
                          <InlineHtmlPreview
                            relPath={props.selectedFilePath()}
                            htmlContent={props.editorDraft()}
                            active={props.previewActive}
                          />
                        </If>
                      }
                    >
                      <View
                        testID="rsb-pdf-preview-card"
                        style={{
                          flex: 1,
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 6,
                          padding: 10,
                          borderRadius: 6,
                          backgroundColor: tokens().surfaceElevated,
                        }}
                      >
                        <Icon name="file-text" size={20} color={tokens().accentBg} />
                        <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().textPrimary }}>
                          {`PDF Document · ${props.selectedFilePath()}`}
                        </Text>
                        <Text style={{ fontSize: 11, color: tokens().textTertiary }}>
                          {props.editorDraft().length > 0
                            ? `${props.editorDraft().length} bytes · 点击下载查看完整 PDF`
                            : "PDF 文档 · 点击下载按钮保存并查看"}
                        </Text>
                      </View>
                    </If>
                  }
                >
                  <View style={{ flex: 1, minHeight: 0, gap: 6 }}>
                    <View
                      testID="rsb-file-truncated-banner"
                      role="status"
                      style={{
                        marginHorizontal: 12,
                        marginTop: 8,
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: tokens().warning,
                        backgroundColor: tokens().surfaceElevated,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <Icon name="info" size={12} color={tokens().warning} />
                      <Text style={{ flex: 1, minWidth: 0, fontSize: 11, color: tokens().textPrimary }}>
                        {props.readOnlyReason?.()?.message || tr("rsb.files.truncatedReadOnly")}
                      </Text>
                    </View>
                    <If when={props.readOnlyReason?.()?.kind === "truncated"}>
                      <Scroll style={{ flex: 1, minHeight: 0 }}>
                        <Text
                          testID="rsb-file-truncated-preview"
                          style={{ fontSize: 12, color: tokens().textPrimary, padding: 6 }}
                        >
                          {props.editorDraft()}
                        </Text>
                      </Scroll>
                    </If>
                  </View>
                </If>
              }
            >
              <View
                testID="rsb-file-fetching-large"
                style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6, padding: 12 }}
              >
                <Text style={{ fontSize: 12, color: tokens().textSecondary }}>
                  {tr("rsb.files.fetchingLarge")}
                </Text>
              </View>
            </If>
          }
        >
          <View
            testID="rsb-file-load-error"
            role="alert"
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              padding: 12,
              borderRadius: 6,
              backgroundColor: tokens().surfaceElevated,
            }}
          >
            <Icon name="circle-alert" size={18} color={tokens().destructive} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().destructive }}>
              {`${tr("rsb.files.openFailed")}: ${props.selectedFilePath()}`}
            </Text>
            <Text style={{ fontSize: 11, color: tokens().textSecondary }}>
              {props.loadError?.() ?? ""}
            </Text>
            <If when={Boolean(props.onRetryLoad)}>
              <Button
                testID="rsb-file-load-retry-btn"
                onPress={() => props.onRetryLoad?.()}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 6,
                  backgroundColor: tokens().accentBg,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "600", color: tokens().accentFg }}>
                  {tr("rsb.files.retryLoad")}
                </Text>
              </Button>
            </If>
          </View>
        </If>
      </View>
    </View>
  );
}
