/**
 * [INPUT]:  The sets of tools in this folder.
 * [OUTPUT]: `registerDesktopTools`: from then on agents are started with them.
 * [POS]:    `src/desktop-tools/`, called once when the app starts.
 */
import { provideTools } from "../agent/desktop/providers";
import { browserTools } from "./browserTools";
import { computerTools } from "./computerTools";
import { customMcpTools } from "./customMcpTools";
import { feedbackTool } from "./feedbackTool";
import { helperTools, sessionSearchTools } from "./helperTools";
import { orcaLeadTools } from "./orcaLeadTools";
import { deliverOrcaReports } from "./orcaTeam";
import { orcaWorkerTools } from "./orcaWorkerTools";
import { schedulerTools } from "./schedulerTools";

export function registerDesktopTools(): void {
  deliverOrcaReports();
  for (const provider of [orcaLeadTools, orcaWorkerTools, schedulerTools, helperTools, sessionSearchTools, customMcpTools, feedbackTool, browserTools, computerTools]) provideTools(provider);
}
