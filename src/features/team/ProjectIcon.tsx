/**
 * [INPUT]:  The sign chosen for a project.
 * [OUTPUT]: `ProjectIcon`: the sign, or the folder of those without one; `ProjectIconPicker`: a button that lets one choose.
 * [POS]:    `src/features/team/`. Upstream: `projects/ProjectIcon.tsx`, `projects/pickers.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button, Popover } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip } from "../../components/ui";
import { tr } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { RADIUS, SPACE } from "../../theme/scale";
import { paint } from "../settings/SettingsKit";

const SIGNS = ["", "🚀", "🎯", "🧩", "🛠️", "🧪", "📦", "📝", "📊", "🔧", "💡", "🔬", "🖥️", "📱", "🌐", "🔒", "⚙️", "🎨", "📚", "🧠", "⚡", "🐞", "✅", "⭐"];

/** 📁 was put there by an earlier version; nobody chose it. */
const chosen = (value: string | null | undefined): string => (value && value !== "📁" ? value : "");

export function ProjectIcon(props: { value?: string | null; size: number; color?: string }): JSX.Element {
  return (
    <If when={chosen(props.value)} else={<Icon name="folder" size={props.size} color={props.color ?? paint.secondary()} />}>
      <Text style={{ flexShrink: 0, fontSize: props.size, lineHeight: Math.round(props.size * 1.25) }}>{chosen(props.value)}</Text>
    </If>
  );
}

export function ProjectIconPicker(props: { value?: string | null; size?: number; testID: string; onChange: (sign: string) => void }): JSX.Element {
  const open = signal(false);
  const size = () => props.size ?? 18;
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      placement="bottom"
      align="start"
      offset={4}
      margin={8}
      popupStyle={{ padding: 6, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), boxShadow: themeShadow("menu") }}
      trigger={
        <Button
          testID={props.testID}
          accessibilityLabel={tr("teamProjects.field.icon")}
          tooltip={beatriceTooltip(tr("teamProjects.field.icon"))}
          hoverStyle={{ backgroundColor: paint.hover() }}
          style={{ width: size() + 14, height: size() + 14, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.md }}
        >
          <ProjectIcon value={props.value} size={size()} />
        </Button>
      }
    >
      <View accessibilityLabel={tr("teamProjects.field.icon")} style={{ width: 8 * 32 + 7 * 2, flexDirection: "row", flexWrap: "wrap", gap: 2 }}>
        {SIGNS.map((sign) => (
          <Button
            testID={`${props.testID}-${sign || "default"}`}
            accessibilityLabel={sign || tr("teamProjects.field.icon")}
            onPress={() => {
              open.set(false);
              props.onChange(sign);
            }}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center", borderRadius: RADIUS.md, backgroundColor: chosen(props.value) === sign ? paint.chip() : "transparent", padding: SPACE["0.5"] }}
          >
            <ProjectIcon value={sign} size={18} />
          </Button>
        ))}
      </View>
    </Popover>
  );
}
