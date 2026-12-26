/**
 * NewGoalDialog — Create-mode modal for starting an autonomous session goal.
 *
 * Ported from upstream `components/new-chat/NewGoalDialog.tsx`:
 *   - Modal scrim (`overlay-modal`) + `460px` max-width `modal-panel` (`RADIUS.xl`, `p-4`, `gap-4`).
 *   - `15px medium` title + `12px/20px` `confirm-desc` description.
 *   - Multiline objective `<Input>` (`minHeight: 112`, `settings-input-*`, IME-safe Enter to start,
 *     Shift+Enter newline; captures `initialObjective` once on open).
 *   - Embedded `<GoalAdvancedLimits />` initialized to `DEFAULT_GOAL_LIMITS`.
 *   - Inline `error-fg` banner on failure; Cancel & Start full-pill footer buttons (`h-8`,
 *     `accent-cta-bg-pure` / `accent-pure-cta-fg`); dismiss locked while `saving`.
 */
import { computed, linkedSignal, signal, Text, untracked, View } from "nsh";
import { Button, Dialog } from "nsh/base";
import { tr } from "../../i18n";
import { modalOverlayColor, themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { GoalAdvancedLimits } from "./GoalAdvancedLimits";
import { ListComposerTextarea } from "./ListComposerTextarea";
import { DEFAULT_GOAL_LIMITS, type GoalLimitValues } from "./goalPlanModel";

export interface NewGoalDialogProps {
  open: () => boolean;
  initialObjective?: () => string;
  onOpenChange: (open: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
  onSubmit: (objective: string, limits: GoalLimitValues) => Promise<void> | void;
  onCreated?: () => void;
}

export function NewGoalDialog(props: NewGoalDialogProps) {
  const tokens = () => activeTheme().tokens;
  const isOpen = computed(() => props.open());
  // Capture initialObjective strictly once on the closed -> open edge (upstream NewGoalDialog.tsx:47-59).
  const objective = linkedSignal(() => (isOpen() ? (untracked(() => props.initialObjective?.()) ?? "") : ""));
  const limits = linkedSignal<GoalLimitValues>(() => {
    void isOpen();
    return { ...DEFAULT_GOAL_LIMITS };
  });
  const saving = linkedSignal(() => {
    void isOpen();
    return false;
  });
  const error = linkedSignal<string | null>(() => {
    void isOpen();
    return null;
  });
  const imeComposing = signal(false);

  const trimmed = () => objective().trim();

  async function handleSave(): Promise<void> {
    const text = trimmed();
    const currentLimits = limits();
    if (!text || saving()) return;
    saving.set(true);
    props.onSavingChange?.(true);
    error.set(null);
    try {
      await props.onSubmit(text, currentLimits);
      props.onCreated?.();
      saving.set(false);
      props.onSavingChange?.(false);
      props.onOpenChange(false);
    } catch (err) {
      error.set(err instanceof Error ? err.message : tr("goal.newGoalDialog.failed"));
      saving.set(false);
      props.onSavingChange?.(false);
    }
  }

  return (
    <If when={props.open()}>
      <Dialog
        testID="solo-new-goal-dialog"
        open={props.open()}
        role="dialog"
        animation="fade"
        accessibilityLabel={tr("goal.newGoalDialog.title")}
        accessibilityDescription={tr("goal.newGoalDialog.description")}
        onOpenChange={({ open }) => {
          if (!open && !saving()) props.onOpenChange(false);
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
          padding: SPACE["5"],
          pointerEvents: "box-none",
        }}
      >
        <View
          testID="solo-new-goal-dialog-card"
          style={{
            width: 520,
            maxWidth: "94%",
            borderRadius: RADIUS["2xl"],
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("confirm-bg", tokens().surfaceElevated),
            boxShadow: themeShadow("menu"),
            padding: SPACE["5"],
            gap: SPACE["4"],
            pointerEvents: "auto",
          }}
        >
          <View style={{ gap: SPACE["2"] }}>
            <Text
              style={{
                fontSize: FONT.lg,
                fontWeight: WEIGHT.semibold,
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            >
              {tr("goal.newGoalDialog.title")}
            </Text>
            <Text
              style={{
                fontSize: FONT["13"],
                lineHeight: 20,
                color: themeColor("confirm-desc", tokens().textSecondary),
              }}
            >
              {tr("goal.newGoalDialog.description")}
            </Text>
          </View>

          <ListComposerTextarea
            testID="solo-goal-input"
            submitBehavior="submit"
            autoFocus
            value={objective()}
            placeholder={tr("goal.newGoalDialog.placeholder")}
            disabled={saving()}
            onChange={({ value }) => objective.set(value)}
            onCompositionChange={({ composing }) => imeComposing.set(composing)}
            onSubmit={() => {
              if (imeComposing()) return;
              void handleSave();
            }}
            style={{
              minHeight: 116,
              width: "100%",
              borderRadius: RADIUS.xl,
              borderWidth: 1,
              borderColor: themeColor("settings-input-border", tokens().chatInputBorder),
              backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
              padding: SPACE["3"],
              fontSize: FONT.sm,
              lineHeight: 20,
              color: themeColor("settings-input-text", tokens().textPrimary),
              placeholderColor: themeColor("text-placeholder", tokens().textTertiary),
              caretColor: themeColor("focus-ring", tokens().info),
            }}
          />

          <GoalAdvancedLimits
            testIDPrefix="new-goal-limits"
            value={limits}
            onChange={(next) => limits.set(next)}
          />

          <If when={Boolean(error())}>
            <Text
              testID="solo-new-goal-error"
              style={{
                fontSize: FONT.xs,
                color: themeColor("error-fg", tokens().destructive),
              }}
            >
              {error()}
            </Text>
          </If>

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2.5"] }}>
            <Button
              testID="solo-goal-cancel-btn"
              disabled={saving()}
              onPress={() => {
                if (!saving()) props.onOpenChange(false);
              }}
              hoverStyle={{
                backgroundColor: themeColor("surface-hover", tokens().surfaceHover),
              }}
              style={{
                height: 36,
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceCard),
                paddingHorizontal: SPACE["4"],
                alignItems: "center",
                justifyContent: "center",
                opacity: saving() ? 0.5 : 1,
              }}
            >
              <Text
                style={{
                  fontSize: FONT["13"],
                  fontWeight: WEIGHT.medium,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              >
                {tr("goal.newGoalDialog.cancel")}
              </Text>
            </Button>

            <Button
              testID="solo-goal-save-btn"
              disabled={saving() || !trimmed()}
              onPress={() => {
                void handleSave();
              }}
              hoverStyle={saving() || !trimmed() ? undefined : { opacity: 0.85 }}
              activeStyle={saving() || !trimmed() ? undefined : { opacity: 0.75 }}
              style={{
                height: 36,
                borderRadius: RADIUS.full,
                backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                paddingHorizontal: SPACE["5"],
                alignItems: "center",
                justifyContent: "center",
                opacity: saving() || !trimmed() ? 0.45 : 1,
              }}
            >
              <Text
                style={{
                  fontSize: FONT["13"],
                  fontWeight: WEIGHT.medium,
                  color: themeColor("accent-pure-cta-fg", tokens().accentFg),
                }}
              >
                {saving() ? tr("goal.newGoalDialog.starting") : tr("goal.newGoalDialog.start")}
              </Text>
            </Button>
          </View>
        </View>
      </Dialog>
    </If>
  );
}
