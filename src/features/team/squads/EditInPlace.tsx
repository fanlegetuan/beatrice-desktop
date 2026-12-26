/**
 * [INPUT]:  A short text and whether it may be changed.
 * [OUTPUT]: The text; a press turns it into a field. Enter or leaving the field saves, Escape gives up.
 * [POS]:    `src/features/team/squads/`: the name of a squad and what a member is in it. Upstream: `pages/SquadDetailPage.tsx`
 *           (`InlineName`), `squads/SquadMembersTab.tsx` (`RoleEditor`).
 */
import { Text, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { paint } from "../../settings/SettingsKit";

export function EditInPlace(props: {
  testID: string;
  value: string;
  label: string;
  /** Shown instead of an empty text, to be pressed. */
  empty?: string;
  placeholder?: string;
  editable: boolean;
  maxLength: number;
  /** A title rather than a line of small text. */
  title?: boolean;
  mayBeEmpty?: boolean;
  onSave: (text: string) => void;
}): JSX.Element {
  const draft = signal<string | null>(null);
  const commit = (): void => {
    const text = draft()?.trim();
    // Giving up takes the field away, which leaves it too.
    if (text === undefined) return;
    draft.set(null);
    if (text !== props.value && (text || props.mayBeEmpty)) props.onSave(text);
  };
  const look = () => (props.title ? { fontSize: FONT.lg, lineHeight: 24, fontWeight: WEIGHT.semibold } : { fontSize: FONT.xs, lineHeight: 18 });
  return (
    <If
      when={draft() !== null}
      else={
        <If when={props.value || (props.editable && props.empty)}>
          <Button
            testID={props.testID}
            accessibilityLabel={props.editable ? props.label : undefined}
            disabled={!props.editable}
            onPress={() => draft.set(props.value)}
            hoverStyle={props.editable ? { backgroundColor: paint.hover() } : undefined}
            style={{ alignSelf: "flex-start", maxWidth: "100%", marginLeft: -4, paddingHorizontal: 4, borderRadius: RADIUS.sm, alignItems: "flex-start" }}
          >
            <Text style={{ ...look(), color: props.title ? paint.title() : props.value ? paint.secondary() : paint.tertiary() }}>{props.value || props.empty}</Text>
          </Button>
        </If>
      }
    >
      <Input
        autoCorrect={false}
        testID={`${props.testID}-input`}
        autoFocus
        accessibilityLabel={props.label}
        value={draft() ?? ""}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        onChange={({ value }) => draft.set(value)}
        onSubmit={commit}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key.toLowerCase() === "escape") draft.set(null);
        }}
        style={{
          ...look(),
          width: "100%",
          maxWidth: props.title ? undefined : 384,
          height: props.title ? 32 : 28,
          paddingHorizontal: SPACE["2"],
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: paint.border(),
          backgroundColor: paint.elevated(),
          color: paint.primary(),
          placeholderColor: paint.tertiary(),
        }}
      />
    </If>
  );
}
