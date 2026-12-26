/**
 * [INPUT]:  What was written or chosen for a custom property.
 * [OUTPUT]: `normalizeCustomPropertyWireValue`: the value the server takes for its type; `null` takes it away.
 * [POS]:    `src/features/team/`, no parts of the interface; for `IssueTableCells.tsx`.
 */
import type { SpaceCustomProperty } from "../../transport/teamP1Client";

export function normalizeCustomPropertyWireValue(
  type: SpaceCustomProperty["type"],
  raw: unknown,
): unknown {
  if (raw === null || raw === undefined) return null;
  switch (type) {
    case "checkbox":
      return raw === true ? true : null;
    case "number": {
      if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
      const s = String(raw).trim();
      if (!s) return null;
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    }
    case "text":
    case "date":
    case "url":
    case "select":
    case "actor": {
      const s = String(raw).trim();
      return s ? s : null;
    }
    case "multi_select":
    case "multi_actor":
    case "multi_text":
    case "multi_url": {
      const arr = Array.isArray(raw)
        ? raw.map((x) => String(x).trim()).filter(Boolean)
        : String(raw)
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean);
      return arr.length > 0 ? arr : null;
    }
    default:
      return raw;
  }
}
