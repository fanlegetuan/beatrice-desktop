/**
 * [INPUT]:  Skills (or plugins) to choose from (`null` while they are looked for), how to import one of them and the words for it.
 * [OUTPUT]: `SkillImportList`: check boxes, all of them at once, imported one after the other. Those whose name is taken wait until all
 *           others are done and are settled together: replaced, saved under new names or left out. What failed stays to be read.
 * [POS]:    `src/features/team/`, in `TeamCreateSkillDialog.tsx` and Solo's `MachinePackages.tsx`. Upstream: `skills/CreateSkillDialog.tsx`
 *           (`BatchCopy`), `plugin/AddPackageDialog.tsx` (`MachineForm`).
 */
import { Scroll, Text, View, linkedSignal, type JSX } from "nsh";
import { showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { skillProblem, type ImportedSkill, type OnConflict } from "../../state/skillImports";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { Checkbox, FullDivider, Hint, PillButton, paint } from "../settings/SettingsKit";
import { extractSkillConflict } from "./skillTreeModel";

export interface PickItem {
  key: string;
  name: string;
  about: string;
}

interface Taken {
  item: PickItem;
  existing: { name: string; can_overwrite: boolean };
}

/** What differs between a space and the user's own folder. */
export interface ImportWords {
  all: (count: number) => string;
  taken: (names: readonly string[]) => string;
  overwriteAll: string;
  /** Without it there is no other name to save it under. */
  renameAll?: string;
  skipAll: string;
  notYours?: string;
  done: (outcome: { done: readonly ImportedSkill[]; skipped: number; failed: number }, only?: ImportedSkill) => string;
  /** The one that is there already, when that is what went wrong. */
  existing: (err: unknown, item: PickItem) => { name: string; can_overwrite: boolean } | null;
  problem: (err: unknown) => string;
}

export const SPACE_WORDS = (): ImportWords => ({
  all: (count) => trVars("teamSkills.copy.selectAll", { count }),
  taken: (names) => trVars("teamSkills.copy.conflict", { names: names.join(", ") }),
  overwriteAll: tr("teamSkills.copy.overwriteAll"),
  renameAll: tr("teamSkills.copy.renameAll"),
  skipAll: tr("teamSkills.copy.skipAll"),
  notYours: tr("teamSkills.copy.overwriteHint"),
  done: ({ done, skipped, failed }, only) =>
    only
      ? trVars(only.status === "updated" ? "teamSkills.import.updated" : "teamSkills.import.created", { name: only.name ?? "" })
      : [
          trVars("teamSkills.copy.summary", { count: done.length }),
          skipped ? trVars("teamSkills.copy.skipped", { count: skipped }) : "",
          failed ? trVars("teamSkills.copy.failed", { count: failed }) : "",
        ]
          .filter(Boolean)
          .join(tr("teamSkills.copy.sep")),
  existing: extractSkillConflict,
  problem: skillProblem,
});

interface Outcome {
  done: ImportedSkill[];
  taken: Taken[];
  failed: Array<{ name: string; error: string }>;
  skipped: number;
}

const NOTHING: Outcome = { done: [], taken: [], failed: [], skipped: 0 };

/** The box in which a taken name is settled. */
export function TakenBox(props: { text: string; hint?: string; children: JSX.Element }): JSX.Element {
  return (
    <View testID="team-skill-conflict-panel" style={{ gap: SPACE["2"], padding: SPACE["3"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border() }}>
      <Text style={{ fontSize: FONT["13"], color: paint.primary() }}>{props.text}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>{props.children}</View>
      <If when={props.hint}>{(hint) => <Hint text={hint()} />}</If>
    </View>
  );
}

export function SkillImportList(props: {
  items: readonly PickItem[] | null;
  empty: string;
  words?: ImportWords;
  error?: string;
  allAtFirst?: boolean;
  busy: boolean;
  submit: string;
  submitMany: (count: number) => string;
  onBusy: (busy: boolean) => void;
  importOne: (key: string, onConflict: OnConflict) => Promise<ImportedSkill>;
  /** Some were imported and others were not: it stays open. */
  onSome?: () => void;
  /** All went well; `only` when it was a single one. */
  onDone: (only?: ImportedSkill) => void;
  /** The row with the main action. */
  footer: (action: { label: () => string; disabled: () => boolean; run: () => void }) => JSX.Element;
}): JSX.Element {
  const words = () => props.words ?? SPACE_WORDS();
  const all = () => props.items ?? [];
  // Another list is another choice, and what became of the last one is over.
  const picked = linkedSignal<readonly string[]>(() => (props.allAtFirst ? all().map((item) => item.key) : (void props.items, [])));
  const outcome = linkedSignal<Outcome>(() => (void props.items, NOTHING));
  const allPicked = () => all().length > 0 && picked().length === all().length;
  const canOverwrite = () => outcome().taken.every(({ existing }) => existing.can_overwrite);

  function settle(next: Outcome): void {
    outcome.set(next);
    const { done, taken, failed, skipped } = next;
    if (taken.length > 0) return;
    const only = done.length === 1 && !skipped && failed.length === 0 ? done[0] : undefined;
    const summary = words().done({ done, skipped, failed: failed.length }, only);
    if (failed.length === 0 || done.length > 0) showToast({ title: summary, tone: "success" });
    if (failed.length === 0) props.onDone(only);
    else if (done.length > 0) props.onSome?.();
  }

  async function run(list: readonly PickItem[], onConflict: OnConflict, before: Outcome): Promise<void> {
    if (props.busy) return;
    props.onBusy(true);
    const next: Outcome = { done: [...before.done], taken: [], failed: [...before.failed], skipped: before.skipped };
    try {
      for (const item of list) {
        try {
          const result = await props.importOne(item.key, onConflict);
          if (result.status === "skipped" || !result.id) next.skipped += 1;
          else next.done.push(result);
        } catch (err) {
          const existing = words().existing(err, item);
          if (existing) next.taken.push({ item, existing });
          else next.failed.push({ name: item.name, error: words().problem(err) });
        }
      }
    } finally {
      props.onBusy(false);
    }
    settle(next);
  }

  const again = (onConflict: OnConflict): void => {
    const last = outcome();
    void run(last.taken.map(({ item }) => item), onConflict, last);
  };

  return (
    <>
      <Scroll style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ gap: SPACE["3"] }}>
        <If when={props.items?.length === 0}>
          <Hint testID="team-skill-import-empty" text={props.empty} size={FONT["13"]} />
        </If>
        <If when={all().length > 0}>
          <View style={{ borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border() }}>
            <View style={{ padding: SPACE["1"] }}>
              <Checkbox
                testID="team-skill-import-all"
                label={words().all(all().length)}
                checked={allPicked()}
                mixed={picked().length > 0 && !allPicked()}
                disabled={props.busy}
                onChange={() => picked.set(allPicked() ? [] : all().map((item) => item.key))}
              />
            </View>
            <FullDivider />
            <Scroll style={{ maxHeight: 240 }} contentStyle={{ padding: SPACE["1"] }}>
              <Each of={all()} key={(item) => item.key}>
                {(item) => (
                  <Checkbox
                    testID={`team-skill-import-${item().name}`}
                    label={item().name}
                    hint={item().about || undefined}
                    checked={picked().includes(item().key)}
                    disabled={props.busy}
                    onChange={(on) => picked.set(on ? [...picked(), item().key] : picked().filter((key) => key !== item().key))}
                  />
                )}
              </Each>
            </Scroll>
          </View>
        </If>
        <If when={props.error}>{(error) => <Hint testID="team-skill-import-error" text={error()} size={FONT["13"]} color={paint.error()} />}</If>
        <Each of={outcome().failed} key={(failure, index) => `${index}:${failure.name}`}>
          {(failure) => <Hint text={`${failure().name}: ${failure().error}`} size={FONT["13"]} color={paint.error()} />}
        </Each>
        <If when={outcome().taken.length > 0}>
          <TakenBox
            text={words().taken(outcome().taken.map(({ existing }) => existing.name))}
            hint={canOverwrite() ? undefined : words().notYours}
          >
            <If when={canOverwrite()}>
              <PillButton testID="team-skill-conflict-overwrite" size="sm" label={words().overwriteAll} disabled={props.busy} onPress={() => again("overwrite")} />
            </If>
            <If when={words().renameAll}>
              {(label) => <PillButton testID="team-skill-conflict-rename" size="sm" label={label()} disabled={props.busy} onPress={() => again("rename")} />}
            </If>
            <PillButton
              testID="team-skill-conflict-skip"
              size="sm"
              label={words().skipAll}
              disabled={props.busy}
              onPress={() => settle({ ...outcome(), taken: [], skipped: outcome().skipped + outcome().taken.length })}
            />
          </TakenBox>
        </If>
      </Scroll>
      {props.footer({
        label: () => (picked().length > 1 ? props.submitMany(picked().length) : props.submit),
        disabled: () => picked().length === 0 || outcome().taken.length > 0,
        run: () => {
          if (picked().length === 0 || outcome().taken.length > 0) return;
          void run(all().filter((item) => picked().includes(item.key)), "fail", NOTHING);
        },
      })}
    </>
  );
}
