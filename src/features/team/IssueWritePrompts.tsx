/**
 * [INPUT]:  `issueWritePrompt` from `issueWriteGuard`, and the handoff preview of the Control Plane.
 * [OUTPUT]: `IssueWritePromptHost` — the dialogs asked before an issue write: start a run or only
 *           assign / move, confirm a workflow handoff (and stop the previous assignee), and say who or
 *           what a blocked issue waits on; and the one that finds another issue. Closing a dialog cancels the write.
 * [POS]:    Mounted once in `TeamWorkspace` (`src/features/team/`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSelect } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { shownHere } from "../../state/frontWindow";
import {
  issueWritePrompt,
  mountIssueWritePromptHost,
  ownerUnblockValue,
  type IssueWritePrompt,
} from "../../state/issueWriteGuard";
import { spaceStatuses } from "../../state/teamSpaceSettingsStore";
import { getSpaceCatalog, resolveActorName } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { previewIssueWorkflowHandoff, type WorkflowHandoffPreview } from "../../transport/teamP2/issuesInboxApi";
import { IssueSearchList } from "./IssueSearchList";
import { DialogButton, DialogCheckRow, DialogTitle } from "./DialogControls";
import { resolveIssueStatusLabel } from "./issueActivityFormat";
import { TeamDialogShell } from "./TeamDialogShell";

type PromptOf<K extends IssueWritePrompt["kind"]> = Extract<IssueWritePrompt, { kind: K }>;

const MAX_BLOCKERS = 50;

export function IssueWritePromptHost() {
  cleanup(mountIssueWritePromptHost());
  const shown = shownHere(issueWritePrompt);
  // Keyed so that a new question never inherits what was typed into the previous one.
  const open = () => {
    const prompt = shown();
    return prompt ? [prompt] : [];
  };
  return (
    <Each of={open()} key={(prompt) => prompt}>
      {(prompt) => {
        const current = prompt();
        if (current.kind === "run") return <RunDialog prompt={current} />;
        if (current.kind === "handoff") return <HandoffDialog prompt={current} />;
        if (current.kind === "pick") return <PickDialog prompt={current} />;
        return <UnblockDialog prompt={current} />;
      }}
    </Each>
  );
}

const cardStyle = (width: number) => () => ({
  width,
  maxWidth: "92%",
  maxHeight: "84%",
  padding: SPACE["5"],
  gap: SPACE["3.5"],
});

function bodyText() {
  const tokens = activeTheme().tokens;
  return { fontSize: FONT["13"], lineHeight: 21, color: themeColor("text-secondary", tokens.textSecondary) };
}

function RunDialog(props: { prompt: PromptOf<"run"> }) {
  const { mode, agentName: name, count, resolve } = props.prompt;
  const promote = mode === "promote";
  const sentence = () =>
    promote
      ? trVars("team.issues.run.promote", { name })
      : count > 1
        ? trVars("team.issues.run.assignBatch", { name, count })
        : trVars("team.issues.run.assign", { name });
  return (
    <TeamDialogShell
      testID="team-run-confirm-dialog"
      escapeId="team-run-confirm-dialog"
      onClose={() => resolve(null)}
      onSubmitShortcut={() => resolve("start")}
      cardStyle={cardStyle(420)}
    >
      <DialogTitle text={tr(promote ? "team.issues.run.titlePromote" : "team.issues.run.titleAssign")} />
      <Text style={bodyText()}>{sentence()}</Text>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
        <DialogButton
          testID="team-run-confirm-suppress"
          label={tr(promote ? "team.issues.run.moveOnly" : "team.issues.run.assignOnly")}
          onPress={() => resolve("suppress")}
        />
        <DialogButton
          testID="team-run-confirm-start"
          primary
          label={tr(promote ? "team.issues.run.confirmPromote" : "team.issues.run.confirmAssign")}
          onPress={() => resolve("start")}
        />
      </View>
    </TeamDialogShell>
  );
}

function PickDialog(props: { prompt: PromptOf<"pick"> }) {
  const { title, excludeIds, unfinished, resolve } = props.prompt;
  return (
    <TeamDialogShell testID="team-issue-pick-dialog" escapeId="team-issue-pick-dialog" onClose={() => resolve(null)} cardStyle={() => ({ ...cardStyle(480)(), padding: SPACE["3"], gap: SPACE["2"] })}>
      <DialogTitle text={title} />
      <IssueSearchList testID="team-issue-pick" excludeIds={excludeIds} unfinished={unfinished} onPick={resolve} />
    </TeamDialogShell>
  );
}

function durationSince(iso: string | null): string {
  const minutes = iso ? Math.floor((Date.now() - Date.parse(iso)) / 60_000) : 0;
  if (!(minutes >= 1)) return tr("team.issues.handoff.underMinute");
  return minutes < 60
    ? trVars("team.issues.handoff.minutes", { count: minutes })
    : trVars("team.issues.handoff.hours", { count: Math.floor(minutes / 60) });
}

function HandoffDialog(props: { prompt: PromptOf<"handoff"> }) {
  const { issue, toStatus, resolve } = props.prompt;
  const tokens = () => activeTheme().tokens;
  const preview = signal<WorkflowHandoffPreview | null>(null);
  const creds = credentials();
  const failed = signal(!creds);
  const stop = signal(true);
  const briefOpen = signal(false);
  let live = true;
  cleanup(() => {
    live = false;
  });

  if (creds) {
    void previewIssueWorkflowHandoff(creds, issue.id, toStatus, refreshCurrentCredentials)
      .then((res) => {
        if (!live) return;
        // The server knows better than the cached workflow: no handoff means a plain status change.
        if (!res.handoff) resolve({ stopPreviousRuns: false });
        else preview.set(res);
      })
      .catch((err) => {
        reportSilentError("team.issue.handoffPreview", err);
        if (live) failed.set(true);
      });
  }

  const status = () => {
    const match = spaceStatuses().find((s) => s.key === toStatus);
    return resolveIssueStatusLabel(toStatus, match?.name ?? toStatus, spaceStatuses());
  };
  const nameOf = (type?: string | null, id?: string | null) =>
    id ? resolveActorName(issue.space_id, type as "member" | "employee" | "squad" | undefined, id) : "";
  const handler = () => nameOf(preview()?.handler_type, preview()?.handler_id);
  const previous = () => nameOf(preview()?.previous_assignee_type, preview()?.previous_assignee_id);
  const sameHandler = () => {
    const p = preview();
    return Boolean(p && p.previous_assignee_id === p.handler_id && p.previous_assignee_type === p.handler_type);
  };
  const runs = () => (sameHandler() ? [] : (preview()?.previous_runs ?? []));
  const started = () => runs().some((r) => r.status === "running" || r.status === "dispatched");
  const oldestStart = () =>
    runs().reduce<string | null>((o, r) => (r.started_at && (!o || r.started_at < o) ? r.started_at : o), null);
  const sentence = () => {
    if (sameHandler()) return trVars("team.issues.handoff.sameHandlerRun", { to: handler() });
    return trVars(preview()?.handler_type === "member" ? "team.issues.handoff.reassign" : "team.issues.handoff.reassignRun", {
      from: previous() || tr("team.issues.handoff.unassigned"),
      to: handler(),
    });
  };
  const confirm = () => {
    if (preview()) resolve({ stopPreviousRuns: stop() && runs().length > 0 });
  };

  return (
    <TeamDialogShell
      testID="team-handoff-dialog"
      escapeId="team-handoff-dialog"
      onClose={() => resolve(null)}
      onSubmitShortcut={confirm}
      cardStyle={cardStyle(560)}
    >
      <DialogTitle text={trVars("team.issues.handoff.title", { issue: issue.identifier, status: status() })} />
      <If
        when={Boolean(preview())}
        else={
          <Text
            testID="team-handoff-state"
            style={{ ...bodyText(), ...(failed() ? { color: themeColor("error-fg", tokens().destructive) } : {}) }}
          >
            {failed() ? tr("team.issues.handoff.error") : tr("team.issues.handoff.loading")}
          </Text>
        }
      >
        <Scroll style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ gap: SPACE["3"] }}>
          <Text style={bodyText()}>{sentence()}</Text>
          <If when={runs().length > 0}>
            <View
              style={{
                gap: SPACE["1.5"],
                padding: SPACE["3"],
                borderRadius: RADIUS.lg,
                backgroundColor: themeColor("warning-bg-soft", tokens().surfaceCard),
              }}
            >
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
                {started()
                  ? trVars("team.issues.handoff.runningTitle", { name: previous(), duration: durationSince(oldestStart()) })
                  : trVars("team.issues.handoff.queuedTitle", { name: previous() })}
              </Text>
              <DialogCheckRow
                testID="team-handoff-stop-runs"
                label={trVars(started() ? "team.issues.handoff.stopLabel" : "team.issues.handoff.cancelQueuedLabel", { name: previous() })}
                checked={stop()}
                onToggle={() => stop.set(!stop())}
              />
              <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                {started() ? tr("team.issues.handoff.stopHint") : trVars("team.issues.handoff.queuedHint", { name: previous() })}
              </Text>
            </View>
          </If>
          <If when={Boolean(preview()?.brief)}>
            <Button
              testID="team-handoff-brief-toggle"
              onPress={() => briefOpen.set(!briefOpen())}
              style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: SPACE["1"] }}
            >
              <Icon name={briefOpen() ? "chevron-down" : "chevron-right"} size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {trVars("team.issues.handoff.briefToggle", { name: handler() })}
              </Text>
            </Button>
            <If when={briefOpen()}>
              <View style={{ padding: SPACE["3"], borderRadius: RADIUS.lg, backgroundColor: themeColor("surface-hover-soft", tokens().surfaceCard) }}>
                <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {preview()!.brief!}
                </Text>
              </View>
            </If>
          </If>
        </Scroll>
      </If>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
        <DialogButton testID="team-handoff-cancel" label={tr("common.cancel")} onPress={() => resolve(null)} />
        <DialogButton
          testID="team-handoff-confirm"
          primary
          disabled={!preview()}
          label={trVars("team.issues.handoff.confirm", { status: status() })}
          onPress={confirm}
        />
      </View>
    </TeamDialogShell>
  );
}

function UnblockDialog(props: { prompt: PromptOf<"unblock"> }) {
  const { issue, resolve } = props.prompt;
  const tokens = () => activeTheme().tokens;
  const mode = signal<"owner" | "issues">("owner");
  const owner = signal("");
  const askDraft = signal("");
  const blockers = signal<Array<{ id: string; identifier: string }>>([]);

  const ownerOptions = () => {
    const catalog = getSpaceCatalog(issue.space_id);
    return [
      ...Object.values(catalog.members).map((m) => ({ value: `member:${m.id}`, label: m.display_name || m.name })),
      ...Object.values(catalog.employees)
        .filter((e) => !(e as { archived_at?: string | null }).archived_at)
        .map((e) => ({ value: `employee:${e.id}`, label: e.display_name || e.name, description: tr("team.mention.employee") })),
    ];
  };
  const value = () => {
    if (mode() === "issues") {
      return blockers().length > 0 ? { issue_ids: blockers().map((b) => b.id) } : null;
    }
    const [type = "", ...rest] = owner().split(":");
    return ownerUnblockValue(type, rest.join(":"), askDraft());
  };
  const partial = () => mode() === "owner" && !value() && Boolean(owner() || askDraft().trim());
  const save = () => {
    const unblock = value();
    if (unblock) resolve({ unblock });
  };
  const inputStyle = () => ({
    paddingHorizontal: SPACE["2.5"],
    paddingVertical: SPACE["1.5"],
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: themeColor("chat-input-border", tokens().chatInputBorder),
    backgroundColor: themeColor("chat-input-bg", tokens().chatInputBg),
    fontSize: FONT["13"],
    color: themeColor("text-primary", tokens().textPrimary),
  });
  const fieldLabel = (text: string) => (
    <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>{text}</Text>
  );

  return (
    <TeamDialogShell
      testID="team-unblock-dialog"
      escapeId="team-unblock-dialog"
      onClose={() => resolve(null)}
      onSubmitShortcut={save}
      cardStyle={cardStyle(480)}
    >
      <DialogTitle text={trVars("team.issues.unblock.title", { id: issue.identifier })} />
      <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
        {(["owner", "issues"] as const).map((id) => (
          <Button
            testID={`team-unblock-mode-${id}`}
            accessibilityState={{ selected: mode() === id }}
            onPress={() => mode.set(id)}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.md,
              justifyContent: "center",
              backgroundColor: mode() === id ? themeColor("surface-chip", tokens().surfaceChip) : "transparent",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr(id === "owner" ? "team.issues.unblock.who" : "team.issues.unblock.addDependency")}
            </Text>
          </Button>
        ))}
      </View>
      <If
        when={mode() === "owner"}
        else={
          <View style={{ gap: SPACE["2"], flexShrink: 1, minHeight: 0 }}>
            <If when={blockers().length > 0}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"] }}>
                <Each of={blockers()} key={(b) => b.id}>
                  {(b) => (
                    <Button
                      testID={`team-unblock-picked-${b().id}`}
                      accessibilityLabel={trVars("team.issues.unblock.remove", { id: b().identifier })}
                      onPress={() => blockers.set(blockers().filter((x) => x.id !== b().id))}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE["1"],
                        paddingHorizontal: SPACE["2"],
                        paddingVertical: 3,
                        borderRadius: RADIUS.full,
                        backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
                      }}
                    >
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>{b().identifier}</Text>
                      <Icon name="x" size={11} color={themeColor("text-tertiary", tokens().textTertiary)} />
                    </Button>
                  )}
                </Each>
              </View>
            </If>
            <If when={blockers().length < MAX_BLOCKERS}>
              <IssueSearchList
                testID="team-unblock-issue"
                excludeIds={[issue.id, ...blockers().map((b) => b.id)]}
                unfinished
                onPick={(it) => blockers.set([...blockers(), { id: it.id, identifier: it.identifier }])}
              />
            </If>
          </View>
        }
      >
        <View style={{ gap: SPACE["2"] }}>
          {fieldLabel(tr("team.issues.unblock.who"))}
          <AppSelect
            testID="team-unblock-owner-select"
            value={owner()}
            placeholder={tr("team.issues.unblock.whoPlaceholder")}
            minWidth={240}
            options={ownerOptions()}
            onChange={(next) => owner.set(next)}
          />
          {fieldLabel(tr("team.issues.unblock.ask"))}
          <Input
            autoCorrect={false}
            testID="team-unblock-ask-input"
            multiline
            value={askDraft()}
            placeholder={tr("team.issues.unblock.askPlaceholder")}
            onChange={({ value: next }) => askDraft.set(next)}
            style={{ ...inputStyle(), minHeight: 72 }}
          />
          <If when={partial()}>
            <Text testID="team-unblock-partial" style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
              {tr("team.issues.unblock.partial")}
            </Text>
          </If>
        </View>
      </If>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
        <DialogButton testID="team-unblock-skip" label={tr("team.issues.unblock.skip")} onPress={() => resolve({ unblock: null })} />
        <DialogButton testID="team-unblock-save" primary disabled={!value()} label={tr("team.issues.unblock.confirm")} onPress={save} />
      </View>
    </TeamDialogShell>
  );
}
