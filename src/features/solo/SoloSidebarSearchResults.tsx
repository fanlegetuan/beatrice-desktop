/**
 * INPUT:  Active `sidebarSearchQuery`, all Solo `sessions`, loaded `messagesBySession`, `workspaces`,
 *         and independent search filter/sort state from `sidebarSearchStore.ts`.
 * OUTPUT: Dedicated inline search results body (`#48`) aligned 1:1 with Electron `ConversationSearchBox.tsx`
 *         (`SearchResultsBody`, `SearchResultRow`, `SearchHitRow`): circular chat icon, bold-highlighted title,
 *         match-kind badge (`标题+内容`/`标题`/`内容`), metadata (`关键词匹配 · <time> · <uri>`),
 *         up to 3 clickable content snippet rows with yellow keyword highlights, and `还有 N 处相关` expansion.
 * POS:    Solo left-sidebar inline search results overlay (`src/features/solo/`).
 */
import { Text, View, computed, signal, effect, untracked } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { currentLocale, tr, trVars } from "../../i18n";
import {
  messagesBySession,
  selectSoloSession,
  listedSessions,
  sidebarSearchQuery,
  workspaces,
} from "../../state/appStore";
import {
  getMessageSearchableText,
  openFindBar,
  setFindQueryAtMessage,
} from "../../state/findInPageStore";
import {
  buildKeywordHighlightSegments,
  buildTitleHighlightSegments,
  collectSidebarSearchContentHits,
  compareSidebarSearchEntries,
  currentSidebarSearchFilters,
  evaluateSidebarSearchSession,
  sidebarSearchSortBy,
  type HighlightSegment,
  type SidebarSearchContentHit,
  type SidebarSearchMatchResult,
} from "../../state/sidebarSearchStore";
import { sessionMatchesTagFilter } from "../../state/taskTagsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloSessionItem } from "../../transport/types";
import { formatSidebarRelativeTime } from "./chatLayoutModel";
import { TaskTagDots } from "./TaskTagComponents";
import { sessionsContaining } from "../../state/persistence";
import { loadedMessages, messageCount, readAhead } from "../../state/messageStore";
import { getNativeStore } from "../../state/app/coreSignals";
import { reportSilentError } from "../../state/diagnosticsStore";

const MAX_VISIBLE_HITS_PER_RESULT = 3;

interface SearchResultEntry {
  session: SoloSessionItem;
  match: SidebarSearchMatchResult;
  hits: SidebarSearchContentHit[];
  workspaceUri: string;
}

function formatRelTime(ts?: number | string): string {
  if (!ts) return "";
  const iso = typeof ts === "number" ? new Date(ts).toISOString() : String(ts);
  return formatSidebarRelativeTime(iso, Date.now(), currentLocale() === "en-US" ? "en" : "zh-CN");
}

function HighlightedText(props: {
  segments: () => HighlightSegment[];
  fontSize: number;
  lineHeight: number;
  fontWeight?: "400" | "500" | "600";
  baseColor: () => string;
  numberOfLines?: number;
  highlightVariant?: "mark" | "bold";
}) {
  const tokens = () => activeTheme().tokens;
  const markBg = () => themeColor("search-match-bg", "#fde68a");
  const markFg = () => themeColor("search-match-fg", tokens().textPrimary);
  const isBoldOnly = () => props.highlightVariant === "bold";

  return (
    <Text
      style={{
        fontSize: props.fontSize,
        lineHeight: props.lineHeight,
        fontWeight: props.fontWeight,
        color: props.baseColor(),
        numberOfLines: props.numberOfLines,
        textOverflow: props.numberOfLines ? "ellipsis" : undefined,
      }}
    >
      <Each of={props.segments()} key={(_seg, idx) => String(idx)}>
        {(seg) => (
          <Text
            style={
              seg().highlighted
                ? isBoldOnly()
                  ? {
                      color: themeColor("msg-assistant-text", tokens().textPrimary),
                      fontWeight: WEIGHT.semibold,
                    }
                  : {
                      backgroundColor: markBg(),
                      color: markFg(),
                      fontWeight: WEIGHT.medium,
                    }
                : {
                    color: props.baseColor(),
                  }
            }
          >
            {seg().text}
          </Text>
        )}
      </Each>
    </Text>
  );
}

function SearchResultRow(props: { entry: () => SearchResultEntry; query: () => string }) {
  const tokens = () => activeTheme().tokens;
  const expanded = signal(false);
  const sess = () => props.entry().session;
  const match = () => props.entry().match;
  const allHits = () => props.entry().hits;
  const visibleHits = () =>
    expanded() ? allHits() : allHits().slice(0, MAX_VISIBLE_HITS_PER_RESULT);
  const hiddenHitCount = () => Math.max(0, allHits().length - visibleHits().length);

  const titleSegments = () => buildTitleHighlightSegments(sess().title, match().titleIndices);
  const kindLabel = () => {
    const k = match().matchKind;
    if (k === "both") return tr("solo.search.kind.both");
    if (k === "content") return tr("solo.search.kind.content");
    return tr("solo.search.kind.title");
  };
  const sourceLabel = () =>
    allHits().length > 0 ? tr("solo.search.source.keyword") : tr("solo.search.source.titleOnly");
  const metaText = () =>
    [sourceLabel(), formatRelTime(sess().updatedAt), props.entry().workspaceUri]
      .filter(Boolean)
      .join(" · ");

  function openSession(jumpWithQuery: boolean, targetMessageId?: string): void {
    const sid = sess().id;
    selectSoloSession(sid);
    if (jumpWithQuery && props.query().trim()) {
      const msgs = (messagesBySession()[sid] ?? []).map((m) => ({
        id: m.id,
        text: getMessageSearchableText(m),
      }));
      setFindQueryAtMessage(props.query().trim(), targetMessageId ?? null, msgs);
      openFindBar();
    }
  }

  return (
    <View
      testID={`solo-search-result-${sess().id}`}
      style={{
        borderRadius: RADIUS.lg,
        backgroundColor: "transparent",
        paddingBottom: visibleHits().length > 0 ? SPACE["1.5"] : 0,
      }}
    >
      <Button
        testID={sess().pinned ? `solo-pinned-${sess().id}` : `solo-session-${sess().id}`}
        accessibilityLabel={sess().title}
        onPress={() => openSession(false)}
        hoverStyle={{ backgroundColor: themeColor("cmd-palette-item-hover", tokens().sidebarItemHover) }}
        style={{
          width: "100%",
          borderRadius: RADIUS.lg,
          paddingHorizontal: SPACE["2.5"],
          paddingVertical: SPACE["2"],
          flexDirection: "row",
          alignItems: "flex-start",
          gap: SPACE["2"],
        }}
      >
        <View
          style={{
            marginTop: 1,
            width: 20,
            height: 20,
            borderRadius: RADIUS.full,
            backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Icon
            name="message-square"
            size={12}
            color={themeColor("cmd-palette-item-icon", tokens().textSecondary)}
          />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], minWidth: 0 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <HighlightedText
                segments={titleSegments}
                fontSize={FONT["13"]}
                lineHeight={18}
                fontWeight={WEIGHT.medium}
                baseColor={() => themeColor("text-primary", tokens().textPrimary)}
                numberOfLines={1}
                highlightVariant="bold"
              />
            </View>
            <TaskTagDots sessionId={sess().id} />
            <View
              testID={`solo-search-kind-${sess().id}`}
              style={{
                flexShrink: 0,
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
              }}
            >
              <Text
                style={{
                  fontSize: FONT["10"],
                  lineHeight: 12,
                  color: themeColor("text-tertiary", tokens().textTertiary),
                }}
              >
                {kindLabel()}
              </Text>
            </View>
          </View>
          <If when={Boolean(metaText())}>
            <Text
              style={{
                fontSize: FONT["11"],
                lineHeight: 14,
                color: themeColor("text-tertiary", tokens().textTertiary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {metaText()}
            </Text>
          </If>
        </View>
      </Button>

      <If when={visibleHits().length > 0}>
        <View style={{ paddingLeft: 32, paddingRight: SPACE["2"], gap: SPACE["1"] }}>
          <Each of={visibleHits()} key={(hit) => hit.messageId}>
            {(hit) => {
              const hitTime = () => formatRelTime(hit().createdAt ?? sess().updatedAt);
              const hitMeta = () =>
                [hitTime(), tr("solo.search.source.keyword")].filter(Boolean).join(" · ");
              return (
                <Button
                  testID={`solo-search-hit-${sess().id}-${hit().messageId}`}
                  onPress={() => openSession(true, hit().messageId)}
                  hoverStyle={{
                    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                    borderColor: themeColor("border-default", tokens().borderDefault),
                  }}
                  style={{
                    width: "100%",
                    borderRadius: RADIUS.md,
                    borderWidth: 1,
                    borderColor: "transparent",
                    paddingHorizontal: SPACE["2"],
                    paddingVertical: 5,
                    gap: 3,
                  }}
                >
                  <HighlightedText
                    segments={() => buildKeywordHighlightSegments(hit().preview, props.query())}
                    fontSize={FONT.xs}
                    lineHeight={16}
                    baseColor={() => themeColor("text-secondary", tokens().textSecondary)}
                    numberOfLines={2}
                  />
                  <Text
                    style={{
                      fontSize: FONT["10"],
                      lineHeight: 12,
                      color: themeColor("text-tertiary", tokens().textTertiary),
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {hitMeta()}
                  </Text>
                </Button>
              );
            }}
          </Each>
          <If when={hiddenHitCount() > 0}>
            <Button
              testID={`solo-search-more-hits-${sess().id}`}
              onPress={() => expanded.set(true)}
              hoverStyle={{
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                borderColor: themeColor("border-default", tokens().borderDefault),
              }}
              style={{
                width: "100%",
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: "transparent",
                paddingHorizontal: SPACE["2"],
                paddingVertical: 5,
              }}
            >
              <Text
                style={{
                  fontSize: FONT["10"],
                  lineHeight: 13,
                  color: themeColor("text-tertiary", tokens().textTertiary),
                }}
              >
                {trVars("solo.search.moreHits", { count: hiddenHitCount() })}
              </Text>
            </Button>
          </If>
        </View>
      </If>
    </View>
  );
}

export function SoloSidebarSearchResults() {
  const tokens = () => activeTheme().tokens;
  const query = () => sidebarSearchQuery();

  // What is only in the database is looked for there, and read when it fits: the list grows by it.
  effect(() => {
    const wanted = query().trim();
    if (!wanted) return;
    let on = true;
    const timer = setTimeout(() => {
      void sessionsContaining(getNativeStore(), wanted)
        .then((ids) => (ids && on ? readAhead(untracked(listedSessions).filter(({ id }) => ids.has(id)).map(({ id }) => id), () => on) : undefined))
        .catch((err) => reportSilentError("solo.sidebarSearch", err));
    }, 150);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  });

  const entries = computed<SearchResultEntry[]>(() => {
    const rawQuery = query();
    const filters = currentSidebarSearchFilters();
    const sortBy = sidebarSearchSortBy();
    const wsById = new Map(workspaces().map((w) => [w.id, w]));
    const nowMs = Date.now();
    const matched: SearchResultEntry[] = [];

    for (const s of listedSessions()) {
      if (s.ephemeralDraft && messageCount(s.id) === 0) continue;
      if (!sessionMatchesTagFilter(s.id)) continue;
      const m = evaluateSidebarSearchSession(s, loadedMessages(s.id), rawQuery, filters, nowMs);
      if (!m) continue;
      const ws = wsById.get(s.workspaceId);
      const workspaceUri = ws?.rootUri || (ws ? ws.name : "awb://default");
      const hits = collectSidebarSearchContentHits(loadedMessages(s.id), rawQuery);
      matched.push({ session: s, match: m, hits, workspaceUri });
    }

    return matched.sort((a, b) => compareSidebarSearchEntries(a, b, sortBy));
  });

  return (
    <View testID="solo-sidebar-search-results" style={{ gap: SPACE["1"] }}>
      <If
        when={entries().length > 0}
        else={
          <View
            testID="solo-search-no-results"
            style={{
              paddingVertical: SPACE["6"],
              paddingHorizontal: SPACE["3"],
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: FONT.xs,
                color: themeColor("sidebar-list-muted", tokens().textTertiary),
                textAlign: "center",
              }}
            >
              {tr("solo.searchNoResults")}
            </Text>
          </View>
        }
      >
        <Each of={entries()} key={(entry) => entry.session.id}>
          {(entry) => <SearchResultRow entry={entry} query={query} />}
        </Each>
      </If>
    </View>
  );
}
