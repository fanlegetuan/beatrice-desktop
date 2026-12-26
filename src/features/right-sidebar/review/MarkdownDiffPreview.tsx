/**
 * MarkdownDiffPreview — rich Markdown preview mode for changed Markdown files in the Review tab,
 * falling back cleanly to the normal unified/split diff with an upstream FallbackNotice banner.
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/features/right-sidebar/plugins/review/DiffViewer/MarkdownDiffPreview.tsx`
 */
import { createMotion, effect, linkedSignal, reduceMotion, Text, untracked, View, type JSX, type Signal } from "nsh";
import { Icon } from "../../../components/Icon";
import { MarkdownRenderer } from "../../../components/chat/MarkdownRenderer";
import { tr, trVars } from "../../../i18n";
import { FONT, MOTION, RADIUS, SPACE } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import {
  formatPreviewBytes,
  type ReviewFileDiff,
  type ReviewMarkdownPreviewData,
} from "./reviewDiffModel";
import { messageOf } from "../../../utils/errors";

type MarkdownPreviewState =
  | { status: "loading" }
  | { status: "loaded"; data: ReviewMarkdownPreviewData & { content: string } }
  | { status: "unavailable"; data: ReviewMarkdownPreviewData }
  | { status: "error"; message: string };

function fallbackReasonText(data: ReviewMarkdownPreviewData): string {
  if (data.reason === "too-large") {
    return trVars("rightSidebar.review.richPreview.tooLarge", {
      size: formatPreviewBytes(data.size) ?? "",
      maxSize: formatPreviewBytes(data.maxBytes) ?? "",
    });
  }
  if (data.error) return data.error;
  const reasonKey = `rightSidebar.review.richPreview.reason.${data.reason ?? "read-error"}`;
  return tr(reasonKey, tr("rightSidebar.review.richPreview.loadFailed"));
}

function FallbackNotice(props: { message: string }) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      testID="review-markdown-fallback-notice"
      style={{
        marginBottom: SPACE["2"],
        flexDirection: "row",
        alignItems: "flex-start",
        gap: SPACE["2"],
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        backgroundColor: themeColor("surface", tokens().surfaceCard),
        paddingHorizontal: SPACE["3"],
        paddingVertical: SPACE["2"],
      }}
    >
      <View style={{ marginTop: 2, flexShrink: 0 }}>
        <Icon
          name="triangle-alert"
          size={13}
          color={themeColor("text-tertiary", tokens().textTertiary)}
        />
      </View>
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: FONT["11"],
          lineHeight: 17,
          color: themeColor("text-secondary", tokens().textSecondary),
        }}
      >
        {`${tr("rightSidebar.review.richPreview.fallbackTitle")} ${props.message}`}
      </Text>
    </View>
  );
}

export interface MarkdownDiffPreviewProps {
  diff: ReviewFileDiff;
  loadMarkdownPreview: (diff: ReviewFileDiff) => Promise<ReviewMarkdownPreviewData>;
  fallback: JSX.Element;
}

export function MarkdownDiffPreview(props: MarkdownDiffPreviewProps) {
  const tokens = () => activeTheme().tokens;
  let loadedDiffId: string | null = null;
  let stateInit = false;
  const state: Signal<MarkdownPreviewState> = linkedSignal<MarkdownPreviewState>(() => {
    const diffId = props.diff.id;
    if (!stateInit) {
      stateInit = true;
      return { status: "loading" };
    }
    // Upstream MarkdownDiffPreview.tsx:73: keep already-loaded preview on same-file refreshes.
    return loadedDiffId === diffId ? untracked(state) : { status: "loading" };
  });
  const spinMotion = createMotion();

  effect(() => {
    if (state().status === "loading" && !reduceMotion()) {
      void spinMotion.play("spin", { duration: MOTION.spinnerCycle, iterations: "infinite" });
      return () => spinMotion.stop();
    }
    spinMotion.stop();
    return undefined;
  });

  effect(() => {
    const diff = props.diff;
    const loader = props.loadMarkdownPreview;
    let cancelled = false;
    loader(diff).then(
      (data) => {
        if (cancelled) return;
        if (data.content !== null) {
          loadedDiffId = data.diffId;
          state.set({ status: "loaded", data: { ...data, content: data.content } });
        } else {
          loadedDiffId = null;
          state.set({ status: "unavailable", data });
        }
      },
      (err: unknown) => {
        if (!cancelled) {
          loadedDiffId = null;
          state.set({
            status: "error",
            message: messageOf(err),
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  });

  return (
    <View style={{ minWidth: 0 }}>
      <If when={state().status === "loading"}>
        <View
          testID="review-markdown-preview-loading"
          style={{
            minHeight: 160,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: SPACE["2"],
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface", tokens().surfaceCard),
          }}
        >
          <View style={{ ...spinMotion.style }}>
            <Icon
              name="loader-circle"
              size={16}
              color={themeColor("text-tertiary", tokens().textTertiary)}
            />
          </View>
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {tr("rightSidebar.review.richPreview.loading")}
          </Text>
        </View>
      </If>

      <If when={state().status === "error"}>
        <View style={{ minWidth: 0 }}>
          <FallbackNotice
            message={(() => {
              const cur = state();
              return cur.status === "error" ? cur.message : "";
            })()}
          />
          {props.fallback}
        </View>
      </If>

      <If when={state().status === "unavailable"}>
        <View style={{ minWidth: 0 }}>
          <FallbackNotice
            message={(() => {
              const cur = state();
              return cur.status === "unavailable" ? fallbackReasonText(cur.data) : "";
            })()}
          />
          {props.fallback}
        </View>
      </If>

      <If when={state().status === "loaded"}>
        <View
          testID="review-markdown-preview"
          style={{
            minWidth: 0,
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            paddingHorizontal: SPACE["4"],
            paddingVertical: SPACE["3"],
          }}
        >
          <MarkdownRenderer
            testID="review-markdown-preview-body"
            content={(() => {
              const cur = state();
              return cur.status === "loaded" ? cur.data.content : "";
            })()}
            selectable
          />
        </View>
      </If>
    </View>
  );
}
