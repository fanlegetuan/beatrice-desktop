/**
 * [INPUT]:  The title of a task.
 * [OUTPUT]: The field it is renamed in: Enter or a press elsewhere keeps it, Esc does not. A button has a model suggest a title, which
 *           is only filled in.
 * [POS]:    `src/features/solo/`, in the title bars of tasks; mounted while renaming. Upstream: `cc-agent/SessionRenameInput.tsx`.
 */
import { View, cleanup, signal, untracked, type InputRef, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { suggestSessionTitle } from "../../state/app/sessionTitle";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { messageOf } from "../../utils/errors";
import { Spinner } from "../right-sidebar/PanelKit";

export function SessionRenameInput(props: { testID: string; sessionId: string; title: string; onRename: (title: string) => void; onClose: () => void }): JSX.Element {
  const before = untracked(() => props.title);
  const text = signal(before);
  const asking = signal(false);
  let field: InputRef | undefined;
  let done = false;
  cleanup(() => {
    done = true;
  });

  function close(keep: boolean): void {
    if (done) return;
    done = true;
    const next = text().trim();
    if (keep && next && next !== before) props.onRename(next);
    props.onClose();
  }

  async function suggest(): Promise<void> {
    if (asking()) return;
    asking.set(true);
    try {
      const title = await suggestSessionTitle(untracked(() => props.sessionId));
      // Ended meanwhile: what the user did counts.
      if (done) return;
      text.set(title);
      field?.setSelection(0, title.length);
    } catch (err) {
      if (!done) showToast({ title: messageOf(err), tone: "warning" });
    } finally {
      if (!done) {
        asking.set(false);
        field?.focus();
      }
    }
  }

  const quiet = () => themeColor("cmd-palette-item-meta", activeTheme().tokens.textTertiary);
  return (
    <View
      desktop={WINDOW_NO_DRAG_DESKTOP}
      onKeyDown={(e) => {
        if (e.key === "Escape") close(false);
      }}
      style={{
        width: 288,
        flexShrink: 1,
        minWidth: 0,
        height: 28,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: RADIUS.full,
        borderWidth: 1,
        borderColor: themeColor("border-default", activeTheme().tokens.borderDefault),
        paddingLeft: SPACE["1.5"],
        paddingRight: 3,
      }}
    >
      <Input
        autoCorrect={false}
        testID={props.testID}
        ref={(node) => (field = node)}
        autoFocus
        selectTextOnFocus
        value={text()}
        onChange={({ value }) => text.set(value)}
        onSubmit={() => close(true)}
        // The button takes the focus while a title is made.
        onBlur={() => setTimeout(() => !asking() && close(true), 120)}
        style={{
          flex: 1,
          minWidth: 0,
          height: 24,
          padding: 0,
          borderWidth: 0,
          backgroundColor: "transparent",
          fontSize: FONT.sm,
          fontWeight: WEIGHT.medium,
          color: themeColor("text-primary", activeTheme().tokens.textPrimary),
        }}
      />
      <Button
        testID={`${props.testID}-ai`}
        accessibilityLabel={tr("ccAgent.rename.aiRename")}
        tooltip={beatriceTooltip(tr("ccAgent.rename.aiRename"), undefined, "bottom")}
        onPress={() => void suggest()}
        hoverStyle={{ backgroundColor: themeColor("titlebar-button-hover", activeTheme().tokens.surfaceHover) }}
        style={{ width: 20, height: 20, flexShrink: 0, borderRadius: RADIUS.md, alignItems: "center", justifyContent: "center" }}
      >
        <If when={asking()} else={<Icon name="sparkles" size={13} color={quiet()} />}>
          <Spinner size={13} spinning color={quiet()} />
        </If>
      </Button>
    </View>
  );
}
