/**
 * [INPUT]:  Names with their values, such as headers or an environment.
 * [OUTPUT]: The same as rows that keep their identity while they are edited.
 * [POS]:    `src/features/settings/`.
 */
export interface Pair {
  key: number;
  name: string;
  value: string;
}

let nextKey = 1;

export const emptyPair = (): Pair => ({ key: nextKey++, name: "", value: "" });

export const pairsOf = (record: Record<string, string> | undefined): Pair[] =>
  Object.entries(record ?? {}).map(([name, value]) => ({ key: nextKey++, name, value }));
