/**
 * [INPUT]:  A squad.
 * [OUTPUT]: Its picture, or the faces of its first members in one: the leader large, the others small at the right.
 * [POS]:    `src/features/team/squads/`. Upstream: `components/avatar/AvatarCollage.tsx`, `avatar/ActorAvatar.tsx`.
 */
import { View, type JSX } from "nsh";
import { Icon } from "../../../components/Icon";
import { spaceMembers } from "../../../state/teamSpaceSettingsStore";
import { spaceEmployees } from "../../../state/teamStore";
import type { TeamSquadDetail } from "../../../transport/types";
import { paint } from "../../settings/SettingsKit";
import { TeamAvatarBadge } from "../TeamNavBits";

export interface SquadFaceMember {
  member_type: "employee" | "member";
  member_id: string;
  name: string;
}

/** The first members as the server lists them; without them, the leader. */
export function squadFaces(squad: TeamSquadDetail): SquadFaceMember[] {
  if (squad.member_preview?.length) return squad.member_preview;
  const known = (id: string): SquadFaceMember => ({ member_type: spaceMembers().some((member) => member.user_id === id) ? "member" : "employee", member_id: id, name: id === squad.leader_id ? (squad.leader_name ?? "") : "" });
  const ids = [...new Set([squad.leader_id, ...squad.member_ids])].filter((id): id is string => Boolean(id));
  return ids.slice(0, 3).map(known);
}

/** A digital employee or a person, by the lists of the space. */
export function ActorFace(props: { type: string; id: string; name: string; size: number }): JSX.Element {
  const employee = () => (props.type === "employee" ? spaceEmployees().find((other) => other.id === props.id) : undefined);
  const person = () => (props.type === "member" ? spaceMembers().find((other) => other.user_id === props.id) : undefined);
  return (
    <TeamAvatarBadge
      size={props.size}
      kind={props.type === "employee" ? "employee" : "member"}
      name={employee()?.display_name || employee()?.name || person()?.display_name || person()?.username || props.name}
      avatar={employee()?.avatar ?? person()?.avatar}
    />
  );
}

export function SquadFace(props: { squad: TeamSquadDetail; size: number }): JSX.Element {
  const faces = () => squadFaces(props.squad).slice(0, props.size <= 20 ? 2 : 3);
  const gap = () => Math.max(1, Math.round(props.size / 32));
  const small = () => Math.round(props.size * (faces().length === 3 ? 0.36 : faces().length === 1 ? 0.42 : 0.53));
  const large = () => (faces().length === 3 ? props.size - small() - gap() : Math.round(props.size * (faces().length === 1 ? 0.82 : 0.72)));
  const top = (index: number) => (faces().length === 3 ? Math.round((props.size - 2 * small() - gap()) / 2) + index * (small() + gap()) : props.size - small());
  const corner = () => Math.round(small() * 0.22);
  return (
    <If when={!props.squad.avatar && faces().length > 0} else={
      <If
        when={props.squad.avatar}
        else={
          <View style={{ width: props.size, height: props.size, flexShrink: 0, borderRadius: Math.round(props.size * 0.22), backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
            <Icon name="users" size={Math.round(props.size * 0.48)} color={paint.secondary()} />
          </View>
        }
      >
        <TeamAvatarBadge kind="squad" name={props.squad.name} avatar={props.squad.avatar} size={props.size} />
      </If>
    }>
      <View style={{ width: props.size, height: props.size, flexShrink: 0, position: "relative" }}>
        <View style={{ position: "absolute", left: 0, top: faces().length === 3 ? Math.round((props.size - large()) / 2) : 0 }}>
          <ActorFace type={faces()[0]!.member_type} id={faces()[0]!.member_id} name={faces()[0]!.name} size={large()} />
        </View>
        <Each of={faces().slice(1)} key={(face) => `${face.member_type}:${face.member_id}`}>
          {(face, index) => (
            <View style={{ position: "absolute", right: 0, top: top(index()), borderRadius: corner(), overflow: "hidden" }}>
              <ActorFace type={face().member_type} id={face().member_id} name={face().name} size={small()} />
            </View>
          )}
        </Each>
        <If when={faces().length === 1}>
          <View style={{ position: "absolute", right: 0, bottom: 0, width: small(), height: small(), borderRadius: corner(), backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
            <Icon name="users" size={Math.round(small() * 0.68)} color={paint.secondary()} />
          </View>
        </If>
      </View>
    </If>
  );
}
