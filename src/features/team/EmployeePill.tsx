/**
 * [INPUT]:  The digital employee a chat is with, and those one may talk to instead.
 * [OUTPUT]: Its face and name as a button; pressed it lists the others, to be searched by name.
 * [POS]:    `src/features/team/`, in the message field of the chat page and of the floating chat. Upstream: `chat/ChatComposer.tsx`
 *           (`EmployeePill`).
 */
import { Text, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../components/Icon";
import { OptionsPicker } from "../../components/ui";
import { tr } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import type { TeamEmployeeDetail } from "../../transport/types";
import { paint } from "../settings/SettingsKit";
import { TeamAvatarBadge } from "./TeamNavBits";
import { nameOf } from "./employees/employeeDraft";
import { engineDisplayLabel } from "./employeesChatModel";

export function EmployeePill(props: {
  triggerTestID: string;
  testID: string;
  name: string;
  employee: TeamEmployeeDetail | null | undefined;
  employees: readonly TeamEmployeeDetail[];
  placement: "top" | "bottom";
  onOpen?: () => void;
  onPick: (employee: TeamEmployeeDetail) => void;
}): JSX.Element {
  const open = signal(false);
  const choice = () => props.employees.some((other) => other.id !== props.employee?.id);
  return (
    <OptionsPicker
      testID={props.testID}
      open={open()}
      onOpenChange={(next) => {
        if (next) props.onOpen?.();
        open.set(next && choice());
      }}
      placement={props.placement}
      width={288}
      options={props.employees.map((employee) => ({
        value: employee.id,
        label: nameOf(employee),
        alias: employee.name,
        note: engineDisplayLabel(employee.engine),
        icon: () => <TeamAvatarBadge kind="employee" size={20} name={nameOf(employee)} avatar={employee.avatar} />,
      }))}
      selected={props.employee?.id ?? ""}
      onSelect={(id) => {
        const picked = props.employees.find((employee) => employee.id === id);
        if (picked && id !== props.employee?.id) props.onPick(picked);
      }}
      trigger={
        <Button
          testID={props.triggerTestID}
          accessibilityLabel={tr("team.chat.input.switchEmployee")}
          disabled={!choice()}
          hoverStyle={choice() ? { backgroundColor: paint.hover() } : undefined}
          style={{ height: 30, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE["1.5"], paddingHorizontal: SPACE["1.5"], borderRadius: RADIUS.md, backgroundColor: open() ? paint.hover() : "transparent" }}
        >
          <TeamAvatarBadge kind="employee" size={20} name={props.name} avatar={props.employee?.avatar} />
          <Text style={{ maxWidth: 160, fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.name}</Text>
          <If when={choice()}>
            <Icon name="chevron-down" size={12} color={paint.tertiary()} />
          </If>
        </Button>
      }
    />
  );
}
