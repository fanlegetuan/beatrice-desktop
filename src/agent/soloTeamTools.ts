/**
 * [INPUT]:  A Solo session whose agent is about to start.
 * [OUTPUT]: `attachSoloTeamTools`: gives the session a short-lived token with which its agent works in Team spaces as the
 *           user, and says whether the tools can be offered. The agent reads the token anew at every call.
 * [POS]:    `src/agent/`, used by `agentManager.ts` for both engines. Upstream: `main/awb/soloTeam.ts`.
 */
import { reportSilentError } from "../utils/diagnostics";
import type { RefreshTokenFn } from "../transport/nodeClient";
import { attachNodeTeamSolo, detachNodeTeamSolo } from "../transport/nodeM3Client";
import { requestTeamSoloToken } from "../transport/team/spacesApi";
import type { AwbSessionCredentials } from "../transport/types";

/** No tools when the user switched them off or when one of the servers fails; the session works without them. */
export async function attachSoloTeamTools(creds: AwbSessionCredentials, sessionId: string, refreshToken?: RefreshTokenFn): Promise<boolean> {
  try {
    const token = await requestTeamSoloToken(creds, sessionId, refreshToken);
    if (!token) {
      await detachNodeTeamSolo(creds, sessionId, refreshToken);
      return false;
    }
    await attachNodeTeamSolo(creds, sessionId, token, refreshToken);
    return true;
  } catch (err) {
    reportSilentError("agent.soloTeamTools", err);
    return false;
  }
}
