/**
 * Leaf signal for the user's configured Team profile timezone (`/team/v1/me` `timezone`).
 * Lives in `src/utils/` (L6) so transport, state, models, and UI can read it without reverse-layer imports.
 */
import { signal } from "nsh";

export const teamProfileTimezone = signal("");

export function effectiveTeamTimezone(): string {
  const configured = teamProfileTimezone().trim();
  if (configured) return configured;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  } catch {
    return "Asia/Shanghai";
  }
}
