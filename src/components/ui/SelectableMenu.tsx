/**
 * [INPUT]:  Text that can be selected, and what a right click on it offers.
 * [OUTPUT]: The text with a menu of ours in place of the system's plain one: copying what is selected first, if anything is, then `menu`.
 * [POS]:    `src/components/ui/`. A right click goes to the outermost selectable view around a text if that listens, as the trigger of a
 *           `ContextMenu` does; so the selection of everything inside is this view's, and `onSelectionChange` is heard here.
 */
import { Clipboard, View, type JSX } from "nsh";
import { tr } from "../../i18n";
import { reportSilentError } from "../../state/diagnosticsStore";
import { AppContextMenu, AppMenuItem, AppMenuSeparator } from "./AppMenu";

/** The press that opens the menu may drop the selection: until so long after, it is still what is meant. */
const LINGER_MS = 300;

export function SelectableMenu(props: { testID: string; children?: JSX.Element; menu: () => JSX.Element; style?: Record<string, unknown>; onSelectionChange?: (event: { text: string; dragging: boolean }) => void }): JSX.Element {
  let selected = "";
  let droppedAt: number | null = null;
  return (
    <AppContextMenu
      testID={props.testID}
      row={
        <View
          selectable
          onSelectionChange={({ text, dragging }) => {
            if (text) selected = text;
            droppedAt = text ? null : Date.now();
            props.onSelectionChange?.({ text, dragging });
          }}
          style={props.style}
        >
          {props.children}
        </View>
      }
    >
      <CopySelected testID={props.testID} text={droppedAt === null || Date.now() - droppedAt < LINGER_MS ? selected : ""} />
      {props.menu()}
    </AppContextMenu>
  );
}

/** Made with the menu: what is selected then is what it copies. */
function CopySelected(props: { testID: string; text: string }): JSX.Element {
  const { text } = props;
  return (
    <If when={text}>
      <AppMenuItem testID={`${props.testID}-copy-selected`} icon="copy" label={tr("team.comment.copySelected")} onSelect={() => void Clipboard.writeText(text).catch((err) => reportSilentError("ui.copySelected", err))} />
      <AppMenuSeparator />
    </If>
  );
}
