import { effect, Overlay, Text, View } from "nsh";
import { Button, Toast, ToastStack } from "nsh/base";
import { hasOpenModal, quickChatOpen, settingsOpen } from "../../state/app/coreSignals";
import { teamFloatingChatOpen } from "../../state/teamChatWindowStore";
import { activeTheme, themeColor } from "../../theme/themeStore";
import {
  dismissToast,
  isToastStackPaused,
  showToast,
  toastActions as actions,
  toastManager as manager,
  toastStackPaused as stackPaused,
  toastTick,
  type ShowToastOptions,
  type ToastPayload,
  type ToastTone,
} from "../../utils/toast";
import { Icon, type IconName } from "../Icon";
import { themeShadow } from "../../theme/elevation";
import { hasPendingConfirm } from "./ConfirmDialog";

export { dismissToast, isToastStackPaused, showToast, type ShowToastOptions, type ToastTone };

function toneVisual(tone: ToastTone): { icon: IconName; color: string } {
  const tokens = activeTheme().tokens;
  if (tone === "success") return { icon: "circle-check", color: tokens.success };
  if (tone === "warning") return { icon: "triangle-alert", color: tokens.warning };
  if (tone === "error") {
    return { icon: "circle-alert", color: themeColor("card-status-error", tokens.destructive) };
  }
  return { icon: "info", color: tokens.info };
}

/** Global top-center ToastStack overlay host mirroring Electron `ToastContainer` + `Toast`. */
export function AppToastHost() {
  const tokens = () => activeTheme().tokens;
  const entries = () => {
    void toastTick();
    return manager.visible(3);
  };

  effect(() => {
    void toastTick();
    if (manager.isEmpty()) {
      if (stackPaused()) stackPaused.set(false);
      actions.clear();
      return;
    }
    const isPaused = stackPaused();
    const hasEnding = manager.entries().some((e) => e.status === "ending");
    if (isPaused && !hasEnding) return;
    const handle = setTimeout(() => {
      const adv = manager.advance(stackPaused());
      if (manager.isEmpty() && stackPaused()) {
        stackPaused.set(false);
      }
      if (adv.changed || !manager.isEmpty()) {
        toastTick.update((n) => n + 1);
      }
    }, 180);
    return () => clearTimeout(handle);
  });

  return (
    <If when={entries().length > 0}>
      <Overlay
        style={{
          position: "absolute",
          top: 20,
          left: 0,
          right: 0,
          alignItems: "center",
          pointerEvents: "box-none",
        }}
      >
        <ToastStack
          testID="app-toast-stack"
          placement="topCenter"
          closeOnEscape={
            !settingsOpen() && !hasOpenModal() && !hasPendingConfirm() && !quickChatOpen() && !teamFloatingChatOpen()
          }
          style={{ width: 396, maxWidth: "92%", pointerEvents: "box-none" }}
          onExpandedChange={({ expanded }) => stackPaused.set(expanded)}
          onCancel={() => {
            const list = manager.entries();
            const newest = list[list.length - 1];
            if (newest) dismissToast(newest.id);
          }}
        >
          <Each of={entries()} key={(entry) => entry.id}>
            {(entry) => {
              const payload = () => (entry().value ?? { title: "", tone: "info" }) as ToastPayload;
              const visual = () => toneVisual(payload().tone);
              const isMultiline = () => Boolean(payload().description) || payload().title.length > 36;
              return (
                <Toast
                  testID={`app-toast-${entry().id}`}
                  transitionStatus={entry().status}
                  onDismissRequest={() => dismissToast(entry().id)}
                  style={{
                    paddingLeft: 16,
                    paddingRight: 10,
                    paddingVertical: 10,
                    borderRadius: isMultiline() ? 12 : 9999,
                    borderWidth: 1,
                    borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
                    backgroundColor: themeColor("cmd-palette-bg", tokens().surfaceElevated),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    boxShadow: themeShadow("menu"),
                    pointerEvents: "box-none",
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      minWidth: 0,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      pointerEvents: "none",
                    }}
                  >
                    <Icon name={visual().icon} size={16} color={visual().color} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "500",
                          color: themeColor("cmd-palette-item-text", tokens().textPrimary),
                        }}
                      >
                        {payload().title}
                      </Text>
                      <If when={payload().description ?? null}>
                        {(desc) => (
                          <Text
                            style={{
                              fontSize: 11,
                              color: tokens().textSecondary,
                              numberOfLines: 2,
                              textOverflow: "ellipsis",
                            }}
                          >
                            {desc()}
                          </Text>
                        )}
                      </If>
                    </View>
                  </View>
                  <If when={payload().action}>
                    {(label) => (
                      <Button
                        testID={`toast-action-${entry().id}`}
                        onPress={() => {
                          const { id } = entry();
                          const act = actions.get(id);
                          actions.delete(id);
                          dismissToast(id);
                          act?.();
                        }}
                        hoverStyle={{ backgroundColor: tokens().surfaceHover }}
                        style={{ height: 24, paddingHorizontal: 8, borderRadius: 9999, justifyContent: "center" }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: "500", color: themeColor("cmd-palette-item-text", tokens().textPrimary) }}>{label()}</Text>
                      </Button>
                    )}
                  </If>
                  <Button
                    testID={`toast-dismiss-${entry().id}`}
                    onPress={() => dismissToast(entry().id)}
                    hoverStyle={{ backgroundColor: tokens().surfaceHover }}
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 9999,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: 0.65,
                    }}
                  >
                    <Icon name="x" size={11} color={tokens().textTertiary} />
                  </Button>
                </Toast>
              );
            }}
          </Each>
        </ToastStack>
      </Overlay>
    </If>
  );
}
