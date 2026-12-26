import { Scroll, signal, Text, View, type JSX } from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import { tr } from "../../i18n";
import {
  hasPendingConfirm,
  pendingConfirm,
  requestConfirm,
  requestTimedConfirm,
  resolveActiveConfirm,
  resolveConfirm,
  type ConfirmOptions,
} from "../../utils/confirmDialog";
import { shownHere } from "../../state/frontWindow";
import { FONT, RADIUS, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { modalOverlayColor, themeShadow } from "../../theme/elevation";

export {
  hasPendingConfirm,
  requestConfirm,
  requestTimedConfirm,
  resolveActiveConfirm,
  type ConfirmOptions,
};

/** Global modal confirmation dialog host styled with active Beatrice theme tokens. */
export function ConfirmDialogHost() {
  const tokens = () => activeTheme().tokens;
  const current = shownHere(pendingConfirm);

  return (
    <If when={current()}>
      {(req) => {
        const destructive = () => Boolean(req().destructive);
        const typed = signal("");
        const ready = () => !req().typed || typed().trim() === req().typed?.expected;
        return (
          <Dialog
            testID={req().testID ?? "confirm-dialog"}
            open={Boolean(current())}
            role="alertdialog"
            animation="fade"
            accessibilityLabel={req().title}
            accessibilityDescription={req().description ?? req().title}
            onOpenChange={({ open }) => {
              if (!open) resolveConfirm(false);
            }}
            backdropStyle={{
              backgroundColor: modalOverlayColor(),
            }}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              alignItems: "center",
              justifyContent: "center",
              padding: 20,
              pointerEvents: "box-none",
            }}
          >
            {/* Upstream `confirm-dialog.tsx`: title, text, buttons at the right with the confirming one last. */}
            <View
              testID="confirm-dialog-card"
              style={{
                width: req().body ? 480 : 440,
                maxWidth: "90%",
                maxHeight: "85%",
                padding: 16,
                borderRadius: RADIUS.xl,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("confirm-bg", tokens().surfaceElevated),
                pointerEvents: "auto",
                boxShadow: themeShadow("menu"),
              }}
            >
              <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, color: themeColor("confirm-title", tokens().textPrimary) }}>
                {req().title}
              </Text>
              <Scroll style={{ flexShrink: 1, minHeight: 0 }}>
                <If when={req().description}>
                  {(desc) => (
                    <Text
                      style={{ marginTop: 8, fontSize: FONT.base, lineHeight: 24, color: themeColor("confirm-desc", tokens().textSecondary) }}
                    >
                      {desc()}
                    </Text>
                  )}
                </If>
                <If when={Boolean(req().body)}>
                  <View style={{ marginTop: 12 }}>{req().body?.()}</View>
                </If>
                <If when={req().typed}>
                  {(wanted) => (
                    <View style={{ marginTop: 12, gap: 6 }}>
                      <Text style={{ fontSize: FONT["13"], color: themeColor("confirm-desc", tokens().textSecondary) }}>{wanted().label}</Text>
                      <Input
                        autoCorrect={false}
                        testID="confirm-dialog-typed"
                        accessibilityLabel={wanted().label}
                        autoFocus
                        value={typed()}
                        onChange={({ value }) => typed.set(value)}
                        style={{
                          height: 36,
                          paddingHorizontal: 12,
                          borderRadius: RADIUS.full,
                          borderWidth: 1,
                          borderColor: themeColor("settings-input-border", tokens().borderDefault),
                          backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                          fontSize: FONT["13"],
                          color: themeColor("text-primary", tokens().textPrimary),
                        }}
                      />
                    </View>
                  )}
                </If>
              </Scroll>
              <View style={{ marginTop: 24, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 10 }}>
                <DialogButton
                  testID="confirm-dialog-cancel"
                  label={req().cancelLabel ?? tr("dialog.cancel")}
                  onPress={() => resolveConfirm(false)}
                />
                <DialogButton
                  testID="confirm-dialog-confirm"
                  confirms={destructive() ? "destructive" : "default"}
                  label={req().confirmLabel ?? (destructive() ? tr("dialog.confirmDelete") : tr("dialog.confirm"))}
                  disabled={!ready()}
                  onPress={() => resolveConfirm(true)}
                />
              </View>
            </View>
          </Dialog>
        );
      }}
    </If>
  );
}

function DialogButton(props: {
  testID: string;
  label: string;
  confirms?: "default" | "destructive";
  disabled?: boolean;
  onPress: () => void;
}): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const paint = () =>
    props.confirms === "destructive"
      ? { fill: tokens().destructive, text: themeColor("accent-pure-cta-fg", tokens().accentFg) }
      : props.confirms
        ? {
            fill: themeColor("confirm-btn-primary-bg", tokens().accentBg),
            text: themeColor("confirm-btn-primary-text", tokens().accentFg),
          }
        : { fill: "transparent", text: themeColor("confirm-btn-secondary-text", tokens().textPrimary) };
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={props.confirms ? { opacity: 0.92 } : { backgroundColor: themeColor("confirm-btn-secondary-hover", tokens().surfaceHover) }}
      style={{
        opacity: props.disabled ? 0.45 : 1,
        minWidth: 96,
        minHeight: 36,
        paddingHorizontal: 24,
        borderRadius: RADIUS.full,
        borderWidth: props.confirms ? 0 : 1,
        borderColor: themeColor("confirm-btn-secondary-border", tokens().borderDefault),
        backgroundColor: paint().fill,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint().text }}>{props.label}</Text>
    </Button>
  );
}
