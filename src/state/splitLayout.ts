/**
 * [INPUT]:  Tasks beside each other in one window: a tree whose leaves are panes and whose branches divide a box in two.
 * [OUTPUT]: What a tree becomes when a pane is added, closed or resized, and where everything is in a box of a certain size.
 * [POS]:    `src/state/`, pure. Upstream: `cc-agent/{splitGroupStore.ts,splitGroupDnd.ts,SplitGroup.tsx}`.
 */
export type SplitDirection = "row" | "column";
export type SplitSide = "left" | "right" | "top" | "bottom";

export interface SplitPane {
  type: "pane";
  key: string;
}
export interface SplitBranch {
  type: "split";
  key: string;
  direction: SplitDirection;
  /** Of the box, for the first. */
  fraction: number;
  first: SplitNode;
  second: SplitNode;
}
export type SplitNode = SplitPane | SplitBranch;

export const MOST_PANES = 8;
export const GUTTER = 6;
const LEAST_FRACTION = 0.1;
const LEAST = { width: 280, height: 220 };

export const panesIn = (node: SplitNode | null): string[] => (!node ? [] : node.type === "pane" ? [node.key] : [...panesIn(node.first), ...panesIn(node.second)]);
export const boundFraction = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? Math.min(1 - LEAST_FRACTION, Math.max(LEAST_FRACTION, value)) : 0.5);

const mapNode = (node: SplitNode, key: string, change: (node: SplitNode) => SplitNode): SplitNode => {
  if (node.key === key) return change(node);
  if (node.type === "pane") return node;
  const [first, second] = [mapNode(node.first, key, change), mapNode(node.second, key, change)];
  return first === node.first && second === node.second ? node : { ...node, first, second };
};

/** Pane `added` at a side of pane `at`; `key` is the name of the branch that takes its place. */
export function splitPane(root: SplitNode, at: string, added: string, side: SplitSide, key: string): SplitNode {
  const pane: SplitPane = { type: "pane", key: added };
  const before = side === "left" || side === "top";
  return mapNode(root, at, (node) => ({
    type: "split",
    key,
    direction: side === "left" || side === "right" ? "row" : "column",
    fraction: 0.5,
    first: before ? pane : node,
    second: before ? node : pane,
  }));
}

export function withoutPane(node: SplitNode, key: string): SplitNode | null {
  if (node.type === "pane") return node.key === key ? null : node;
  const [first, second] = [withoutPane(node.first, key), withoutPane(node.second, key)];
  if (!first || !second) return first ?? second;
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

export const withFraction = (root: SplitNode, key: string, fraction: number): SplitNode => mapNode(root, key, (node) => ({ ...node, fraction: boundFraction(fraction) }));
export const turned = (root: SplitNode): SplitNode => (root.type === "pane" ? root : { ...root, direction: root.direction === "row" ? "column" : "row" });

/** The side whose edge is nearest. */
export function sideAt({ x, y, width, height }: { x: number; y: number; width: number; height: number }): SplitSide | null {
  if (width <= 0 || height <= 0) return null;
  const [across, down] = [Math.min(1, Math.max(0, x / width)), Math.min(1, Math.max(0, y / height))];
  return Math.min(across, 1 - across) <= Math.min(down, 1 - down) ? (across < 0.5 ? "left" : "right") : down < 0.5 ? "top" : "bottom";
}

interface Size {
  width: number;
  height: number;
}
export interface Box extends Size {
  left: number;
  top: number;
}

export function leastSize(node: SplitNode): Size {
  if (node.type === "pane") return LEAST;
  const [first, second] = [leastSize(node.first), leastSize(node.second)];
  return node.direction === "row"
    ? { width: first.width + GUTTER + second.width, height: Math.max(first.height, second.height) }
    : { width: Math.max(first.width, second.width), height: first.height + GUTTER + second.height };
}

export interface PlacedBranch {
  branch: SplitBranch;
  box: Box;
  /** Along its direction. */
  firstSize: number;
}
export interface Placed {
  panes: ReadonlyMap<string, Box>;
  branches: ReadonlyMap<string, PlacedBranch>;
}

export function placeSplit(root: SplitNode, size: Size): Placed {
  const panes = new Map<string, Box>();
  const branches = new Map<string, PlacedBranch>();
  const place = (node: SplitNode, box: Box): void => {
    if (node.type === "pane") return void panes.set(node.key, box);
    const across = node.direction === "row";
    const room = Math.max(0, (across ? box.width : box.height) - GUTTER);
    const [first, second] = [leastSize(node.first), leastSize(node.second)];
    const least = across ? first.width : first.height;
    const most = Math.max(least, room - (across ? second.width : second.height));
    const firstSize = Math.min(room, Math.round(Math.min(most, Math.max(least, room * node.fraction))));
    branches.set(node.key, { branch: node, box, firstSize });
    place(node.first, across ? { ...box, width: firstSize } : { ...box, height: firstSize });
    const after = firstSize + GUTTER;
    place(node.second, across ? { ...box, left: box.left + after, width: room - firstSize } : { ...box, top: box.top + after, height: room - firstSize });
  };
  place(root, { left: 0, top: 0, ...size });
  return { panes, branches };
}

/** As it is kept between runs: with the tasks in place of the panes. */
export type SavedSplit = { task: string } | { direction: SplitDirection; fraction: number; first: SavedSplit; second: SavedSplit };

export const saveSplit = (node: SplitNode, taskOf: (pane: string) => string): SavedSplit =>
  node.type === "pane" ? { task: taskOf(node.key) } : { direction: node.direction, fraction: node.fraction, first: saveSplit(node.first, taskOf), second: saveSplit(node.second, taskOf) };

/** `paneFor`: a pane for the task, `null` if it cannot be shown any more. A task is in it once. */
export function readSplit(saved: unknown, paneFor: (task: string) => string | null, nextKey: () => string): SplitNode | null {
  const seen = new Set<string>();
  const read = (value: unknown): SplitNode | null => {
    if (typeof value !== "object" || value === null) return null;
    const { task, direction, fraction, first, second } = value as Record<string, unknown>;
    if (typeof task === "string") {
      if (seen.has(task) || seen.size >= MOST_PANES) return null;
      seen.add(task);
      const key = paneFor(task);
      return key ? { type: "pane", key } : null;
    }
    const [one, other] = [read(first), read(second)];
    if (!one || !other) return one ?? other;
    return { type: "split", key: nextKey(), direction: direction === "column" ? "column" : "row", fraction: boundFraction(fraction), first: one, second: other };
  };
  return read(saved);
}
