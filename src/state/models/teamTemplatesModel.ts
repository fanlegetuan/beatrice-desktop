/**
 * [INPUT]:  Templates of the company, the lists of a Team space, and the preview of an installation.
 * [OUTPUT]: What can be published and what it depends on; how each part is installed, renamed, reused or left out.
 * [POS]:    `src/features/team/`. Upstream: `templates/model.ts`, `templates/PublishDialog.tsx`.
 */
import type { TeamTemplateItem, TeamTemplatePreviewBinding } from "../../transport/types";

export const PUBLISH_KINDS = ["employee", "skill", "squad", "workflow", "quick_action", "label", "skill_label", "view", "autopilot"] as const;
export type PublishKind = (typeof PUBLISH_KINDS)[number];
/** Older templates may hold projects and goals too. */
export const INSTALL_KINDS = [...PUBLISH_KINDS, "project", "goal"] as const;
export type TemplateKind = (typeof INSTALL_KINDS)[number];

/** The longest name the server takes; 128 for the others. */
export const NAME_LIMITS: Partial<Record<TemplateKind, number>> = { workflow: 64, quick_action: 32, label: 64, skill_label: 64, view: 80 };

export type Row = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : []);
const nameOf = (row: Row): string => text(row.name) || text(row.title) || text(row.id);

/** `employees` and `Employee` are both `employee`. */
export function templateKind(raw: unknown): TemplateKind | null {
  const kind = String(raw ?? "").toLowerCase().replace(/s$/, "");
  return (INSTALL_KINDS as readonly string[]).includes(kind) ? (kind as TemplateKind) : null;
}

/** How much a template holds, by kind. */
export function templateCounts(template: Pick<TeamTemplateItem, "summary">): Array<{ kind: TemplateKind; count: number }> {
  const summary = template.summary ?? {};
  return INSTALL_KINDS.filter((kind) => kind !== "workflow" || !("projects" in summary || "goals" in summary))
    .map((kind) => ({ kind, count: Number(summary[`${kind}s`] ?? summary[kind] ?? 0) || 0 }))
    .filter((entry) => entry.count > 0);
}

/** Without word from the server, whoever published a template may take it back. */
export function canWithdraw(template: TeamTemplateItem, me: string | null | undefined): boolean {
  return template.can_withdraw ?? (Boolean(me) && template.published_by === me);
}

// Publishing

export type Selection = Record<PublishKind, string[]>;
export interface Dependency {
  kind: PublishKind;
  id: string;
  name: string;
  needs: Array<{ kind: PublishKind; id: string; name: string }>;
}
export interface PublishCatalog {
  options: Record<PublishKind, Array<{ id: string; name: string }>>;
  dependencies: Dependency[];
}

const byKind = <T>(make: (kind: PublishKind) => T): Record<PublishKind, T> => Object.fromEntries(PUBLISH_KINDS.map((kind) => [kind, make(kind)])) as Record<PublishKind, T>;
export const emptySelection = (): Selection => byKind(() => []);

/** Only what the whole team shares: no default workflow, no private actions or views, nothing archived. */
export function publishable(kind: PublishKind, row: Row): boolean {
  if (row.archived_at) return false;
  if (kind === "workflow") return !row.is_default;
  if (kind === "quick_action") return row.visibility === "public" && row.status !== "archived";
  if (kind === "view") return row.shared === true && (row.config as { scope?: string } | undefined)?.scope !== "my";
  return true;
}

/** `members` holds the full rosters of squads whose list shows only some of their members. */
export function publishCatalog(lists: Record<PublishKind, Row[]>, members: Readonly<Record<string, Row[]>> = {}): PublishCatalog {
  const options = byKind((kind) => lists[kind].map((row) => ({ id: text(row.id), name: nameOf(row) })));
  const dependencies: Dependency[] = [];
  const add = (kind: PublishKind, row: Row, needs: Dependency["needs"]) => {
    const real = needs.filter((need) => need.id);
    if (real.length > 0) dependencies.push({ kind, id: text(row.id), name: nameOf(row), needs: real });
  };
  const actor = (type: unknown, id: string): Dependency["needs"] => {
    if (type !== "employee" && type !== "squad") return [];
    return options[type].filter((option) => option.id === id).map((option) => ({ ...option, kind: type }));
  };
  for (const row of lists.skill) add("skill", row, rowsOf(row.labels).map((label) => ({ kind: "skill_label", id: text(label.id), name: nameOf(label) })));
  for (const row of lists.employee) {
    add("employee", row, rowsOf(row.skills).filter((skill) => skill.enabled !== false).map((skill) => ({ kind: "skill", id: text(skill.id), name: nameOf(skill) })));
  }
  for (const row of lists.autopilot) add("autopilot", row, actor(row.assignee_type, text(row.assignee_id)));
  for (const row of lists.quick_action) add("quick_action", row, actor(row.target_type, text(row.target_id)));
  for (const row of lists.workflow) {
    add("workflow", row, rowsOf(row.steps).flatMap((step) => {
      const handler = step.handler as { type?: string; id?: string } | undefined;
      return actor(handler?.type, text(handler?.id));
    }));
  }
  for (const row of lists.view) {
    const filters = (row.config as { filters?: { label?: string[]; assignee?: string[]; creator?: string[] } } | undefined)?.filters;
    add("view", row, [
      ...options.label.filter((label) => filters?.label?.includes(label.id)).map((label) => ({ ...label, kind: "label" as const })),
      ...[...new Set([...(filters?.assignee ?? []), ...(filters?.creator ?? [])])].flatMap((value) => {
        const [type, id] = value.split(":");
        return actor(type, id ?? "");
      }),
    ]);
  }
  for (const row of lists.squad) {
    const roster = members[text(row.id)] ?? rowsOf(row.member_preview);
    const ids = new Set([text(row.leader_id), ...roster.filter((member) => member.member_type === "employee").map((member) => text(member.member_id))]);
    add("squad", row, options.employee.filter((employee) => ids.has(employee.id)).map((employee) => ({ ...employee, kind: "employee" })));
  }
  return { options, dependencies };
}

/** The squads whose full roster is needed for what is chosen. */
export function squadsToRead(lists: Record<PublishKind, Row[]>, dependencies: readonly Dependency[], selection: Selection): string[] {
  const wanted = new Set(selection.squad);
  for (const dependency of dependencies) {
    if (!selection[dependency.kind].includes(dependency.id)) continue;
    for (const need of dependency.needs) if (need.kind === "squad") wanted.add(need.id);
  }
  return lists.squad.filter((row) => wanted.has(text(row.id)) && Number(row.member_count) > rowsOf(row.member_preview).length).map((row) => text(row.id));
}

/** For everything chosen, what it needs and is not chosen. */
export function missingDependencies(dependencies: readonly Dependency[], selection: Selection): Dependency[] {
  return dependencies.flatMap((dependency) => {
    if (!selection[dependency.kind].includes(dependency.id)) return [];
    const needs = dependency.needs.filter((need) => !selection[need.kind].includes(need.id));
    return needs.length > 0 ? [{ ...dependency, needs }] : [];
  });
}

/** Chooses what is missing, and what that needs in turn. */
export function withMissing(selection: Selection, dependencies: readonly Dependency[]): Selection {
  const next = { ...selection };
  for (let missing = missingDependencies(dependencies, next); missing.length > 0; missing = missingDependencies(dependencies, next)) {
    for (const need of missing.flatMap((dependency) => dependency.needs)) {
      if (!next[need.kind].includes(need.id)) next[need.kind] = [...next[need.kind], need.id];
    }
  }
  return next;
}

/** What the server says is missing when it refuses a template as incomplete. */
export function refusedDependencies(data: unknown): Dependency[] {
  const publishKind = (raw: unknown): PublishKind | null => {
    const kind = templateKind(raw);
    return kind && kind !== "project" && kind !== "goal" ? kind : null;
  };
  return rowsOf((data as { missing?: unknown } | null)?.missing).flatMap((row) => {
    const by = (row.required_by ?? {}) as Row;
    const kind = publishKind(row.kind);
    const byWhat = publishKind(by.kind);
    if (!kind || !byWhat || !text(row.id)) return [];
    return [{ kind: byWhat, id: text(by.id), name: text(by.name), needs: [{ kind, id: text(row.id), name: text(row.name) || text(row.id) }] }];
  });
}

export const publishBody = (name: string, description: string, selection: Selection): Record<string, unknown> => ({
  name: name.trim(),
  description: description.trim(),
  ...Object.fromEntries(PUBLISH_KINDS.map((kind) => [`${kind}_ids`, selection[kind]])),
});

// Installing

export interface Runtime {
  engine: "claude" | "codex";
  model: string;
  effort: string;
}

export type InstallChoice =
  | { action: "create"; name: string; runtime?: Runtime; env?: Record<string, string>; bindings?: Record<string, string | null> }
  | { action: "use"; id: string }
  | { action: "skip" };

export interface PreviewItem {
  kind: TemplateKind;
  key: string;
  name: string;
  /** Another name when something in the space is called the same. */
  new_name?: string;
  conflict?: boolean;
  existing_id?: string | null;
  needs?: string[];
  bindings?: TeamTemplatePreviewBinding[];
  engine?: string;
  env_keys?: string[];
}

export const engineOf = (item: Pick<PreviewItem, "engine">): Runtime["engine"] => (item.engine === "codex" ? "codex" : "claude");

/** The engine most digital employees of the template use. */
export function commonEngine(items: readonly PreviewItem[]): Runtime["engine"] {
  const engines = items.filter((item) => item.kind === "employee").map(engineOf);
  const codex = engines.filter((engine) => engine === "codex").length;
  const claude = engines.length - codex;
  return codex > claude || (codex === claude && engines[0] === "codex") ? "codex" : "claude";
}

export function newChoice(item: PreviewItem): InstallChoice {
  const name = item.new_name || item.name;
  return item.kind === "employee" ? { action: "create", name, runtime: { engine: engineOf(item), model: "", effort: "" }, env: {} } : { action: "create", name };
}

/** A skill of the same name is most likely the same skill, so it is used; everything else is made new. */
export const defaultChoice = (item: PreviewItem): InstallChoice => (item.kind === "skill" && item.existing_id ? { action: "use", id: item.existing_id } : newChoice(item));

/** Leaving something out leaves out what cannot do without it; taking it in again takes in what it needs. */
export function applyChoice(choices: Readonly<Record<string, InstallChoice>>, items: readonly PreviewItem[], key: string, next: InstallChoice): Record<string, InstallChoice> {
  const out = { ...choices, [key]: next };
  const byKey = new Map(items.map((item) => [item.key, item]));
  const queue = [key];
  const seen = new Set(queue);
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    const action = out[current]!.action;
    if (action === "use") continue;
    const from = current;
    const related = action === "skip" ? items.filter((item) => item.needs?.includes(from)).map((item) => item.key) : (byKey.get(from)?.needs ?? []);
    for (const other of related) {
      if (seen.has(other) || !out[other]) continue;
      seen.add(other);
      if (out[other]!.action === "use") continue;
      if (action === "skip") out[other] = { action: "skip" };
      else if (out[other]!.action === "skip") out[other] = defaultChoice(byKey.get(other)!);
      queue.push(other);
    }
  }
  return out;
}

export type NameProblem = "empty" | "taken" | "duplicate";

export function nameProblems(items: readonly PreviewItem[], choices: Readonly<Record<string, InstallChoice>>): Record<string, NameProblem> {
  const normal = (name: string) => name.trim().toLowerCase();
  const newName = (item: PreviewItem) => {
    const choice = choices[item.key];
    return choice?.action === "create" ? normal(choice.name) : null;
  };
  const problems: Record<string, NameProblem> = {};
  for (const item of items) {
    const name = newName(item);
    if (name === null) continue;
    if (!name) problems[item.key] = "empty";
    else if (item.conflict && name === normal(item.name)) problems[item.key] = "taken";
    else if (items.some((other) => other.key !== item.key && other.kind === item.kind && newName(other) === name)) problems[item.key] = "duplicate";
  }
  return problems;
}

/** Whether every place that must point at something of this space does, and the user has decided about the others. */
export function bindingsReady(item: PreviewItem, choice: InstallChoice | undefined): boolean {
  if (choice?.action !== "create") return true;
  return (item.bindings ?? []).every((slot) => (slot.required ? Boolean(choice.bindings?.[slot.key]) : choice.bindings?.[slot.key] !== undefined));
}

export function installBody(choices: Readonly<Record<string, InstallChoice>>): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(choices).map(([key, choice]) => {
      if (choice.action !== "create") return [key, { ...choice }];
      return [
        key,
        {
          action: "create",
          name: choice.name.trim(),
          ...(choice.runtime ? { ...choice.runtime, env: choice.env ?? {} } : {}),
          ...(choice.bindings ? { bindings: choice.bindings } : {}),
        },
      ];
    }),
  );
}

export interface CreatedItem {
  kind: TemplateKind;
  id: string;
  name: string;
}

/** The server answers with a list, with lists by kind, or with ids by the keys of the template. */
export function createdItems(raw: unknown, items: readonly PreviewItem[], names: Readonly<Record<string, string>>): CreatedItem[] {
  const out: CreatedItem[] = [];
  const add = (kind: TemplateKind | null, value: unknown, key?: string) => {
    if (!kind) return;
    if (value && typeof value === "object") {
      const row = value as Row;
      if (text(row.id)) out.push({ kind, id: text(row.id), name: nameOf(row) });
    } else if (value) {
      const item = items.find((other) => other.key === key);
      out.push({ kind, id: String(value), name: (key && names[key]) || item?.name || String(value) });
    }
  };
  if (Array.isArray(raw)) for (const value of raw) add(templateKind((value as Row | null)?.kind), value);
  else if (raw && typeof raw === "object") {
    for (const [group, values] of Object.entries(raw as Row)) {
      const kind = templateKind(group);
      if (Array.isArray(values)) for (const value of values) add(kind, value);
      else if (values && typeof values === "object") for (const [key, value] of Object.entries(values)) add(kind, value, key);
    }
  }
  return out;
}

// The contents of a template. Its parts point at each other with keys of the template, not with ids.

export interface TemplateActor {
  type: string;
  key: string | null;
}
export interface TemplateEmployee {
  key: string;
  name: string;
  avatar?: string | null;
  description?: string;
  instructions?: string;
  skill_keys?: string[];
  /** Names only; values are never published. */
  env_keys?: string[];
}
export interface TemplateSquad {
  key: string;
  name: string;
  description?: string;
  avatar?: string | null;
  leader_key?: string | null;
  members?: Array<{ employee_key: string | null }>;
}
export interface TemplateContent {
  employees?: TemplateEmployee[];
  squads?: TemplateSquad[];
  skills?: Array<{ key: string; name: string; description?: string; files?: unknown[]; label_keys?: string[] }>;
  skill_labels?: Array<{ key: string; name: string; color?: string; description?: string }>;
  projects?: Array<{ key: string; title: string; description?: string; lead_key?: string | null; workflow_key?: string | null }>;
  goals?: Array<{ key: string; title: string; description?: string; owner?: TemplateActor; done_when?: string }>;
  workflows?: Array<{ key: string; name: string; description?: string; steps?: Array<{ status_key: string; status?: { name: string } }> }>;
  quick_actions?: Array<{ key: string; name: string; description?: string; prompt?: string; target_type?: string; target_key?: string }>;
  labels?: Array<{ key: string; name: string }>;
  views?: Array<{ key: string; name: string }>;
  autopilots?: Array<{ key: string; title: string; description?: string; assignee?: TemplateActor; triggers?: Array<{ cron_expression?: string; timezone?: string }> }>;
}
