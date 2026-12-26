/**
 * [INPUT]:  The discussions of an issue, where each is on the page, and how far it is scrolled.
 * [OUTPUT]: At the right edge a mark for each, dark for what is in view. Pressing one goes there; resting on them shows what they stand for.
 * [POS]:    `src/features/team/`, over the text in `IssueDetailPane.tsx`. Upstream: `issues/detail/ThreadMinimap.tsx`.
 */
import { Scroll, Text, View, cleanup, computed, effect, signal, untracked, type JSX, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { themeColor } from "../../theme/themeStore";
import type { TeamCommentEntry, TeamIssueDetail } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { authorOf } from "./IssueCommentCard";
import { TeamAvatarBadge } from "./TeamNavBits";
import { MAX_RAIL_TICKS, commentTitle } from "./issueDetailModel";

const OPEN_MS = 150;
const CLOSE_MS = 200;
/** The marks follow once the page has come to rest. */
const SETTLE_MS = 80;

interface Item {
  id: string;
  kind: "overview" | "subIssues" | "discussion" | "reply";
  comment?: TeamCommentEntry;
  root?: TeamCommentEntry;
}

export function IssueThreadMinimap(props: {
  issue: TeamIssueDetail;
  subIssues: { done: number; total: number };
  /** The place of an item; the overview has none, it is the top. */
  nodeOf: (id: string) => ViewRef | undefined;
  scroller: () => ViewRef | null;
  /** Changes as the page is scrolled or grows. */
  moved: () => unknown;
  onJump: (id: string) => void;
}): JSX.Element {
  const inView = signal<ReadonlySet<string>>(new Set());
  const pointed = signal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    clearTimeout(timer);
    clearTimeout(settle);
  });

  const items = computed((): Item[] => {
    const comments = props.issue.comments.filter((comment) => !comment.deleted_at);
    const byId = new Map(comments.map((comment) => [comment.id, comment]));
    const rootOf = (comment: TeamCommentEntry): TeamCommentEntry => byId.get(comment.thread_root_id ?? "") ?? byId.get(comment.parent_id ?? "") ?? comment;
    return [
      { id: "overview", kind: "overview" },
      ...(props.subIssues.total > 0 ? [{ id: "sub-issues", kind: "subIssues" } as const] : []),
      ...comments
        .filter((comment) => rootOf(comment) === comment)
        .flatMap((root): Item[] => [
          { id: root.id, kind: "discussion", comment: root, root },
          // Of a settled one only how it began.
          ...(root.resolved_at ? [] : comments.filter((comment) => comment !== root && rootOf(comment) === root).map((comment) => ({ id: comment.id, kind: "reply" as const, comment, root }))),
        ]),
    ];
  });
  const marks = computed(() => (items().length <= MAX_RAIL_TICKS ? items() : items().filter((item) => item.kind !== "reply")));
  const lit = (item: Item): boolean => {
    const at = items().find(({ id }) => id === pointed());
    return at !== undefined && (at.id === item.id || (at.kind === "reply" && at.root?.id === item.id && !marks().includes(at)));
  };

  async function look(): Promise<void> {
    const around = await props.scroller()?.measure();
    if (!around) return;
    const top = around.pagePosition.y;
    const bottom = top + around.bounds.size.height;
    const seen = await Promise.all(
      marks().map(async ({ id }) => {
        const place = await props.nodeOf(id)?.measure();
        return place && place.pagePosition.y < bottom && place.pagePosition.y + place.bounds.size.height > top ? id : null;
      }),
    );
    inView.set(new Set(seen.filter((id): id is string => id !== null)));
  }
  effect(() => {
    void props.moved();
    void marks();
    clearTimeout(settle);
    settle = setTimeout(() => void untracked(look).catch((err) => reportSilentError("team.minimap", err)), SETTLE_MS);
  });

  const point = (id: string): void => {
    clearTimeout(timer);
    if (pointed() !== null) pointed.set(id);
    else timer = setTimeout(() => pointed.set(id), OPEN_MS);
  };
  const leave = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => pointed.set(null), CLOSE_MS);
  };
  const stay = (): void => clearTimeout(timer);
  const nameOf = (comment: TeamCommentEntry) => authorOf(props.issue, comment.author_type, comment.author_id, comment.author_name);
  const titleOf = (item: Item): string => {
    if (item.kind === "overview") return props.issue.title || tr("teamIssues.threadNav.overview");
    if (item.kind === "subIssues") return tr("teamIssues.detail.subIssues");
    return commentTitle(item.comment!.content) || nameOf(item.comment!).name;
  };
  const labelOf = (item: Item): string => {
    if (item.kind === "reply") return trVars("teamIssues.threadNav.replyLabel", { author: nameOf(item.comment!).name, title: titleOf(item) });
    return item.comment?.resolved_at ? trVars("teamIssues.threadNav.resolvedLabel", { title: titleOf(item) }) : titleOf(item);
  };

  return (
    <If when={items().length > 1}>
      <View testID="team-issue-minimap" style={{ position: "absolute", top: 48, bottom: 96, right: SPACE["3"], zIndex: 13, justifyContent: "center", pointerEvents: "box-none" }}>
        <View accessibilityLabel={tr("teamIssues.threadNav.label")} onMouseLeave={leave} style={{ maxHeight: "100%", overflow: "hidden" }}>
          <Each of={marks()} key={(item) => item.id}>
            {(item) => {
              const small = () => item().kind === "reply";
              return (
                <Button
                  testID={`team-minimap-item-${item().id}`}
                  accessibilityLabel={labelOf(item())}
                  onMouseEnter={() => point(item().id)}
                  onPress={() => props.onJump(item().id)}
                  style={{ width: 20, height: small() ? 7 : 14, flexShrink: 1, minHeight: small() ? 4 : 5, alignItems: "flex-end", justifyContent: "center" }}
                >
                  <View style={{ height: 2, borderRadius: RADIUS.full, width: (small() ? 6 : 12) * (lit(item()) ? 1.6 : 1), backgroundColor: lit(item()) ? themeColor("accent-cta-bg", paint.primary()) : inView().has(item().id) ? paint.secondary() : paint.border() }} />
                </Button>
              );
            }}
          </Each>
        </View>
        <If when={pointed() !== null}>
          <View
            onMouseEnter={stay}
            onMouseLeave={leave}
            style={{ position: "absolute", right: 28, width: 320, maxHeight: "90%", borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border(), backgroundColor: themeColor("popover", paint.elevated()), boxShadow: themeShadow("menu"), overflow: "hidden" }}
          >
            <Scroll contentStyle={{ padding: SPACE["2"] }}>
              <Each of={items()} key={(item) => item.id}>{(item) => <Row item={item()} />}</Each>
            </Scroll>
          </View>
        </If>
      </View>
    </If>
  );

  function Row(row: { item: Item }): JSX.Element {
    const active = () => pointed() === row.item.id;
    const small = () => row.item.kind === "reply";
    return (
      <Button
        testID={`team-minimap-row-${row.item.id}`}
        accessibilityLabel={labelOf(row.item)}
        onMouseEnter={() => pointed.set(row.item.id)}
        onPress={() => props.onJump(row.item.id)}
        hoverStyle={{ backgroundColor: paint.hover() }}
        style={{ marginLeft: small() ? SPACE["3"] : 0, paddingHorizontal: SPACE["3"], paddingVertical: small() ? SPACE["1"] : SPACE["2"], borderRadius: RADIUS.md, flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
      >
        <If when={row.item.comment}>{(comment) => <TeamAvatarBadge name={nameOf(comment()).name} avatar={nameOf(comment()).avatar} kind={nameOf(comment()).kind} size={small() ? 16 : 20} />}</If>
        <Text style={{ flex: 1, minWidth: 0, fontSize: small() ? FONT.xs : FONT.sm, fontWeight: active() ? WEIGHT.medium : WEIGHT.normal, color: active() ? paint.primary() : paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{titleOf(row.item)}</Text>
        <If when={row.item.kind === "discussion" && row.item.comment?.resolved_at}>
          <Icon name="circle-check" size={14} color={themeColor("diff-add-fg", paint.success())} />
        </If>
        <If when={row.item.kind === "subIssues"}>
          <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>{`${props.subIssues.done}/${props.subIssues.total}`}</Text>
        </If>
      </Button>
    );
  }
}
