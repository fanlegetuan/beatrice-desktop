/**
 * [INPUT]:  A digital employee.
 * [OUTPUT]: Its menu: behind "…" in the list and on its page, and on a right click on its row. Archiving and deleting stand last,
 *           in red; the built-in assistant has neither.
 * [POS]:    `src/features/team/employees/`. Upstream: `employees/EmployeeBits.tsx` (`EmployeeMenu`).
 */
import { signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../../components/Icon";
import { AppContextMenu, AppMenu, AppMenuItem, AppMenuSeparator } from "../../../components/ui";
import { tr } from "../../../i18n";
import { openEmployee, openNewEmployee } from "../../../state/employeePageStore";
import { RADIUS } from "../../../theme/scale";
import type { TeamEmployeeDetail } from "../../../transport/types";
import { paint } from "../../settings/SettingsKit";
import { isEmployeeArchived } from "../employeesChatModel";
import { archive, remove, restore, stopAll, workload } from "./employeeActions";

interface MenuProps {
  employee: TeamEmployeeDetail;
  canManage: boolean;
  /** Else the employee is opened at its settings. */
  onEdit?: () => void;
  /** These two are offered on the page of the employee only. */
  onCopyToSpace?: () => void;
  onTransfer?: () => void;
}

interface Entry {
  id: string;
  icon: IconName;
  label: string;
  danger?: boolean;
  run: () => void;
}

function entries(props: MenuProps): Entry[] {
  const { employee, canManage } = props;
  const archived = isEmployeeArchived(employee);
  const load = workload(employee.id);
  const own = canManage && !employee.system_key;
  const list: Array<Entry | false | null | undefined> = [
    canManage && !archived && { id: "manage", icon: "pencil", label: "edit", run: () => (props.onEdit ? props.onEdit() : openEmployee(employee.id, "general")) },
    !archived && { id: "copy", icon: "copy", label: "copy", run: () => openNewEmployee(employee.id) },
    !archived && props.onCopyToSpace && { id: "copy-to-space", icon: "copy-plus", label: "copyToSpace", run: props.onCopyToSpace },
    canManage && props.onTransfer && { id: "transfer", icon: "user-round-cog", label: "transfer", run: props.onTransfer },
    canManage && !archived && load.running + load.queued > 0 && { id: "stop-all", icon: "square", label: "stopAll", run: () => void stopAll(employee) },
    canManage && archived && { id: "restore", icon: "archive-restore", label: "restore", run: () => void restore(employee) },
    own && !archived && { id: "archive", icon: "archive", label: "archive", danger: true, run: () => void archive(employee) },
    own && { id: "delete", icon: "trash-2", label: "delete", danger: true, run: () => void remove(employee) },
  ];
  return list.filter((entry): entry is Entry => Boolean(entry));
}

function Entries(props: MenuProps & { onDone: () => void }): JSX.Element {
  const shown = () => entries(props);
  return (
    <Each of={shown()} key={(entry) => entry.id}>
      {(entry, index) => (
        <>
          <If when={index() > 0 && entry().danger && !shown()[index() - 1]?.danger}>
            <AppMenuSeparator />
          </If>
          <AppMenuItem
            testID={`team-emp-menu-${entry().id}-${props.employee.id}`}
            icon={entry().icon}
            label={tr(`teamEmployees.actions.${entry().label}`)}
            destructive={entry().danger}
            onSelect={() => {
              const { run } = entry();
              props.onDone();
              run();
            }}
          />
        </>
      )}
    </Each>
  );
}

export function EmployeeMenu(props: MenuProps & { testID: string }): JSX.Element {
  const open = signal(false);
  return (
    <If when={entries(props).length > 0}>
      <AppMenu
        open={open()}
        onOpenChange={({ open: next }) => open.set(next)}
        popupStyle={{ minWidth: 160 }}
        trigger={
          <Button
            testID={props.testID}
            accessibilityLabel={tr("teamEmployees.actions.more")}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="more-horizontal" size={15} color={paint.secondary()} />
          </Button>
        }
      >
        <Entries {...props} onDone={() => open.set(false)} />
      </AppMenu>
    </If>
  );
}

/** The row it is wrapped around opens the same menu on a right click. */
export function EmployeeContextMenu(props: MenuProps & { testID: string; row: JSX.Element }): JSX.Element {
  return (
    <AppContextMenu testID={props.testID} row={props.row} disabled={entries(props).length === 0}>
      <Entries {...props} onDone={() => {}} />
    </AppContextMenu>
  );
}
