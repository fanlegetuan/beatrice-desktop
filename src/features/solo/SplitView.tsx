/**
 * [INPUT]:  The panes of the window (`state/splitView.ts`) and tasks dragged here from the sidebar.
 * [OUTPUT]: `SplitView`: the tasks beside each other, each with its name, its conversation and its composer; the lines between them can be
 *           dragged. `TaskDropPlace`: around a conversation, a task let go over it opens at the side whose edge is nearest.
 * [POS]:    `src/features/solo/`, in `SoloWorkspace.tsx`. Every pane keeps its place in the tree while others come and go, so none is
 *           made anew. A press in a pane makes it the one in use before whatever is pressed hears of it. Upstream: `SplitGroup.tsx`.
 */
import { Scroll, Text, View, computed, effect, signal, untracked, type GestureResponderEvent, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { composerInputFocused } from "../../components/new-chat/composerEditorBus";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { sessions } from "../../state/appStore";
import { GUTTER, MOST_PANES, leastSize, panesIn, placeSplit, sideAt, type PlacedBranch, type SplitNode, type SplitSide } from "../../state/splitLayout";
import { closeSplitPane, endSplit, openBeside, resizeSplit, taskInPane, turnSplit, usePane } from "../../state/splitView";
import { StateWindow, bindWindow, paneInUse, stateWindow } from "../../state/windowState";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";
import { TaskView } from "./TaskView";
import { draggedTask, isDraggedTask } from "./taskDrag";

const BAR = 32;
const KEY_STEP = 0.05;

/** `pane`: `null` for a task that is alone. */
export function TaskDropPlace(props: { pane: string | null; children?: JSX.Element }): JSX.Element {
  const own = bindWindow();
  const side = signal<SplitSide | null>(null);
  const open = own((task: string, at: SplitSide): void => {
    const refused = openBeside(task, at, props.pane);
    if (refused) showToast({ title: trVars(`splitGroup.${refused}`, { count: MOST_PANES }), tone: "warning" });
  });
  return (
    <View
      testID={`solo-drop-${props.pane ?? "single"}`}
      canDrop={isDraggedTask}
      onDragOver={(at) => {
        const next = sideAt(at);
        if (next !== side()) side.set(next);
      }}
      onDragLeave={() => side.set(null)}
      onDrop={(at) => {
        const dragged = draggedTask(at.value);
        const next = sideAt(at);
        side.set(null);
        if (dragged && next) open(dragged.task, next);
      }}
      style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative", overflow: "hidden" }}
    >
      {props.children}
      <If when={side()}>
        {(shown) => (
          <View
            testID={`solo-drop-hint-${shown()}`}
            style={{
              position: "absolute",
              pointerEvents: "none",
              ...(shown() === "right" ? { right: 0 } : { left: 0 }),
              ...(shown() === "bottom" ? { bottom: 0 } : { top: 0 }),
              width: shown() === "left" || shown() === "right" ? "50%" : "100%",
              height: shown() === "top" || shown() === "bottom" ? "50%" : "100%",
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: paint.focus(),
            }}
          >
            <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: paint.primary(), opacity: 0.05 }} />
            <Text style={{ paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), fontSize: FONT.xs, color: paint.primary() }}>{tr("splitGroup.dropHint")}</Text>
          </View>
        )}
      </If>
    </View>
  );
}

function BarButton(props: { testID: string; label: string; icon: IconName; onPress: () => void }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={beatriceTooltip(props.label)}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ width: 24, height: 24, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.full }}
    >
      <Icon name={props.icon} size={13} color={paint.secondary()} />
    </Button>
  );
}

const bar = () => ({ height: BAR, flexShrink: 0, flexDirection: "row" as const, alignItems: "center" as const, gap: SPACE["1"], paddingHorizontal: SPACE["2"], borderBottomWidth: 1, borderColor: paint.border() });

export function SplitView(props: { root: SplitNode }): JSX.Element {
  const own = bindWindow();
  const room = signal({ width: 0, height: 0 });
  const live = signal<{ key: string; fraction: number } | null>(null);
  const size = computed(() => {
    const least = leastSize(props.root);
    return { width: Math.max(room().width, least.width), height: Math.max(room().height, least.height) };
  });
  const placed = computed(() => placeSplit(withLive(props.root, live()), size()));
  const box = (pane: string) => placed().panes.get(pane) ?? { left: 0, top: 0, width: 0, height: 0 };
  const direction = () => (props.root.type === "split" ? props.root.direction : "row");
  return (
    <View testID="solo-split" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <View style={{ ...bar(), justifyContent: "flex-end" }}>
        <BarButton testID="solo-split-turn" label={tr("splitGroup.toggleDirection")} icon={direction() === "row" ? "rows-2" : "columns-2"} onPress={own(turnSplit)} />
        <BarButton testID="solo-split-end" label={tr("splitGroup.closeAll")} icon="x" onPress={own(endSplit)} />
      </View>
      <View
        onLayout={({ bounds }) => {
          const { width, height } = bounds.size;
          if (width > 0 && height > 0 && (Math.abs(width - room().width) >= 1 || Math.abs(height - room().height) >= 1)) room.set({ width: Math.floor(width), height: Math.floor(height) });
        }}
        style={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" }}
      >
        {/* Always both, also when all of it fits: another tree would make every pane anew. */}
        <Scroll horizontal style={{ flex: 1, minHeight: 0 }}>
          <Scroll style={{ width: size().width, height: "100%" }}>
            <View style={{ width: size().width, height: size().height, position: "relative" }}>
              <Each of={panesIn(props.root)} key={(pane) => pane}>
                {(pane) => (
                  <View style={{ position: "absolute", ...box(pane()), overflow: "hidden" }}>
                    <Pane pane={pane()} />
                  </View>
                )}
              </Each>
              <Each of={[...placed().branches.keys()]} key={(key) => key}>
                {(key) => (
                  <If when={placed().branches.get(key())}>
                    {(at) => (
                      <Gutter
                        at={at()}
                        onLive={(fraction) => live.set({ key: key(), fraction })}
                        onDone={own((fraction) => {
                          live.set(null);
                          resizeSplit(key(), fraction);
                        })}
                      />
                    )}
                  </If>
                )}
              </Each>
            </View>
          </Scroll>
        </Scroll>
      </View>
    </View>
  );
}

const withLive = (node: SplitNode, live: { key: string; fraction: number } | null): SplitNode => {
  if (!live || node.type === "pane") return node;
  return node.key === live.key ? { ...node, fraction: live.fraction } : { ...node, first: withLive(node.first, live), second: withLive(node.second, live) };
};

function Gutter(props: { at: PlacedBranch; onLive: (fraction: number) => void; onDone: (fraction: number) => void }): JSX.Element {
  const across = () => props.at.branch.direction === "row";
  const length = () => Math.max(1, (across() ? props.at.box.width : props.at.box.height) - GUTTER);
  const now = () => props.at.firstSize / length();
  let from: { at: number; fraction: number } | null = null;
  let latest: number | null = null;
  const place = (event: GestureResponderEvent): number => (across() ? event.pageX : event.pageY);
  const bound = (fraction: number): number => Math.min(0.9, Math.max(0.1, fraction));
  const end = (): void => {
    const fraction = latest;
    from = null;
    latest = null;
    if (fraction !== null) props.onDone(fraction);
  };
  return (
    <View
      testID={`solo-split-gutter-${props.at.branch.key}`}
      focusable
      accessibilityLabel={tr("splitGroup.resizeAria")}
      onTouchStart={(event) => {
        from = { at: place(event), fraction: now() };
      }}
      onTouchMove={(event) => {
        if (!from) return;
        latest = bound(from.fraction + (place(event) - from.at) / length());
        props.onLive(latest);
      }}
      onTouchEnd={end}
      onTouchCancel={end}
      onKeyDown={(event) => {
        const step = { [across() ? "ArrowLeft" : "ArrowUp"]: now() - KEY_STEP, [across() ? "ArrowRight" : "ArrowDown"]: now() + KEY_STEP, Home: 0, End: 1 }[event.key];
        if (step !== undefined) props.onDone(bound(step));
      }}
      hoverStyle={{ backgroundColor: paint.tertiary() }}
      style={{
        position: "absolute",
        backgroundColor: paint.border(),
        cursor: across() ? "col-resize" : "row-resize",
        ...(across()
          ? { left: props.at.box.left + props.at.firstSize, top: props.at.box.top, width: GUTTER, height: props.at.box.height }
          : { left: props.at.box.left, top: props.at.box.top + props.at.firstSize, width: props.at.box.width, height: GUTTER }),
      }}
    />
  );
}

function Pane(props: { pane: string }): JSX.Element {
  // The window's, above what this gives to the conversation in it.
  const window = untracked(stateWindow);
  const own = bindWindow();
  const pane = untracked(() => props.pane);
  const use = own(() => usePane(pane));
  const used = () => paneInUse(window) === pane;
  const title = () => sessions().find((session) => session.id === taskInPane(pane))?.title.trim() || tr("splitGroup.loadingTask");
  return (
    <TaskDropPlace pane={pane}>
      <View testID={`solo-split-${pane}`} style={bar()}>
        <Button onPress={use} hoverStyle={{ backgroundColor: paint.hover() }} style={{ flex: 1, minWidth: 0, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["1"], borderRadius: RADIUS.full, alignItems: "flex-start" }}>
          <Text style={{ maxWidth: "100%", fontSize: FONT.xs, fontWeight: used() ? WEIGHT.medium : WEIGHT.normal, color: used() ? paint.primary() : paint.secondary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{title()}</Text>
        </Button>
        <BarButton testID={`solo-split-close-${pane}`} label={trVars("splitGroup.closeAria", { title: title() })} icon="x" onPress={own(() => closeSplitPane(pane))} />
      </View>
      <View onTouchStartCapture={use} onMouseUp={use} style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
        <StateWindow.Provider value={pane}>
          <FollowsFocus onFocus={use} />
          <TaskView />
        </StateWindow.Provider>
      </View>
    </TaskDropPlace>
  );
}

/** Whoever gets into the composer with the keyboard means its task. */
function FollowsFocus(props: { onFocus: () => void }): JSX.Element {
  effect(() => {
    if (composerInputFocused()) untracked(props.onFocus);
  });
  return null;
}
