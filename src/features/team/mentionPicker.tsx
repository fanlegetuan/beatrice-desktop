/**
 * [INPUT]:  What is typed at the caret of an editor for comments (`commentEditors.tsx`).
 * [OUTPUT]: `createMentionPicker`: after an `@` a list of the people, digital employees and squads, projects and issues that fit; the arrows go
 *           through it, Return or Tab takes one, Escape closes it. `mentionOptions` finds them.
 * [POS]:    `src/features/team/`, for the comment box and `RichTextField.tsx`. Upstream: `issues/detail/useMentionPicker.tsx`.
 */
import { Scroll, Text, View, computed, effect, keymap, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../../components/Icon";
import { tr } from "../../i18n";
import { spaceIssues, spaceProjects } from "../../state/teamStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import type { TeamIssueSummary } from "../../transport/types";
import { matchesText } from "../../utils/pinyin";
import { paint } from "../settings/SettingsKit";
import type { CommentEditor } from "./commentEditors";
import { TeamAvatarBadge } from "./TeamNavBits";
import { buildLiveTeamMentionCandidates, filterTeamMentionCandidates } from "./TeamMentionPalette";
import { IssueStatusSvgIcon } from "./issueBoardStyleHelpers";
import { mentionMarkdown, mentionQueryAt, type TeamMentionKind } from "./issueDetailModel";

export interface MentionOption {
  kind: TeamMentionKind;
  id: string;
  label: string;
  hint: string;
  issue?: TeamIssueSummary;
}

const PEOPLE = 8;
const THINGS = 4;
const isOver = (issue: TeamIssueSummary): boolean => issue.status_category === "done" || issue.status_category === "closed";

export function mentionOptions(query: string, issueId?: string): MentionOption[] {
  const wanted = query.trim().toLowerCase();
  const people = filterTeamMentionCandidates(buildLiveTeamMentionCandidates(), query, PEOPLE).map((one): MentionOption => ({ kind: one.kind, id: one.id, label: one.handle, hint: one.label === one.handle ? "" : one.label }));
  if (!wanted) return people;
  const projects = spaceProjects()
    .filter((project) => !project.archived_at && matchesText(project.name, wanted))
    .slice(0, 2)
    .map((project): MentionOption => ({ kind: "project", id: project.id, label: project.name, hint: tr("teamIssues.mention.kind.project") }));
  const issues = spaceIssues()
    .filter((issue) => issue.id !== issueId && (issue.identifier.toLowerCase().includes(wanted) || matchesText(issue.title, wanted)))
    .sort((a, b) => Number(isOver(a)) - Number(isOver(b)) || Number(b.identifier.toLowerCase() === wanted) - Number(a.identifier.toLowerCase() === wanted) || Date.parse(b.updated_at ?? "") - Date.parse(a.updated_at ?? "") || 0)
    .slice(0, THINGS - projects.length)
    .map((issue): MentionOption => ({ kind: "issue", id: issue.id, label: issue.identifier, hint: issue.title, issue }));
  return [...people, ...projects, ...issues];
}

const SIGNS: Partial<Record<TeamMentionKind, IconName>> = { all: "users", project: "folder-kanban" };

export function createMentionPicker(props: { editor: CommentEditor; testID: () => string; focused: () => boolean; issueId?: () => string; onChange?: () => void }) {
  const query = signal<string | null>(null);
  const at = signal(0);
  const options = computed(() => (query() === null ? [] : mentionOptions(query()!, props.issueId?.())));
  const open = (): boolean => options().length > 0;

  function close(): void {
    if (query() !== null) query.set(null);
  }
  /** Tell it of each change of the text or the caret. */
  function look(): void {
    const before = props.editor.before();
    const found = before === null ? null : mentionQueryAt(before, before.length);
    if ((found?.[1] ?? null) === query()) return;
    query.set(found?.[1] ?? null);
    at.set(0);
  }
  function take(option: MentionOption): void {
    const typed = /@[^\s@\]]*$/.exec(props.editor.before() ?? "")?.[0] ?? "";
    close();
    props.editor.replaceBefore(typed.length, `${mentionMarkdown(option.kind, option.id, option.label)} `);
    props.onChange?.();
  }

  effect(() => {
    if (!open() || !props.focused()) return;
    const over = { when: "always", overFocused: true } as const;
    const unless = (run: () => void) => () => void (props.editor.composing || run());
    const step = (by: number) => unless(() => at.set((at() + by + options().length) % options().length));
    const choose = unless(() => {
      const option = options()[Math.min(at(), options().length - 1)];
      if (option) take(option);
    });
    const bound = [keymap.bind("up", step(-1), over), keymap.bind("down", step(1), over), keymap.bind("enter", choose, over), keymap.bind("tab", choose, over), keymap.bind("escape", unless(close), over)];
    return () => bound.forEach((off) => off());
  });

  const popup = (): JSX.Element => (
    <If when={open()}>
      <View testID={`${props.testID()}-palette`} style={{ padding: SPACE["1"], borderRadius: RADIUS.lg, borderWidth: 1, borderColor: paint.border(), backgroundColor: paint.elevated(), boxShadow: themeShadow("menu") }}>
        <Scroll style={{ maxHeight: 240 }}>
          <Each of={options()} key={(option) => `${option.kind}:${option.id}`}>
            {(option, index) => (
              <Button
                testID={`${props.testID()}-item-${option().id}`}
                onPress={() => take(option())}
                hoverStyle={{ backgroundColor: paint.hover() }}
                style={{ minHeight: 28, flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["2"], paddingVertical: 3, borderRadius: RADIUS.md, backgroundColor: index() === at() ? paint.hover() : "transparent" }}
              >
                <If when={option().issue} else={
                  <If when={SIGNS[option().kind]} else={<TeamAvatarBadge name={option().hint || option().label} id={option().id} kind={option().kind as "member"} size="sm" />}>
                    {(sign) => <Icon name={sign()} size={14} color={paint.secondary()} />}
                  </If>
                }>
                  {(issue) => <IssueStatusSvgIcon statusKey={issue().status_key} statusCategory={issue().status_category} size={14} />}
                </If>
                <Text style={{ flexShrink: 0, maxWidth: 220, fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{option().label}</Text>
                <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.xs, color: paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{option().hint}</Text>
              </Button>
            )}
          </Each>
        </Scroll>
      </View>
    </If>
  );
  return { look, close, open, popup };
}
