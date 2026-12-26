/**
 * INPUT:  Raw `GET /team/v1/employees/{id}/revisions` rows (`revisions.py:revision_view`).
 * OUTPUT: `describeEmployeeRevision`: who changed what, and a one-line old -> new summary, or both texts when they are long.
 * POS:    Pure helper for Employee Settings -> History; ports `employees/revisions.ts` `formatValue` / `keyChanges`.
 */
import { tr, trVars } from "../../i18n";

const LONG_TEXT_LENGTH = 120;
/** Fields whose rows record only key names (or an avatar fingerprint), never values. */
const REDACTED_FIELDS = new Set(["custom_env", "mcp_config"]);

export interface EmployeeRevisionLine {
  actor: string;
  action: string;
  /** Empty when the row has nothing safe or useful to show beyond the action. */
  change: string;
  /** A long text before and after, to be compared line by line. */
  texts?: { before: string; after: string };
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function formatValue(field: string, value: unknown, users: Record<string, unknown>): string {
  const unset = tr("team.emp.revisions.unset");
  if (value === null || value === undefined || value === "") return unset;
  if (field === "owner") return text(users[String(value)]) || String(value);
  if (field === "access") return tr(`team.emp.access.${String(value)}`, String(value));
  if (field === "effort") return tr(`effortLevels.${String(value)}`, String(value));
  if (typeof value === "boolean") return tr(value ? "team.emp.revisions.on" : "team.emp.revisions.off");
  if (Array.isArray(value)) {
    const items = value.map((item) => {
      if (!item || typeof item !== "object") {
        return field === "access_members" ? text(users[String(item)]) || String(item) : String(item);
      }
      const row = item as Record<string, unknown>;
      const name = text(row.name) || text(row.label);
      return row.enabled === false ? `${name} ${tr("team.emp.revisions.skillOff")}` : name;
    });
    return items.length > 0 ? items.join(", ") : unset;
  }
  return String(value);
}

export function describeEmployeeRevision(rev: Record<string, unknown>): EmployeeRevisionLine {
  const actor = rev.actor_type === "system" ? tr("team.emp.revisions.system") : text(rev.actor_name) || text(rev.actor_id);
  const field = text(rev.field);
  const next = record(rev.new);
  const list = (label: string, keys: string[]) => (keys.length > 0 ? `${tr(`team.emp.revisions.${label}`)} ${keys.join(", ")}` : "");

  switch (rev.action) {
    case "env_read":
      return { actor, action: tr("team.emp.revisions.envRead"), change: strings(next.keys).join(", ") };
    case "workspace_open":
      return { actor, action: tr("team.emp.revisions.workspaceOpen"), change: "" };
    case "workspace_dir":
    case "workspace_terminal": {
      const target = next.host ? `${text(next.host)}:${text(next.dir)}` : text(next.workspace);
      const key = rev.action === "workspace_dir" ? "workspaceDir" : "workspaceTerminal";
      return { actor, action: trVars(`team.emp.revisions.${key}`, { target }), change: "" };
    }
    default:
      break;
  }

  const action = trVars("team.emp.revisions.changed", { field: tr(`team.emp.revisions.fields.${field}`, field) });
  if (field === "avatar") return { actor, action, change: "" };
  if (REDACTED_FIELDS.has(field)) {
    const parts = [
      list("added", strings(next.added)),
      list("removed", strings(next.removed)),
      list("modified", strings(next.changed)),
    ];
    return { actor, action, change: parts.filter(Boolean).join(" · ") };
  }
  const isLong = [rev.old, rev.new].some((v) => typeof v === "string" && (v.includes("\n") || v.length > LONG_TEXT_LENGTH));
  if (isLong) return { actor, action, change: "", texts: { before: text(rev.old), after: text(rev.new) } };
  const users = record(rev.users);
  return { actor, action, change: `${formatValue(field, rev.old, users)} → ${formatValue(field, rev.new, users)}` };
}
