/**
 * [INPUT]:  Feedback an agent wants to submit (`feedbackDraftStore.ts`).
 * [OUTPUT]: The question to the user: what goes out can be changed first, and has to be looked at.
 * [POS]:    `src/features/solo/`, once in the window. Upstream: `cc-agent/IssueConfirmCard.tsx`.
 */
import { Text, View, signal, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { feedbackDraft, type FeedbackAnswer, type FeedbackDraft } from "../../state/feedbackDraftStore";
import { FONT, FONT_CODE, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Checkbox } from "../settings/SettingsKit";
import { TeamDialogShell } from "../team/TeamDialogShell";

const [MAX_TITLE, MAX_BODY, MAX_NAME] = [200, 4_500, 100];

export function FeedbackConfirmDialogHost(): JSX.Element {
  return (
    <Each of={feedbackDraft() ? [feedbackDraft()!] : []} key={(asked) => String(asked.id)}>
      {(asked) => <FeedbackConfirmDialog draft={asked().draft} onAnswer={asked().answer} />}
    </Each>
  );
}

function FeedbackConfirmDialog(props: { draft: FeedbackDraft; onAnswer: (answer: FeedbackAnswer) => void }): JSX.Element {
  const draft = signal<FeedbackDraft>({ ...props.draft });
  const checked = signal(false);
  const change = (patch: Partial<FeedbackDraft>) => {
    draft.set({ ...draft(), ...patch });
    // What was looked at is not what would go out now.
    checked.set(false);
  };
  const ready = () => checked() && Boolean(draft().title.trim() && draft().body.trim() && draft().publicName.trim());
  const submit = () => {
    if (ready()) props.onAnswer({ confirmed: true, draft: { ...draft(), title: draft().title.trim(), body: draft().body.trim(), publicName: draft().publicName.trim() } });
  };
  const cancel = () => props.onAnswer({ confirmed: false, reason: "cancelled" });

  const primary = () => themeColor("text-primary", activeTheme().tokens.textPrimary);
  const muted = () => themeColor("text-tertiary", activeTheme().tokens.textTertiary);
  const border = () => themeColor("border-default", activeTheme().tokens.borderDefault);
  const accent = () => themeColor("accent-cta-bg-pure", activeTheme().tokens.accentBg);
  const field = () => ({
    paddingHorizontal: SPACE["3"],
    paddingVertical: SPACE["2"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: border(),
    backgroundColor: themeColor("surface-elevated", activeTheme().tokens.surfaceElevated),
    fontSize: FONT.xs,
    color: primary(),
  });
  const Label = (label: { text: string }) => <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: muted() }}>{label.text}</Text>;

  return (
    <TeamDialogShell
      testID="feedback-confirm-dialog"
      escapeId="feedback-confirm-dialog"
      onClose={cancel}
      onSubmitShortcut={submit}
      cardStyle={() => ({ width: 620, maxWidth: "94%", maxHeight: "90%", padding: SPACE["5"], borderRadius: RADIUS.xl, gap: SPACE["2"] })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
        <Text style={{ flex: 1, fontSize: FONT.sm, fontWeight: WEIGHT.semibold, color: primary() }}>{trVars("issueAgent.confirm.title", { appName: tr("app.title") })}</Text>
        {(["bug", "feature"] as const).map((type) => (
          <Button
            testID={`feedback-confirm-${type}`}
            onPress={() => change({ type })}
            style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: 4, borderRadius: RADIUS.md, borderWidth: 1, borderColor: draft().type === type ? accent() : border() }}
          >
            <Text style={{ fontSize: FONT.xs, color: primary() }}>{tr(type === "bug" ? "issueAgent.confirm.typeBug" : "issueAgent.confirm.typeFeature")}</Text>
          </Button>
        ))}
      </View>
      <Label text={tr("issueAgent.confirm.titleLabel")} />
      <Input autoCorrect={false} testID="feedback-confirm-title" value={draft().title} onChange={({ value }) => change({ title: value.slice(0, MAX_TITLE) })} style={field()} />
      <Label text={tr("issueAgent.confirm.bodyLabel")} />
      <Input autoCorrect={false} testID="feedback-confirm-body" multiline value={draft().body} onChange={({ value }) => change({ body: value.slice(0, MAX_BODY) })} style={{ ...field(), height: 220, fontFamily: FONT_CODE }} />
      <Text style={{ fontSize: FONT.xs, color: muted() }}>{tr("issueAgent.confirm.privacyHint")}</Text>
      <If when={draft().body.includes("## 相关日志")}>
        <Text style={{ fontSize: FONT.xs, color: muted() }}>{tr("issueAgent.confirm.relatedLogsHint")}</Text>
      </If>
      <Label text={tr("issueAgent.confirm.publicNameLabel")} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
        <View style={{ flex: 1 }}>
          <Input autoCorrect={false} testID="feedback-confirm-name" value={draft().publicName} onChange={({ value }) => change({ publicName: value.slice(0, MAX_NAME) })} style={field()} />
        </View>
        <Button onPress={() => change({ publicName: tr("issueAgent.confirm.anonymous") })} style={{ paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: border() }}>
          <Text style={{ fontSize: FONT.xs, color: primary() }}>{tr("issueAgent.confirm.useAnonymous")}</Text>
        </Button>
      </View>
      <Text style={{ fontSize: FONT.xs, color: muted() }}>{tr("issueAgent.confirm.publicNameHint")}</Text>
      <Checkbox testID="feedback-confirm-checked" label={tr("issueAgent.confirm.privacyConfirm")} checked={checked()} onChange={(on) => checked.set(on)} />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"], marginTop: SPACE["1"] }}>
        <Button testID="feedback-confirm-cancel" onPress={cancel} style={{ height: 32, paddingHorizontal: SPACE["3.5"], borderRadius: RADIUS.md, borderWidth: 1, borderColor: border(), justifyContent: "center" }}>
          <Text style={{ fontSize: FONT.xs, color: primary() }}>{tr("issueAgent.confirm.cancel")}</Text>
        </Button>
        <Button testID="feedback-confirm-submit" disabled={!ready()} onPress={submit} style={{ height: 32, paddingHorizontal: SPACE["4"], borderRadius: RADIUS.md, backgroundColor: accent(), opacity: ready() ? 1 : 0.5, justifyContent: "center" }}>
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", activeTheme().tokens.accentFg) }}>{tr("issueAgent.confirm.submit")}</Text>
        </Button>
      </View>
    </TeamDialogShell>
  );
}
