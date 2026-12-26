/**
 * [INPUT]:  Official Electron 2.2.1 6-template Autopilot catalog metadata and i18n keys.
 * [OUTPUT]: Shared `TeamAutopilotTemplateDef`, `TEAM_AUTOPILOT_TEMPLATES` and `AutopilotExecutorValue`
 *           used by `TeamAutopilotsView`, `AutopilotDialog`, and `AutopilotDialogConfigSidebar`.
 * [POS]:    Team Autopilot template catalog & dialog types (`src/features/team/autopilotTemplates.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import type { IconName } from "../../components/Icon";

export interface TeamAutopilotTemplateDef {
  id: string;
  icon: IconName;
  titleKey: string;
  descKey: string;
  promptKey: string;
  cron: string;
}

export interface AutopilotExecutorValue {
  type: "employee" | "squad";
  id: string;
  name: string;
}

const template = (id: string, icon: IconName, cron: string): TeamAutopilotTemplateDef => ({
  id,
  icon,
  titleKey: `teamAutopilots.templates.${id}.title`,
  descKey: `teamAutopilots.templates.${id}.summary`,
  promptKey: `teamAutopilots.templates.${id}.prompt`,
  cron,
});

/** Upstream `autopilotData.ts` `TEMPLATES`. */
export const TEAM_AUTOPILOT_TEMPLATES: readonly TeamAutopilotTemplateDef[] = [
  template("daily_news", "newspaper", "0 9 * * *"),
  template("pr_review", "git-pull-request", "0 10 * * 1-5"),
  template("bug_triage", "bug", "0 9 * * 1-5"),
  template("weekly_progress", "bar-chart-3", "0 17 * * 1"),
  template("dependency_audit", "shield", "0 8 * * 1"),
  template("documentation_check", "file-search", "0 14 * * 1"),
];
