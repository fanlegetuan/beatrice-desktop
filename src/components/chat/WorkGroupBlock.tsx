/**
 * [INPUT]:  A run of work of one reply (`workGroupModel.ts`): thinking, tool calls and, once the reply is done, the remarks
 *           between them with groups of their own.
 * [OUTPUT]: One line for it. While it runs the latest steps show below; done, it is folded and a press shows everything.
 * [POS]:    `src/features/solo/`, placed by `AssistantMessageRow.tsx`. Upstream: `WorkGroupBlock.tsx`.
 */
import { Text, View, computed, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../Icon";
import { Spinner } from "../Spinner";
import { projectRecentWorkActivities, type ProjectedThinkingActivity, type ProjectedWorkActivity } from "./toolUse/workActivityProjection";
import { tokenizeThinkingText } from "./toolUse/thinkingText";
import type { ToolHost } from "./toolHost";
import { isBlockOpen, toggleBlock } from "../../state/openBlockStore";
import { FONT, FONT_CODE, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { useSharedClock } from "../../utils/sharedClock";
import { ToolCallCard } from "./ToolCallCard";
import { MAX_LIVE_WORK_ACTIVITIES, activitiesOf, groupSummary, localizedDuration, type GroupItem, type TextItem, type TimelineItem, type ToolStep } from "./workGroupModel";

type Activity = ProjectedWorkActivity<ToolStep>;

const muted = () => themeColor("msg-tool-card-chevron", activeTheme().tokens.textSecondary);
/** Its markers are not for reading. */
const plain = (text: string): string => tokenizeThinkingText(text).map((token) => token.value).join("");

/** One line of thinking; a longer one shows in full when pressed. */
function ThinkingRow(props: { activity: ProjectedThinkingActivity; blockKey: string }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const open = () => isBlockOpen(props.blockKey);
  return (
    <Button
      testID={`thinking-toggle-${props.blockKey}`}
      onPress={() => toggleBlock(props.blockKey)}
      hoverStyle={{ backgroundColor: themeColor("msg-code-inline-bg", tokens().surfaceHover) }}
      style={{ width: "100%", flexDirection: "row", alignItems: open() ? "flex-start" : "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["2"], paddingVertical: 5, borderRadius: RADIUS.lg }}
    >
      <View style={{ height: 20, width: 16, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
        <Icon name="sparkles" size={13} color={muted()} />
      </View>
      <Text
        testID={open() ? `thinking-body-${props.blockKey}` : undefined}
        style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, lineHeight: 20, fontStyle: "italic", color: themeColor("thinking-body-text", tokens().textTertiary), ...(open() ? {} : { numberOfLines: 1, textOverflow: "ellipsis" }) }}
      >
        {plain(open() ? props.activity.rawContent : props.activity.content)}
      </Text>
      <View style={{ height: 20, width: 18, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
        <Icon name={open() ? "chevron-down" : "chevron-right"} size={13} color={muted()} />
      </View>
    </Button>
  );
}

export function WorkGroupBlock(props: {
  item: GroupItem;
  /** Names the reply; what is open below it is remembered by it. */
  scope: string;
  testID?: string;
  renderText: (item: () => TextItem) => JSX.Element;
  /** The work was done elsewhere than in the open task. */
  host?: ToolHost;
}): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const name = () => `${props.scope}:${props.item.key}`;
  const testID = () => props.testID ?? name();
  /** One more than is shown tells whether there is more. */
  const recent = computed(() => (props.item.running ? projectRecentWorkActivities<ToolStep>(props.item.children as Parameters<typeof projectRecentWorkActivities<ToolStep>>[0], true, MAX_LIVE_WORK_ACTIVITIES + 1) : []));
  const canToggle = () => !props.item.running || recent().length > MAX_LIVE_WORK_ACTIVITIES;
  const open = () => canToggle() && isBlockOpen(name());

  const now = useSharedClock(500, () => props.item.running);

  const step = (activity: () => Activity): JSX.Element => {
    const key = () => `${props.scope}:${activity().key}`;
    return (
      <If when={activity().kind === "tool"} else={<ThinkingRow activity={activity() as ProjectedThinkingActivity} blockKey={key()} />}>
        <ToolCallCard
          toolCall={(activity() as Extract<Activity, { kind: "tool" }>).message.call}
          intent={(activity() as Extract<Activity, { kind: "tool" }>).intentOverride}
          running={(activity() as Extract<Activity, { kind: "tool" }>).status === "running"}
          blockKey={key()}
          host={props.host}
        />
      </If>
    );
  };

  const steps = (list: () => readonly Activity[]): JSX.Element => (
    <Each of={list()} key={(activity) => activity.key}>
      {(activity) => step(activity)}
    </Each>
  );

  const child = (item: () => TimelineItem): JSX.Element => (
    <View style={{ minWidth: 0, gap: SPACE["2"] }}>
      <If when={item().kind === "text"}>{props.renderText(() => item() as TextItem)}</If>
      <If when={item().kind === "group"}>
        <WorkGroupBlock item={item() as GroupItem} scope={props.scope} renderText={props.renderText} host={props.host} />
      </If>
    </View>
  );

  const body = (content: () => JSX.Element, gap: number): JSX.Element => (
    <View testID={`solo-work-group-body-${testID()}`} style={{ marginTop: 4, marginLeft: 6, minWidth: 0, paddingLeft: 10, paddingVertical: 2, borderLeftWidth: 2, borderColor: themeColor("agent-actions-rail", tokens().borderSubtle), gap }}>
      {content()}
    </View>
  );

  return (
    <View testID={`solo-work-group-${testID()}`} style={{ width: "100%", minWidth: 0 }}>
      <Button
        testID={`solo-work-group-toggle-${testID()}`}
        onPress={() => {
          if (canToggle()) toggleBlock(name());
        }}
        hoverStyle={canToggle() ? { opacity: 0.8 } : undefined}
        style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}
      >
        <If when={props.item.running} else={<Icon name="layers" size={14} color={muted()} />}>
          <Spinner size={14} color={muted()} />
        </If>
        <Text style={{ flexShrink: 1, minWidth: 0, fontSize: FONT.sm, color: muted(), numberOfLines: 1, textOverflow: "ellipsis" }}>{groupSummary(props.item)}</Text>
        <If when={canToggle()}>
          <Icon name={open() ? "chevron-down" : "chevron-right"} size={14} color={muted()} />
        </If>
        <View style={{ flex: 1 }} />
        <If when={props.item.running && props.item.startedAt !== undefined}>
          <Text style={{ fontSize: FONT.xs, fontFamily: FONT_CODE, color: muted() }}>{localizedDuration(Math.max(0, now() - props.item.startedAt!))}</Text>
        </If>
      </Button>

      <If when={!open() && recent().length > 0}>{body(() => steps(() => recent().slice(-MAX_LIVE_WORK_ACTIVITIES)), SPACE["0.5"])}</If>
      <If when={open()}>
        {body(
          () => (
            <If when={props.item.children.some((item) => item.kind === "group" || item.kind === "text")} else={steps(() => activitiesOf(props.item).activities)}>
              <Each of={props.item.children} key={(item) => item.key}>
                {(item) => child(item)}
              </Each>
            </If>
          ),
          SPACE["2"],
        )}
      </If>
    </View>
  );
}
