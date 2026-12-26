/**
 * [INPUT]:  A skill being learned (`state/learnStore.ts`), by the id its card names.
 * [OUTPUT]: The card in the conversation where it was asked for and in the task where it is written; and the dialog in which the user
 *           sees every file before anything is installed.
 * [POS]:    `src/features/solo/`, for `components/chat/SystemCard.tsx`. Upstream: `features/learn/{LearnStatusCard,LearnReviewPanel}.tsx`.
 */
import { Scroll, Text, View, effect, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../Icon";
import { showToast } from "../ui";
import { tr, trCount, trVars } from "../../i18n";
import { applySkill, cancelLearning, discardSkill, reviewSkill, type SkillReview } from "../../state/app/learning";
import { selectSoloSession } from "../../state/app/workspaceActions";
import { reportSilentError } from "../../state/diagnosticsStore";
import { learnRuns, type LearnRun } from "../../state/learnStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { messageOf } from "../../utils/errors";
import { SkillFileDiff } from "./SkillFileDiff";
import { TeamDialogShell } from "../ui/TeamDialogShell";

const TITLES = {
  collecting: "learn.card.collecting",
  distilling: "learn.card.distilling",
  "awaiting-review": "learn.card.awaitingReview",
  applied: "learn.card.applied",
  discarded: "learn.card.discarded",
  failed: "learn.card.failed",
  cancelled: "learn.card.cancelled",
} as const satisfies Record<LearnRun["status"], string>;

const ink = () => themeColor("text-primary", activeTheme().tokens.textPrimary);
const soft = () => themeColor("text-secondary", activeTheme().tokens.textSecondary);
const line = () => themeColor("border-default", activeTheme().tokens.borderDefault);

function QuietButton(props: { label: string; onPress: () => void; icon?: "arrow-right"; disabled?: boolean }): JSX.Element {
  return (
    <Button
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: themeColor("surface-hover", activeTheme().tokens.surfaceHover) }}
      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"], borderRadius: RADIUS.sm, paddingHorizontal: SPACE["2"], paddingVertical: SPACE["0.5"], opacity: props.disabled ? 0.5 : 1 }}
    >
      <Text style={{ fontSize: FONT.xs, color: soft() }}>{props.label}</Text>
      <If when={props.icon}>
        <Icon name="arrow-right" size={12} color={soft()} />
      </If>
    </Button>
  );
}

function MainButton(props: { label: string; onPress: () => void; disabled?: boolean; testID?: string }): JSX.Element {
  return (
    <Button
      testID={props.testID}
      disabled={props.disabled}
      onPress={props.onPress}
      style={{ borderRadius: RADIUS.md, paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["1"], backgroundColor: activeTheme().tokens.accentBg, opacity: props.disabled ? 0.5 : 1 }}
    >
      <Text style={{ fontSize: FONT.xs, color: activeTheme().tokens.accentFg }}>{props.label}</Text>
    </Button>
  );
}

export function LearnCard(props: { runId: string; sessionId?: string; testID?: string }): JSX.Element {
  const run = () => learnRuns().find((entry) => entry.id === props.runId);
  const reviewing = signal(false);
  const running = () => run()?.status === "collecting" || run()?.status === "distilling";
  const elsewhere = () => Boolean(run()?.sessionId) && run()?.sessionId !== props.sessionId;
  const about = () => (run()?.status === "awaiting-review" && !elsewhere() ? tr("learn.card.continueHint") : run()?.input || tr("learn.card.fromConversation"));
  return (
    <If when={run()}>
      {(current) => (
        <View
          testID={props.testID ?? "solo-system-card-learn"}
          style={{ marginVertical: SPACE["2"], width: "100%", borderRadius: RADIUS.lg, borderWidth: 1, borderColor: line(), backgroundColor: themeColor("surface-chip", activeTheme().tokens.surfaceCard), paddingHorizontal: SPACE["3.5"], paddingVertical: SPACE["3"], gap: SPACE["1"] }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
            <Icon name={running() ? "loader-circle" : "book-open"} size={15} color={soft()} />
            <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: ink(), numberOfLines: 1, textOverflow: "ellipsis" }}>{trVars(TITLES[current().status], { name: current().skillName ?? "" })}</Text>
            <If when={running()}>
              <QuietButton label={tr("learn.card.cancel")} onPress={() => cancelLearning(props.runId)} />
            </If>
            <If when={elsewhere()}>
              <QuietButton label={tr("learn.card.openSession")} icon="arrow-right" onPress={() => selectSoloSession(current().sessionId!)} />
            </If>
            <If when={current().status === "awaiting-review"}>
              <MainButton testID="learn-card-review" label={tr("learn.card.review")} onPress={() => reviewing.set(true)} />
            </If>
          </View>
          <Text style={{ paddingLeft: 23, fontSize: FONT.xs, color: soft(), numberOfLines: 1, textOverflow: "ellipsis" }}>{about()}</Text>
          <If when={Boolean(current().error) && (current().status === "failed" || current().status === "awaiting-review")}>
            <Text style={{ paddingLeft: 23, fontSize: FONT.xs, color: themeColor("error-fg", activeTheme().tokens.destructive) }}>{current().error!}</Text>
          </If>
          <If when={reviewing()}>
            <SkillReviewDialog run={current()} onClose={() => reviewing.set(false)} />
          </If>
        </View>
      )}
    </If>
  );
}

function Notice(props: { text: string }): JSX.Element {
  return (
    <View style={{ borderRadius: RADIUS.md, backgroundColor: themeColor("warning-bg-soft", activeTheme().tokens.surfaceCard), paddingHorizontal: SPACE["3"], paddingVertical: SPACE["2"] }}>
      <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: soft() }}>{props.text}</Text>
    </View>
  );
}

function SkillReviewDialog(props: { run: LearnRun; onClose: () => void }): JSX.Element {
  const seen = signal<SkillReview | null>(null);
  const failure = signal("");
  const acting = signal<"apply" | "discard" | null>(null);
  // A message in the task may change the skill while it is looked at.
  effect(() => {
    const { id } = props.run;
    void props.run.proposalKey;
    let current = true;
    seen.set(null);
    failure.set("");
    reviewSkill(id).then(
      (review) => current && seen.set(review),
      (err: unknown) => current && failure.set(messageOf(err)),
    );
    return () => {
      current = false;
    };
  });
  const apply = async (): Promise<void> => {
    const review = seen();
    if (!review) return;
    acting.set("apply");
    try {
      const name = await applySkill(props.run.id, review);
      showToast({ title: trVars("learn.review.appliedToast", { name }), tone: "success" });
      props.onClose();
    } catch (err) {
      reportSilentError("learn.apply", err);
      showToast({ title: tr("learn.review.applyFailed"), description: messageOf(err), tone: "error" });
      acting.set(null);
    }
  };
  const discard = (): void => {
    discardSkill(props.run.id);
    showToast({ title: tr("learn.review.discardedToast"), tone: "success" });
    props.onClose();
  };
  return (
    <TeamDialogShell testID="learn-review" escapeId="learn-review" onClose={props.onClose} cardStyle={() => ({ width: 760, maxWidth: "94%", maxHeight: "84%" })}>
      <View style={{ flexShrink: 1, minHeight: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], borderBottomWidth: 1, borderColor: line() }}>
          <Text style={{ flex: 1, minWidth: 0, fontSize: FONT["15"], fontWeight: WEIGHT.semibold, color: ink() }}>{trVars("learn.review.title", { name: props.run.skillName ?? "" })}</Text>
          <Text style={{ fontSize: FONT.xs, color: soft() }}>{seen() ? trCount("skillhub.diffPanel.filesCount", seen()!.changes.length).replace(/[\s·]+$/, "") : ""}</Text>
        </View>
        <Scroll style={{ flexShrink: 1, minHeight: 160, maxHeight: 560 }}>
          <View style={{ gap: SPACE["3"], padding: SPACE["4"] }}>
            <If when={(props.run.warnings?.length ?? 0) > 0}>
              <Notice text={trVars("learn.review.redactionWarning", { categories: (props.run.warnings ?? []).join(", ") })} />
            </If>
            <If when={seen()?.replaces}>
              <Notice text={tr("learn.review.overwriteWarning")} />
            </If>
            <If when={failure()}>
              <Text style={{ fontSize: FONT.sm, color: soft() }}>{`${tr("learn.review.errorTitle")}\n${failure()}`}</Text>
            </If>
            <If when={!seen() && !failure()}>
              <Text style={{ fontSize: FONT.sm, color: soft() }}>{tr("skillhub.diffPanel.loading")}</Text>
            </If>
            <Each of={seen()?.changes ?? []} key={(change) => change.path}>
              {(change) => <SkillFileDiff file={change()} />}
            </Each>
          </View>
        </Scroll>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], borderTopWidth: 1, borderColor: line() }}>
          <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: soft() }}>{tr("learn.review.reviseHint")}</Text>
          <QuietButton label={tr("learn.review.discard")} disabled={acting() !== null} onPress={discard} />
          <MainButton testID="learn-review-apply" label={tr(acting() === "apply" ? "learn.review.applying" : "learn.review.apply")} disabled={acting() !== null || !seen()} onPress={() => void apply()} />
        </View>
      </View>
    </TeamDialogShell>
  );
}
