/** The sign of each role in a space, beside its name. Upstream: `members/MemberBits.tsx` (`ROLE_ICON`). */
import type { IconName } from "../../components/Icon";
import type { TeamSpaceMember } from "../../transport/types";

export const ROLE_ICON: Record<TeamSpaceMember["role"], IconName> = { owner: "crown", admin: "shield", member: "circle-user", guest: "eye" };
