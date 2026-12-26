/**
 * [INPUT]:  An issue, and a count that goes up when its title is to be changed (「Rename」 in its menu).
 * [OUTPUT]: `IssueTitleField`: its title, to be written in where it stands. It is saved on Return and as the field is left, also with the page;
 *           an empty one is not. If someone else changed it meanwhile, the user chooses.
 * [POS]:    `src/features/team/`, in `IssueDetailHeaderAndEditor.tsx`. Make a new one for another issue: it saves to the one it was made for.
 *           Upstream: `IssueTitleField` in `pages/IssueDetailPage.tsx`.
 */
import { View, cleanup, effect, linkedSignal, signal, untracked, type InputRef, type JSX, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { saveIssueText } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { SPACE, WEIGHT } from "../../theme/scale";
import type { TeamIssueDetail } from "../../transport/types";
import { messageOf } from "../../utils/errors";
import { paint } from "../settings/SettingsKit";
import { HighlightedInlineText, RevisionConflictCompare } from "./IssueHeaderOverlays";

export function IssueTitleField(props: { issue: TeamIssueDetail; renames: number; findQuery?: string }): JSX.Element {
  const id = untracked(() => props.issue.id);
  let textInit = false;
  const text: Signal<string> = linkedSignal<string>((): string => {
    const title = props.issue.title;
    if (!textInit) {
      textInit = true;
      return title;
    }
    return base === null && untracked(conflict) === null ? title : untracked(text);
  });
  /** Ours and theirs, where both changed it. */
  const conflict = signal<{ mine: string; theirs: string } | null>(null);
  const focusedSig = signal(false);
  /** User explicitly entered edit mode while Find-in-Page highlights the title. */
  const editingForFind = signal(false);
  /** The title when the change began; `null` while there is none. */
  let base: string | null = null;
  let gone = false;
  let sending: string | null = null;
  let input: InputRef | null = null;

  const showHighlight = (): boolean => {
    const q = (props.findQuery ?? "").trim();
    return Boolean(q) && !focusedSig() && !editingForFind() && conflict() === null && text().toLowerCase().includes(q.toLowerCase());
  };

  async function save(mine: string, from: string): Promise<void> {
    if (sending === mine) return;
    sending = mine;
    try {
      const done = await saveIssueText(id, "title", mine, from);
      if (done?.conflict) {
        if (gone) showToast({ title: tr("team.detail.saveFailed"), tone: "error" });
        conflict.set({ mine, theirs: done.issue.title });
        return;
      }
      conflict.set(null);
      // Someone who went on writing goes on from what is saved now.
      const isFocused = untracked(focusedSig);
      base = isFocused ? mine : null;
      if (!isFocused) text.set(done?.issue.title ?? mine);
    } catch (err) {
      reportSilentError("team.issueDetail.saveTitle", err);
      showToast({ title: `${tr("team.detail.saveFailed")}: ${messageOf(err)}`, tone: "error" });
    } finally {
      sending = null;
    }
  }
  function leave(): void {
    const open = untracked(conflict);
    const now = untracked(() => props.issue.title);
    const from = base ?? now;
    const mine = untracked(text).trim();
    if (mine && (mine !== from || open)) return void save(mine, from);
    if (!open) base = null;
    text.set(open ? open.mine : now);
  }

  let renames = untracked(() => props.renames);
  effect(() => {
    if (props.renames === renames) return;
    renames = props.renames;
    // Once the menu it was chosen in is gone.
    setTimeout(() => {
      if (untracked(showHighlight)) {
        editingForFind.set(true);
        setTimeout(() => {
          input?.focus();
          input?.setSelection(0, untracked(text).length);
        }, 0);
      } else {
        input?.focus();
        input?.setSelection(0, untracked(text).length);
      }
    }, 0);
  });
  cleanup(() => {
    gone = true;
    if (untracked(focusedSig) && untracked(conflict) === null) leave();
  });

  const titleTextStyle = () => ({
    fontSize: 21,
    lineHeight: 29,
    fontWeight: WEIGHT.semibold,
    color: paint.primary(),
  });

  return (
    <View style={{ gap: SPACE["2"] }}>
      <If
        when={!showHighlight()}
        else={
          <Button
            testID="team-issue-title-highlighted"
            accessibilityLabel={tr("teamIssues.field.title")}
            onPress={() => {
              editingForFind.set(true);
              setTimeout(() => input?.focus(), 0);
            }}
            style={{ alignSelf: "flex-start", maxWidth: "100%", alignItems: "flex-start", justifyContent: "flex-start", padding: 0, cursor: "text" }}
          >
            <HighlightedInlineText text={text()} query={props.findQuery} style={titleTextStyle()} />
          </Button>
        }
      >
        <Input
          autoCorrect={false}
          ref={(node) => {
            input = node;
          }}
          testID="team-issue-title-input"
          accessibilityLabel={tr("teamIssues.field.title")}
          multiline
          submitBehavior="blurAndSubmit"
          value={text()}
          // One line, however it is wrapped.
          onChange={({ value }) => text.set(value.replace(/\r?\n/g, " "))}
          onFocus={() => {
            focusedSig.set(true);
            base ??= untracked(() => props.issue.title);
          }}
          onBlur={() => {
            focusedSig.set(false);
            editingForFind.set(false);
            if (!gone) leave();
          }}
          style={{ width: "100%", ...titleTextStyle(), padding: 0, borderWidth: 0, backgroundColor: "transparent" }}
        />
      </If>
      <If when={conflict()}>
        {(both) => (
          <RevisionConflictCompare
            field="title"
            serverValue={both().theirs}
            localValue={both().mine}
            onUseServer={() => {
              base = null;
              text.set(both().theirs);
              conflict.set(null);
            }}
            onKeepLocal={() => void save(both().mine, both().theirs)}
          />
        )}
      </If>
    </View>
  );
}
