/**
 * [INPUT]:  The space, the way that was chosen in the menu of the "new skill" button, and what to do with the skill that was made.
 * [OUTPUT]: `SKILL_WAYS` (written by hand, folders or archives, a link, this computer, the user's Solo, an employee's workplace) and
 *           `TeamCreateSkillDialog`, one form for each; back leads to all of them. A taken name is settled in place.
 * [POS]:    `src/features/team/`, opened by `TeamSkillsView.tsx`. Upstream: `skills/CreateSkillDialog.tsx`.
 */
import { Picker, Scroll, Text, View, cleanup, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { OptionsPicker, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { credentials } from "../../state/appStore";
import { listMachineSkills, machineFolder } from "../../state/machinePackages";
import {
  createSkill,
  employeeSkills,
  importFromUrl,
  importInstalled,
  importUploaded,
  isNameTaken,
  showNewSkills,
  skillProblem,
  soloSkills,
  uploadSkillArchive,
  uploadSkillFolder,
  type ImportedSkill,
  type InstalledSkill,
  type OnConflict,
  type SkillHome,
} from "../../state/skillImports";
import { spaceEmployees } from "../../state/teamStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { pickFolders } from "../../utils/folderPicker";
import type { ReadFolder } from "../../utils/folderZip";
import { DialogActions } from "../settings/SettingsDialog";
import { Field, Hint, PillButton, RoundIconButton, TextField, paint } from "../settings/SettingsKit";
import { nameOf } from "./employees/employeeDraft";
import { isEmployeeArchived, isEmployeeOwner } from "./employeesChatModel";
import { SkillImportList, TakenBox, type PickItem } from "./SkillImportList";
import { extractSkillConflict } from "./skillTreeModel";
import { ActorFace } from "./squads/SquadFace";
import { TeamDialogShell } from "./TeamDialogShell";

export const SKILL_WAYS = [
  { key: "manual", icon: "plus" },
  { key: "local", icon: "folder-open" },
  { key: "url", icon: "download" },
  { key: "machine", icon: "laptop" },
  { key: "solo", icon: "user" },
  { key: "employee", icon: "hard-drive" },
] as const satisfies ReadonlyArray<{ key: string; icon: IconName }>;

export type SkillWay = (typeof SKILL_WAYS)[number]["key"];

/** As the server has it. */
const NAME_MAX = 128;

interface FormProps {
  spaceId: string;
  onDone: (made?: ImportedSkill) => void;
  onCancel: () => void;
  /** What Ctrl/⌘ + Enter does. */
  onSubmitReady: (submit: () => void) => void;
}

const Body = (props: { children: JSX.Element }): JSX.Element => (
  <Scroll style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ gap: SPACE["4"] }}>
    {props.children}
  </Scroll>
);

function Footer(props: { reason?: string; submit: string; busy: boolean; disabled: boolean; onCancel: () => void; onSubmit: () => void }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE["2"] }}>
      <If when={props.reason}>
        {(reason) => (
          <View style={{ flex: 1, minWidth: 0 }}>
            <Hint text={reason()} />
          </View>
        )}
      </If>
      <DialogActions testID="team-new-skill" cancel={tr("teamSkills.common.cancel")} submit={props.submit} busy={props.busy} disabled={props.disabled} onCancel={props.onCancel} onSubmit={props.onSubmit} />
    </View>
  );
}

function AllWays(props: { onPick: (way: SkillWay) => void }): JSX.Element {
  return (
    <Body>
      <View style={{ gap: SPACE["3"] }}>
        {SKILL_WAYS.map(({ key, icon }) => (
          <Button
            testID={`team-new-skill-way-${key}`}
            onPress={() => props.onPick(key)}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ flexDirection: "row", alignItems: "center", gap: SPACE["4"], paddingHorizontal: SPACE["4"], paddingVertical: 14, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border() }}
          >
            <View style={{ width: 40, height: 40, borderRadius: RADIUS.lg, alignItems: "center", justifyContent: "center", backgroundColor: paint.chip() }}>
              <Icon name={icon} size={16} color={paint.secondary()} />
            </View>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamSkills.create.${key}.title`)}</Text>
            <Icon name="chevron-right" size={16} color={paint.tertiary()} />
          </Button>
        ))}
      </View>
    </Body>
  );
}

function ManualForm(props: FormProps): JSX.Element {
  const name = signal("");
  const description = signal("");
  const content = signal(tr("teamSkills.create.manual.template"));
  const busy = signal(false);
  const error = signal("");
  const nameError = signal("");
  const tooLong = () => [...name()].length > NAME_MAX;
  const empty = () => !content().trim();
  const blocked = () => !name().trim() || empty() || tooLong() || Boolean(nameError());

  async function submit(): Promise<void> {
    if (busy() || blocked()) return;
    busy.set(true);
    error.set("");
    try {
      const made = await createSkill(props.spaceId, { name: name().trim(), description: description().trim(), content: content() });
      showToast({ title: tr("teamSkills.create.manual.created"), tone: "success" });
      props.onDone(made);
    } catch (err) {
      (isNameTaken(err) ? nameError : error).set(skillProblem(err));
    } finally {
      busy.set(false);
    }
  }
  props.onSubmitReady(() => void submit());

  return (
    <>
      <Body>
        <Field label={tr("teamSkills.fields.name")} error={nameError() || (tooLong() ? trVars("teamSkills.fields.nameTooLong", { max: NAME_MAX }) : undefined)}>
          <TextField
            testID="team-new-skill-name"
            label={tr("teamSkills.fields.name")}
            autoFocus
            value={name()}
            error={tooLong() || Boolean(nameError())}
            onChange={(value) => {
              name.set(value);
              nameError.set("");
            }}
            onSubmit={() => void submit()}
          />
        </Field>
        <Field label={tr("teamSkills.fields.description")}>
          <TextField testID="team-new-skill-desc" label={tr("teamSkills.fields.description")} value={description()} onChange={(value) => description.set(value)} />
        </Field>
        <Field label={tr("teamSkills.fields.content")}>
          <TextField
            testID="team-new-skill-body"
            label={tr("teamSkills.fields.content")}
            size="sm"
            mono
            lines={11}
            value={content()}
            placeholder={tr("teamSkills.create.manual.contentPlaceholder")}
            onChange={(value) => content.set(value)}
          />
        </Field>
        <If when={error()}>{(text) => <Hint text={text()} size={FONT["13"]} color={paint.error()} />}</If>
      </Body>
      <Footer
        submit={tr("teamSkills.create.manual.submit")}
        reason={empty() ? tr("teamSkills.create.manual.contentRequired") : undefined}
        busy={busy()}
        disabled={blocked()}
        onCancel={props.onCancel}
        onSubmit={() => void submit()}
      />
    </>
  );
}

function UrlForm(props: FormProps): JSX.Element {
  const url = signal("");
  const busy = signal(false);
  const error = signal("");
  const taken = signal<{ name: string; can_overwrite: boolean; url: string } | null>(null);

  async function run(from: string, onConflict: OnConflict): Promise<void> {
    if (busy() || !from) return;
    busy.set(true);
    error.set("");
    taken.set(null);
    try {
      const made = await importFromUrl(props.spaceId, from, onConflict);
      if (made.status === "skipped" || !made.id) {
        showToast({ title: tr("teamSkills.import.skipped"), tone: "success" });
        return;
      }
      showToast({ title: trVars(made.status === "updated" ? "teamSkills.import.updated" : "teamSkills.import.created", { name: made.name ?? "" }), tone: "success" });
      props.onDone(made);
    } catch (err) {
      const existing = extractSkillConflict(err);
      if (existing) taken.set({ ...existing, url: from });
      else error.set(skillProblem(err));
    } finally {
      busy.set(false);
    }
  }
  const submit = (): void => void run(url().trim(), "fail");
  props.onSubmitReady(submit);

  return (
    <>
      <Body>
        <Field label={tr("teamSkills.create.url.label")} hint={tr("teamSkills.create.url.supported")}>
          <TextField
            testID="team-skill-import-url-input"
            label={tr("teamSkills.create.url.label")}
            autoFocus
            value={url()}
            placeholder="https://github.com/owner/repo/tree/main/skills/my-skill"
            onChange={(value) => url.set(value)}
            onSubmit={submit}
          />
        </Field>
        <If when={error()}>{(text) => <Hint text={text()} size={FONT["13"]} color={paint.error()} />}</If>
        <If when={taken()}>
          {(existing) => (
            <TakenBox text={trVars("teamSkills.import.conflict", { name: existing().name })} hint={existing().can_overwrite ? undefined : tr("teamSkills.import.overwriteHint")}>
              <If when={existing().can_overwrite}>
                <PillButton testID="team-skill-conflict-overwrite" size="sm" label={tr("teamSkills.import.overwrite")} onPress={() => void run(existing().url, "overwrite")} />
              </If>
              <PillButton testID="team-skill-conflict-rename" size="sm" label={tr("teamSkills.import.rename")} onPress={() => void run(existing().url, "rename")} />
              <PillButton testID="team-skill-conflict-skip" size="sm" label={tr("teamSkills.import.skip")} onPress={() => void run(existing().url, "skip")} />
            </TakenBox>
          )}
        </If>
      </Body>
      <Footer
        submit={tr(busy() ? "teamSkills.create.url.importing" : "teamSkills.create.url.submit")}
        busy={busy()}
        disabled={!url().trim()}
        onCancel={props.onCancel}
        onSubmit={submit}
      />
    </>
  );
}

const SHOWN_FOLDERS = 5;

/** Folders that were left out, so that nobody misses them later. */
function tellSkipped(folders: readonly string[]): void {
  if (folders.length === 0) return;
  const dirs = `${folders.slice(0, SHOWN_FOLDERS).join(", ")}${folders.length > SHOWN_FOLDERS ? " …" : ""}`;
  showToast({ title: trVars("folderUpload.skippedDirs", { count: folders.length, dirs }), tone: "info" });
}

/** What a chosen folder or file becomes on the server, kept for when its name is taken and it is sent again. */
function uploads(spaceId: () => string): (key: string, name: string, upload: () => Promise<string>, onConflict: OnConflict) => Promise<ImportedSkill> {
  const sent = new Map<string, string>();
  return async (key, name, upload, onConflict) => {
    const blobId = sent.get(key) ?? (await upload());
    sent.set(key, blobId);
    return importUploaded(spaceId(), blobId, name, onConflict);
  };
}

async function sendFolder(spaceId: string, name: string, read: ReadFolder): Promise<string> {
  const { blobId, skipped } = await uploadSkillFolder(spaceId, name, read);
  tellSkipped(skipped);
  return blobId;
}

function LocalForm(props: FormProps): JSX.Element {
  const items = signal<readonly PickItem[] | null>([]);
  const error = signal("");
  const busy = signal(false);
  let chosen = new Map<string, { name: string; upload: () => Promise<string> }>();
  let round = 0;
  const send = uploads(() => props.spaceId);

  const show = (next: ReadonlyArray<{ name: string; upload: () => Promise<string> }>): void => {
    round += 1;
    chosen = new Map(next.map((one, index) => [`${round}:${index}`, one]));
    error.set("");
    items.set([...chosen].map(([key, { name }]) => ({ key, name, about: "" })));
  };
  async function choose(pick: () => Promise<ReadonlyArray<{ name: string; upload: () => Promise<string> }>>): Promise<void> {
    if (busy()) return;
    try {
      const next = await pick();
      if (next.length > 0) show(next);
    } catch (err) {
      error.set(skillProblem(err));
    }
  }
  const folders = async () => (await pickFolders()).map(({ name, files }) => ({ name, upload: () => sendFolder(props.spaceId, name, files) }));
  const archives = async () =>
    (await Picker.pickFiles({ multiple: true, filters: [{ name: "Skill", extensions: ["zip", "skill"] }] })).map(({ name, file }) => ({
      name,
      upload: async () => {
        if (!file) throw new Error(tr("addPkg.tooLarge"));
        return uploadSkillArchive(props.spaceId, name, new Uint8Array(await file.arrayBuffer()));
      },
    }));

  return (
    <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
        <PillButton testID="team-skill-upload-folder-btn" label={tr("teamSkills.create.local.chooseFolder")} disabled={busy()} onPress={() => void choose(folders)} />
        <PillButton testID="team-skill-upload-archive-btn" label={tr("teamSkills.create.local.choose")} disabled={busy()} onPress={() => void choose(archives)} />
      </View>
      <SkillImportList
        items={items()}
        empty={tr("teamSkills.create.local.none")}
        error={error()}
        allAtFirst
        busy={busy()}
        submit={tr("teamSkills.create.local.submit")}
        submitMany={(count) => trVars("teamSkills.create.local.submitMany", { count })}
        onBusy={(on) => busy.set(on)}
        importOne={async (key, onConflict) => {
          const one = chosen.get(key);
          if (!one) throw new Error(tr("teamSkills.create.local.none"));
          return send(key, one.name, one.upload, onConflict);
        }}
        onSome={() => void showNewSkills(props.spaceId)}
        onDone={props.onDone}
        footer={listFooter(props, busy)}
      />
    </>
  );
}

const listFooter =
  (props: FormProps, busy: () => boolean) =>
  (action: { label: () => string; disabled: () => boolean; run: () => void }): JSX.Element => {
    props.onSubmitReady(action.run);
    return <Footer submit={action.label()} busy={busy()} disabled={action.disabled()} onCancel={props.onCancel} onSubmit={action.run} />;
  };

const copyMany = (count: number): string => trVars("teamSkills.copy.submitMany", { count });

function MachineForm(props: FormProps): JSX.Element {
  const items = signal<readonly PickItem[] | null>(null);
  const error = signal("");
  const busy = signal(false);
  const send = uploads(() => props.spaceId);
  void listMachineSkills()
    .then((found) => items.set(found.map(({ path, name, description, source }) => ({ key: path, name, about: [description, source].filter(Boolean).join(" · ") }))))
    .catch((err) => error.set(skillProblem(err)));
  return (
    <>
      <If when={items() === null && !error()}>
        <Hint text={tr("teamSkills.create.machine.scanning")} size={FONT["13"]} />
      </If>
      <SkillImportList
        items={items()}
        empty={tr("teamSkills.create.machine.empty")}
        error={error()}
        busy={busy()}
        submit={tr("teamSkills.create.machine.submit")}
        submitMany={copyMany}
        onBusy={(on) => busy.set(on)}
        importOne={(path, onConflict) => {
          const name = path.split(/[\\/]/).at(-1) ?? path;
          return send(path, name, () => sendFolder(props.spaceId, name, machineFolder(path)), onConflict);
        }}
        onSome={() => void showNewSkills(props.spaceId)}
        onDone={props.onDone}
        footer={listFooter(props, busy)}
      />
    </>
  );
}

const PROVIDERS = new Set(["claude", "codex", "agents"]);
const itemOf = ({ path, name, description, provider }: InstalledSkill): PickItem => ({
  key: path,
  name,
  about: [description || path, PROVIDERS.has(provider) ? tr(`teamSkills.provider.${provider}`) : provider].filter(Boolean).join(" · "),
});

function SoloForm(props: FormProps): JSX.Element {
  const items = signal<readonly PickItem[] | null>(null);
  const error = signal("");
  const busy = signal(false);
  void soloSkills()
    .then((found) => items.set(found.map(itemOf)))
    .catch((err) => error.set(skillProblem(err)));
  return (
    <>
      <If when={items() === null && !error()}>
        <Hint text={tr("teamSkills.create.solo.scanning")} size={FONT["13"]} />
      </If>
      <SkillImportList
        items={items()}
        empty={tr("teamSkills.create.solo.empty")}
        error={error()}
        busy={busy()}
        submit={tr("teamSkills.create.solo.submit")}
        submitMany={copyMany}
        onBusy={(on) => busy.set(on)}
        importOne={(path, onConflict) => importInstalled(props.spaceId, { mine: true }, path, onConflict)}
        onSome={() => void showNewSkills(props.spaceId)}
        onDone={props.onDone}
        footer={listFooter(props, busy)}
      />
    </>
  );
}

function EmployeeForm(props: FormProps): JSX.Element {
  const chosen = signal("");
  const open = signal(false);
  const items = signal<readonly PickItem[] | null>(null);
  const error = signal("");
  const busy = signal(false);
  // Only the owner may copy from a workplace.
  const mine = () => spaceEmployees().filter((employee) => !isEmployeeArchived(employee) && isEmployeeOwner(employee, credentials()?.userId));
  const employee = () => mine().find(({ id }) => id === chosen());

  async function choose(id: string): Promise<void> {
    open.set(false);
    if (busy() || id === chosen()) return;
    chosen.set(id);
    items.set(null);
    error.set("");
    try {
      const found = await employeeSkills(id);
      if (chosen() === id) items.set(found.map(itemOf));
    } catch (err) {
      if (chosen() === id) error.set(skillProblem(err));
    }
  }

  return (
    <>
      <Field label={tr("teamSkills.create.employee.employee")} hint={mine().length === 0 ? tr("teamSkills.create.employee.noneOwned") : undefined}>
        <OptionsPicker
          testID="team-skill-emp-src"
          open={open()}
          onOpenChange={(next) => open.set(next && !busy() && mine().length > 0)}
          width={320}
          options={mine().map((one) => ({ value: one.id, label: nameOf(one), icon: () => <ActorFace type="employee" id={one.id} name={nameOf(one)} size={20} /> }))}
          selected={chosen()}
          onSelect={(id) => void choose(id)}
          trigger={
            <Button
              testID="team-skill-emp-src-trigger"
              accessibilityLabel={tr("teamSkills.create.employee.employee")}
              disabled={busy() || mine().length === 0}
              hoverStyle={{ backgroundColor: paint.hover() }}
              style={{ height: 36, paddingHorizontal: SPACE["4"], borderRadius: RADIUS.full, borderWidth: 1, borderColor: paint.inputBorder(), backgroundColor: paint.elevated(), flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}
            >
              <If when={employee()}>{(one) => <ActorFace type="employee" id={one().id} name={nameOf(one())} size={20} />}</If>
              <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["13"], color: employee() ? paint.primary() : paint.tertiary(), numberOfLines: 1 }}>
                {employee() ? nameOf(employee()!) : tr("teamSkills.create.employee.pick")}
              </Text>
              <Icon name="chevron-down" size={14} color={paint.tertiary()} />
            </Button>
          }
        />
      </Field>
      <SkillImportList
        items={items()}
        empty={tr("teamSkills.create.employee.empty")}
        error={error()}
        busy={busy()}
        submit={tr("teamSkills.create.employee.submit")}
        submitMany={copyMany}
        onBusy={(on) => busy.set(on)}
        importOne={(path, onConflict) => {
          const home: SkillHome = { employee_id: chosen() };
          return importInstalled(props.spaceId, home, path, onConflict);
        }}
        onSome={() => void showNewSkills(props.spaceId)}
        onDone={props.onDone}
        footer={listFooter(props, busy)}
      />
    </>
  );
}

/** `way` is `null` when all of them are to be shown first. `made` tells `onClose` that `onCreated` follows. */
export function TeamCreateSkillDialog(props: { spaceId: string; way: SkillWay | null; onClose: (made?: boolean) => void; onCreated: (id: string) => void }): JSX.Element {
  const way = signal<SkillWay | null>(props.way);
  const { spaceId, onClose, onCreated } = props;
  let submit: (() => void) | null = null;
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  const go = (next: SkillWay | null): void => {
    submit = null;
    way.set(next);
  };
  /** It may have been closed while it was still at work: then what was made shows in the list and does not open. */
  const done = async (made?: ImportedSkill): Promise<void> => {
    const open = !closed;
    if (open) onClose(Boolean(made?.id));
    await showNewSkills(spaceId);
    if (open && made?.id) onCreated(made.id);
  };
  const form = (): FormProps => ({
    spaceId,
    onDone: (made) => void done(made),
    onCancel: () => onClose(),
    onSubmitReady: (next) => {
      submit = next;
    },
  });

  return (
    <TeamDialogShell
      testID="team-new-skill-modal"
      escapeId="team-new-skill-modal"
      onClose={() => onClose()}
      onSubmitShortcut={() => submit?.()}
      cardStyle={() => ({ width: 520, maxWidth: "100%", maxHeight: "88%", padding: SPACE["5"], gap: SPACE["4"], overflow: "hidden" })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <If when={way()}>
          <RoundIconButton testID="team-new-skill-back" icon="arrow-left" label={tr("teamSkills.create.back")} onPress={() => go(null)} />
        </If>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.lg, fontWeight: WEIGHT.medium, color: paint.primary() }}>
          {way() ? tr(`teamSkills.create.${way()}.title`) : tr("teamSkills.create.title")}
        </Text>
        <RoundIconButton testID="team-new-skill-close" icon="x" label={tr("teamSkills.create.close")} onPress={() => onClose()} />
      </View>
      <If when={way() === null}>
        <AllWays onPick={go} />
      </If>
      <If when={way() === "manual"}>
        <ManualForm {...form()} />
      </If>
      <If when={way() === "local"}>
        <LocalForm {...form()} />
      </If>
      <If when={way() === "url"}>
        <UrlForm {...form()} />
      </If>
      <If when={way() === "machine"}>
        <MachineForm {...form()} />
      </If>
      <If when={way() === "solo"}>
        <SoloForm {...form()} />
      </If>
      <If when={way() === "employee"}>
        <EmployeeForm {...form()} />
      </If>
    </TeamDialogShell>
  );
}
