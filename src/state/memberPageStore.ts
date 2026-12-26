/**
 * [INPUT]:  A person of the space whose page is asked for.
 * [OUTPUT]: `openMemberId`; `openMember` goes there.
 * [POS]:    `src/state/`; the page is `features/team/MemberPage.tsx`.
 */
import { signal } from "nsh";
import { activeTeamNav, appMode, registerAccountResetHook } from "./app/coreSignals";

export const openMemberId = signal("");

export function openMember(userId: string): void {
  appMode.set("team");
  openMemberId.set(userId);
  activeTeamNav.set("members");
}
registerAccountResetHook(() => openMemberId.set(""));
