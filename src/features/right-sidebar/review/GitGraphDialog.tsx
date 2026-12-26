/**
 * [INPUT]:  The work folder's repository.
 * [OUTPUT]: Its commits with the lines of their branches, to look at only: a press on one shows its details below.
 * [POS]:    `src/features/right-sidebar/review/`, opened from `BranchSwitcher.tsx`. Mounted while it is open.
 *           Upstream: `features/git/{GitGraphDialog,GraphRow}.tsx`.
 */
import { Canvas, List, Text, View, computed, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { tr, trVars } from "../../../i18n";
import {
  GRAPH_ROW_HEIGHT,
  graphBend,
  graphDate,
  graphLaneX,
  graphNodeY,
  layoutGitGraph,
  relatedCommits,
  type GitGraphCommit,
  type GitGraphRef,
  type GraphRow,
} from "../../../protocol/gitGraph";
import { gitFolder } from "../../../state/reviewStore";
import { withHexAlpha } from "../../../theme/elevation";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { readGitGraph } from "../../../transport/nodeM3/gitReviewApi";
import { messageOf } from "../../../utils/errors";
import { TeamDialogShell } from "../../team/TeamDialogShell";
import { IconButton, Line, SelectableText, Spinner, ink } from "../PanelKit";

const DATE_WIDTH = 128;
const AUTHOR_WIDTH = 112;
const COMMIT_WIDTH = 84;
/** Refs named in a row; all of them are in the details. */
const REFS_IN_ROW = 4;

const panel = () => themeColor("panel-bg", activeTheme().tokens.surface);
const laneColor = (lane: number): string =>
  [
    themeColor("git-descendant", activeTheme().tokens.warning),
    themeColor("git-renamed", activeTheme().tokens.accentBg),
    themeColor("git-added", activeTheme().tokens.success),
    themeColor("git-modified", activeTheme().tokens.warning),
  ][lane % 4]!;
const chosenColor = () => withHexAlpha(ink.primary(), 0.1);
const nameOf = (commit: GitGraphCommit) => commit.subject || commit.hash.slice(0, 7);

export function GitGraphDialog(props: { onClose: () => void }): JSX.Element {
  const commits = signal<GitGraphCommit[] | null>(null);
  const more = signal(false);
  const loading = signal<"" | "all" | "more">("");
  const error = signal("");
  const chosen = signal<string | null>(null);
  const pointed = signal<string | null>(null);
  // The one it was opened for, even if the task changes behind it.
  const folder = untracked(gitFolder);

  async function load(kind: "all" | "more"): Promise<void> {
    if (untracked(loading)) return;
    const before = kind === "more" ? (untracked(commits) ?? []) : [];
    loading.set(kind);
    try {
      const page = folder ? await readGitGraph(folder, before.length) : { commits: [], more: false };
      const seen = new Set(before.map((commit) => commit.hash));
      commits.set([...before, ...page.commits.filter((commit) => !seen.has(commit.hash))]);
      more.set(page.more);
      error.set("");
      if (kind === "all") chosen.set(null);
    } catch (err) {
      error.set(messageOf(err));
    } finally {
      loading.set("");
    }
  }
  void load("all");

  const layout = computed(() => layoutGitGraph(commits() ?? []));
  const related = computed(() => relatedCommits(layout().rows, pointed() ?? chosen()));
  const graphWidth = () => Math.max(56, layout().width + 12);
  const details = () => commits()?.find((commit) => commit.hash === chosen()) ?? null;

  return (
    <TeamDialogShell
      testID="git-graph-dialog"
      escapeId="git-graph-dialog"
      onClose={props.onClose}
      cardStyle={() => ({ width: "100%", maxWidth: 1024, height: "78%", maxHeight: 720, overflow: "hidden", backgroundColor: panel() })}
    >
      <View
        style={{
          flexShrink: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE["2"],
          paddingHorizontal: SPACE["3"],
          paddingVertical: SPACE["2"],
          borderBottomWidth: 1,
          borderColor: ink.border(),
          backgroundColor: ink.surface(),
        }}
      >
        <Icon name="git-branch" size={14} color={ink.primary()} />
        <Line grow text={tr("rightSidebar.review.graph.title")} size={FONT["13"]} weight={WEIGHT.medium} />
        <IconButton testID="git-graph-refresh" icon="refresh-cw" label={tr("rightSidebar.review.graph.refresh")} size={28} iconSize={14} radius={RADIUS.md} spinning={loading() === "all"} onPress={() => void load("all")} />
        <IconButton testID="git-graph-close" icon="x" label={tr("rightSidebar.review.graph.close")} size={28} iconSize={14} radius={RADIUS.md} onPress={props.onClose} />
      </View>

      <If when={error()}>
        <View style={{ flexShrink: 0, flexDirection: "row", gap: SPACE["3"], margin: SPACE["3"], padding: SPACE["3"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: ink.border(), backgroundColor: ink.surface() }}>
          <Icon name="triangle-alert" size={16} color={ink.warning()} />
          <Text testID="git-graph-error" style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: ink.secondary() }}>{trVars("rightSidebar.review.graph.error", { error: error() })}</Text>
        </View>
      </If>

      <If when={!commits() && loading()}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Spinner size={20} spinning />
        </View>
      </If>

      <If when={commits()?.length === 0 && !error()}>
        <View testID="git-graph-empty" style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE["1"], padding: SPACE["6"] }}>
          <Icon name="git-branch" size={32} color={ink.tertiary()} />
          <Text style={{ marginTop: SPACE["2"], fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: ink.primary() }}>{tr("rightSidebar.review.graph.emptyTitle")}</Text>
          <Text style={{ fontSize: FONT["13"], color: ink.secondary() }}>{tr("rightSidebar.review.graph.emptyDesc")}</Text>
        </View>
      </If>

      <If when={commits()?.length}>
        <View style={{ flex: 1, minHeight: 0 }}>
          <View style={{ flexShrink: 0, flexDirection: "row", borderBottomWidth: 1, borderColor: ink.border(), backgroundColor: ink.surface() }}>
            <HeaderCell name="graph" width={graphWidth()} />
            <HeaderCell name="description" />
            <HeaderCell name="date" width={DATE_WIDTH} />
            <HeaderCell name="author" width={AUTHOR_WIDTH} />
            <HeaderCell name="commit" width={COMMIT_WIDTH} last />
          </View>
          <List
            testID="git-graph-list"
            each={layout().rows}
            keyExtractor={(row) => row.commit.hash}
            onLoadMore={() => {
              if (more() && !error()) void load("more");
            }}
            footer={() => (
              <If when={more()}>
                <Button
                  testID="git-graph-more"
                  disabled={Boolean(loading())}
                  onPress={() => void load("more")}
                  hoverStyle={{ backgroundColor: ink.hover() }}
                  style={{ height: 40, justifyContent: "center", paddingHorizontal: SPACE["3"], opacity: loading() ? 0.6 : 1 }}
                >
                  <Text style={{ fontSize: FONT["13"], color: ink.secondary() }}>{tr(`rightSidebar.review.graph.${loading() === "more" ? "loadMoreLoading" : "loadMore"}`)}</Text>
                </Button>
              </If>
            )}
            style={{ flex: 1, minHeight: 0 }}
          >
            {(row) => {
              const hash = () => row().commit.hash;
              return (
                <CommitRow
                  row={row()}
                  graphWidth={graphWidth()}
                  chosen={chosen() === hash()}
                  pointed={pointed() === hash()}
                  related={related()}
                  onPress={() => chosen.update((now) => (now === hash() ? null : hash()))}
                  onPoint={(on) => pointed.update((now) => (on ? hash() : now === hash() ? null : now))}
                />
              );
            }}
          </List>
        </View>
      </If>

      <If when={details()}>{(commit) => <Details commit={commit()} />}</If>
    </TeamDialogShell>
  );
}

function HeaderCell(props: { name: string; width?: number; last?: boolean }): JSX.Element {
  return (
    <View
      style={{
        ...(props.width ? { width: props.width, flexShrink: 0 } : { flex: 1, minWidth: 0 }),
        paddingHorizontal: SPACE["3"],
        paddingVertical: SPACE["2"],
        borderRightWidth: props.last ? 0 : 1,
        borderColor: ink.border(),
      }}
    >
      <Line text={tr(`rightSidebar.review.graph.column.${props.name}`)} size={FONT["13"]} weight={WEIGHT.medium} color={ink.secondary()} />
    </View>
  );
}

function CommitRow(props: {
  row: GraphRow;
  graphWidth: number;
  chosen: boolean;
  pointed: boolean;
  related: Set<string> | null;
  onPress: () => void;
  onPoint: (on: boolean) => void;
}): JSX.Element {
  const commit = () => props.row.commit;
  const fill = () => (props.chosen ? chosenColor() : props.pointed ? ink.hover() : "transparent");
  const cell = (width?: number) => ({
    ...(width ? { width, flexShrink: 0 } : { flex: 1, minWidth: 0 }),
    height: "100%" as const,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: SPACE["1.5"],
    paddingHorizontal: SPACE["3"],
    backgroundColor: fill(),
  });
  return (
    <Button
      testID={`git-graph-row-${commit().hash.slice(0, 7)}`}
      accessibilityLabel={nameOf(commit())}
      accessibilityState={{ selected: props.chosen }}
      onPress={props.onPress}
      onMouseEnter={() => props.onPoint(true)}
      onMouseLeave={() => props.onPoint(false)}
      style={{ width: "100%", height: GRAPH_ROW_HEIGHT, flexDirection: "row", alignItems: "center" }}
    >
      <Lines row={props.row} width={props.graphWidth} chosen={props.chosen} pointed={props.pointed} related={props.related} />
      <View style={cell()}>
        <If when={commit().refs.length > 0}>
          <View style={{ flexShrink: 1, minWidth: 0, maxWidth: "50%", flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], overflow: "hidden" }}>
            <Each of={commit().refs.slice(0, REFS_IN_ROW)} key={(ref) => `${ref.kind}:${ref.name}`}>
              {(ref) => <RefChip about={ref()} maxWidth={150} />}
            </Each>
          </View>
        </If>
        <If when={commit().parents.length > 1}>
          <Icon name="git-merge" size={12} color={themeColor("git-renamed", activeTheme().tokens.accentBg)} />
        </If>
        <Line grow text={nameOf(commit())} size={FONT["13"]} />
      </View>
      <View style={cell(DATE_WIDTH)}>
        <Line text={graphDate(commit().at)} size={FONT["13"]} color={ink.secondary()} />
      </View>
      <View style={cell(AUTHOR_WIDTH)}>
        <Line text={commit().authorName} size={FONT["13"]} weight={WEIGHT.medium} color={ink.secondary()} />
      </View>
      <View style={cell(COMMIT_WIDTH)}>
        <Text style={{ fontFamily: FONT_CODE, fontSize: FONT["13"], color: ink.secondary() }}>{commit().hash.slice(0, 7)}</Text>
      </View>
    </Button>
  );
}

/** The part of the graph in one row: lines reach over many rows, each draws what lies in it. */
function Lines(props: { row: GraphRow; width: number; chosen: boolean; pointed: boolean; related: Set<string> | null }): JSX.Element {
  return (
    <View style={{ width: props.width, height: GRAPH_ROW_HEIGHT, flexShrink: 0, borderRightWidth: 1, borderColor: ink.border() }}>
      <Canvas
        style={{ width: props.width - 1, height: GRAPH_ROW_HEIGHT }}
        draw={(cx, size) => {
          const { row, related, chosen, pointed } = props;
          cx.beginPath();
          cx.rect(0, 0, size.width, size.height);
          cx.clip();
          cx.lineWidth = 2;
          for (const edge of row.edges) {
            const [x1, y1] = [graphLaneX(edge.fromLane), graphNodeY(edge.child, row.index)];
            const [x2, y2] = [graphLaneX(edge.toLane), graphNodeY(edge.parent, row.index)];
            const bend = graphBend(x1, y1, x2, y2);
            cx.strokeStyle = laneColor(edge.toLane);
            cx.globalAlpha = !related ? 0.55 : related.has(edge.childHash) && related.has(edge.parentHash) ? 1 : 0.3;
            cx.beginPath();
            cx.moveTo(x1, y1);
            if (bend === null) cx.lineTo(x2, y2);
            else cx.bezierCurveTo(x1, bend, x2, bend, x2, y2);
            cx.stroke();
          }
          const dot = (radius: number) => {
            cx.beginPath();
            cx.arc(graphLaneX(row.lane), graphNodeY(row.index, row.index), radius, 0, Math.PI * 2);
          };
          cx.globalAlpha = related && !chosen && !pointed ? 0.8 : 1;
          cx.fillStyle = laneColor(row.lane);
          cx.strokeStyle = panel();
          dot(chosen ? 4.25 : 4);
          cx.fill();
          cx.stroke();
          if (!chosen) return;
          cx.globalAlpha = 0.85;
          cx.lineWidth = 1;
          cx.strokeStyle = laneColor(row.lane);
          dot(5.5);
          cx.stroke();
        }}
      />
    </View>
  );
}

function RefChip(props: { about: GitGraphRef; maxWidth: number }): JSX.Element {
  const { kind } = untracked(() => props.about);
  return (
    <View
      style={{
        height: 20,
        minWidth: 0,
        maxWidth: props.maxWidth,
        flexShrink: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["1"],
        paddingHorizontal: SPACE["1.5"],
        borderRadius: RADIUS.md,
        borderWidth: 1,
        borderColor: kind === "head" ? laneColor(0) : kind === "tag" ? laneColor(2) : ink.border(),
        backgroundColor: kind === "head" ? chosenColor() : ink.surface(),
      }}
    >
      <Icon name={kind === "tag" ? "tag" : "git-branch"} size={10} color={kind === "head" ? ink.primary() : ink.secondary()} />
      <Line text={props.about.name} size={FONT["13"]} color={kind === "head" ? ink.primary() : ink.secondary()} />
    </View>
  );
}

function Details(props: { commit: GitGraphCommit }): JSX.Element {
  const label = (name: string) => <Text style={{ fontSize: FONT["13"], color: ink.tertiary() }}>{tr(`rightSidebar.review.graph.detail.${name}`)}</Text>;
  const field = (name: string, value: () => string, code = false) => (
    <View style={{ width: "46%", minWidth: 0 }}>
      {label(name)}
      <SelectableText text={value() || "—"} style={{ fontSize: FONT["13"], color: ink.primary(), ...(code ? { fontFamily: FONT_CODE } : {}) }} />
    </View>
  );
  return (
    <View
      testID="git-graph-details"
      style={{ flexShrink: 0, flexDirection: "row", gap: SPACE["3"], padding: SPACE["3"], borderTopWidth: 1, borderColor: ink.border(), backgroundColor: ink.surface() }}
    >
      <View style={{ flex: 1.4, minWidth: 0, gap: SPACE["1"] }}>
        {label("subject")}
        <SelectableText text={nameOf(props.commit)} style={{ fontSize: FONT["13"], color: ink.primary() }} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"] }}>
          <Each of={props.commit.refs} key={(ref) => `${ref.kind}:${ref.name}`}>
            {(ref) => <RefChip about={ref()} maxWidth={220} />}
          </Each>
        </View>
      </View>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", columnGap: SPACE["3"], rowGap: SPACE["2"] }}>
        {field("commit", () => props.commit.hash, true)}
        {field("author", () => props.commit.authorName)}
        {field("date", () => graphDate(props.commit.at))}
        {field("parents", () => props.commit.parents.map((hash) => hash.slice(0, 7)).join(", "), true)}
      </View>
    </View>
  );
}
