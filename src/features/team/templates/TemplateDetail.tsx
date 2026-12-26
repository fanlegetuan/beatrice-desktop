/**
 * [INPUT]:  A template of the company.
 * [OUTPUT]: Its row in the library, and everything it holds: digital employees, squads, skills, workflows and the rest.
 * [POS]:    `src/features/team/templates/`. Upstream: `templates/TemplateDetail.tsx`.
 */
import { Text, View, effect, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { tr, trCount, trVars } from "../../../i18n";
import { readTemplate, type TemplateDetail as Detail } from "../../../state/teamTemplatesStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import type { TeamTemplateItem } from "../../../transport/types";
import { Card, Chip, FullDivider, Hint, Notice, paint } from "../../settings/SettingsKit";
import { TeamAvatarBadge } from "../TeamNavBits";
import { formatHumanCron } from "../orgPagesModel";
import { ColorDot, forSpace } from "../space-settings/parts";
import { localizedStatusName } from "../statusNames";
import { templateCounts, type TemplateActor, type TemplateContent, type TemplateKind } from "../teamTemplatesModel";

const LIST = "、";

/** "5 digital employees · 3 skills" */
export const countLine = (template: TeamTemplateItem): string =>
  templateCounts(template)
    .map(({ kind, count }) => trCount(`teamTemplates.count.${kind}`, count))
    .join(" · ");

export const installCount = (template: TeamTemplateItem): string => trCount("teamTemplates.card.installs", template.install_count ?? 0);

export function TemplateIcon(props: { size?: number }): JSX.Element {
  const size = () => props.size ?? 36;
  return (
    <View style={{ width: size(), height: size(), flexShrink: 0, borderRadius: 10, backgroundColor: paint.chip(), alignItems: "center", justifyContent: "center" }}>
      <Icon name="layout-template" size={Math.round(size() * 0.45)} color={paint.secondary()} />
    </View>
  );
}

export function TemplateRow(props: { template: TeamTemplateItem; open: boolean; onPress: () => void }): JSX.Element {
  const line = (text: string) => <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: paint.tertiary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{text}</Text>;
  return (
    <Button
      testID={`team-template-row-${props.template.id}`}
      accessibilityLabel={props.template.name}
      accessibilityState={{ selected: props.open }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: paint.hover() }}
      style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"], paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["2"], borderRadius: RADIUS.lg, backgroundColor: props.open ? paint.chip() : "transparent" }}
    >
      <TemplateIcon />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{props.template.name}</Text>
        {line(props.template.description || countLine(props.template))}
      </View>
      <View style={{ flexShrink: 0, maxWidth: "45%", alignItems: "flex-end" }}>
        {line(countLine(props.template))}
        <If when={props.template.source_space_name}>{(name) => line(trVars("teamTemplates.card.from", { name: name() }))}</If>
      </View>
    </Button>
  );
}

function Item(props: { icon: JSX.Element; title: string; desc?: string; badge?: string; children?: JSX.Element }): JSX.Element {
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"], paddingHorizontal: SPACE["3.5"], paddingVertical: SPACE["3"] }}>
      <View style={{ width: 32, height: 32, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>{props.icon}</View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["2"] }}>
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.primary() }}>{props.title}</Text>
          <If when={props.badge}>{(text) => <Chip text={text()} color={paint.warning()} />}</If>
        </View>
        <If when={props.desc}>{(text) => <Hint text={text()} />}</If>
        {props.children}
      </View>
    </View>
  );
}

function Instructions(props: { text: string }): JSX.Element {
  const open = signal(false);
  return (
    <View style={{ gap: 6, alignItems: "flex-start" }}>
      <Button accessibilityState={{ expanded: open() }} onPress={() => open.set(!open())}>
        <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr(`teamTemplates.detail.${open() ? "hideInstructions" : "showInstructions"}`)}</Text>
      </Button>
      <If when={open()}>
        <View style={{ width: "100%", paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["2"], borderRadius: RADIUS.md, backgroundColor: paint.chip() }}>
          <Hint text={props.text} />
        </View>
      </If>
    </View>
  );
}

function Contents(props: { content: TemplateContent }): JSX.Element {
  const { content } = props;
  const employees = content.employees ?? [];
  const employee = (key: string | null | undefined) => employees.find((other) => other.key === key);
  const names = (list: ReadonlyArray<{ name: string } | undefined>) => list.flatMap((entry) => (entry ? [entry.name] : [])).join(LIST);
  const skillNames = (keys: readonly string[] | undefined) => (keys ?? []).flatMap((key) => content.skills?.find((skill) => skill.key === key)?.name ?? []);
  const actor = (ref: TemplateActor | undefined) => (ref?.type === "squad" ? content.squads?.find((squad) => squad.key === ref.key)?.name : employee(ref?.key)?.name);
  const steps = (key: string | null | undefined) =>
    (content.workflows?.find((workflow) => workflow.key === key)?.steps ?? []).map((step) => step.status?.name ?? localizedStatusName(undefined, step.status_key)).join(" → ");
  const meta = (parts: ReadonlyArray<string | undefined | false>) => {
    const text = parts.filter(Boolean).join(" · ");
    return text ? <Hint text={text} color={paint.tertiary()} /> : undefined;
  };
  const icon = () => <TemplateIcon size={28} />;
  const plain = (rows: ReadonlyArray<{ name: string }> | undefined) => (rows ?? []).map((row) => <Item icon={icon()} title={row.name} />);

  const sections: Array<{ kind: TemplateKind; rows: JSX.Element[] }> = [
    {
      kind: "employee",
      rows: employees.map((person) => (
        <Item icon={<TeamAvatarBadge name={person.name} avatar={person.avatar} kind="employee" size="lg" />} title={person.name} desc={person.description}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {skillNames(person.skill_keys).map((name) => (
              <Chip text={name} />
            ))}
            <If when={person.env_keys?.length}>
              <Chip text={trVars("teamTemplates.detail.fillEnv", { names: (person.env_keys ?? []).join(LIST) })} color={paint.warning()} />
            </If>
          </View>
          <If when={person.instructions}>{(text) => <Instructions text={text()} />}</If>
        </Item>
      )),
    },
    {
      kind: "squad",
      rows: (content.squads ?? []).map((squad) => {
        const leader = employee(squad.leader_key)?.name;
        const members = names((squad.members ?? []).map((member) => employee(member.employee_key)));
        return (
          <Item icon={<TeamAvatarBadge name={squad.name} avatar={squad.avatar} kind="squad" size="lg" />} title={squad.name} desc={squad.description}>
            {meta([leader && `${tr("teamTemplates.detail.leader")} ${leader}`, members && trVars("teamTemplates.detail.members", { names: members })])}
          </Item>
        );
      }),
    },
    {
      kind: "skill",
      rows: (content.skills ?? []).map((skill) => {
        const users = names(employees.filter((person) => person.skill_keys?.includes(skill.key)));
        const files = skill.files?.length ?? 0;
        return (
          <Item icon={icon()} title={skill.name} desc={skill.description}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1"] }}>
              {(skill.label_keys ?? []).flatMap((key) => {
                const label = content.skill_labels?.find((other) => other.key === key);
                return label ? [<Chip text={label.name} />] : [];
              })}
            </View>
            {meta([files > 0 && trCount("teamTemplates.detail.files", files), users && trVars("teamTemplates.detail.usedBy", { names: users })])}
          </Item>
        );
      }),
    },
    { kind: "skill_label", rows: (content.skill_labels ?? []).map((label) => <Item icon={<ColorDot color={label.color} />} title={label.name} desc={label.description} />) },
    {
      kind: "project",
      rows: (content.projects ?? []).map((project) => {
        const lead = employee(project.lead_key)?.name;
        const workflow = content.workflows?.find((other) => other.key === project.workflow_key)?.name;
        return (
          <Item icon={icon()} title={project.title} desc={project.description}>
            {meta([lead && `${tr("teamTemplates.detail.lead")} ${lead}`, workflow && trVars("teamTemplates.detail.workflow", { name: workflow })])}
            {meta([steps(project.workflow_key)])}
          </Item>
        );
      }),
    },
    {
      kind: "goal",
      rows: (content.goals ?? []).map((goal) => (
        <Item icon={icon()} title={goal.title} desc={goal.description}>
          {meta([actor(goal.owner) && `${tr("teamTemplates.detail.owner")} ${actor(goal.owner)}`])}
          <If when={goal.done_when}>{(text) => <Hint text={`${tr("teamGoals.section.done_when")}：${text()}`} />}</If>
        </Item>
      )),
    },
    // Workflows that belong to projects are shown with them.
    {
      kind: "workflow",
      rows: content.projects || content.goals ? [] : (content.workflows ?? []).map((workflow) => <Item icon={icon()} title={workflow.name} desc={workflow.description}>{meta([steps(workflow.key)])}</Item>),
    },
    {
      kind: "quick_action",
      rows: (content.quick_actions ?? []).map((action) => {
        const target = actor(action.target_key ? { type: action.target_type ?? "employee", key: action.target_key } : undefined);
        return (
          <Item icon={icon()} title={action.name} desc={action.description}>
            {meta([target && `${tr("teamTemplates.detail.assignee")} ${target}`])}
            <If when={action.prompt}>{(text) => <Hint text={text()} />}</If>
          </Item>
        );
      }),
    },
    { kind: "label", rows: plain(content.labels) },
    { kind: "view", rows: plain(content.views) },
    {
      kind: "autopilot",
      rows: (content.autopilots ?? []).map((autopilot) => {
        const target = actor(autopilot.assignee);
        const times = (autopilot.triggers ?? []).flatMap((trigger) => (trigger.cron_expression ? [formatHumanCron(trigger.cron_expression, trigger.timezone, { includeTimezone: true })] : []));
        return (
          <Item icon={icon()} title={autopilot.title} desc={autopilot.description} badge={tr("teamTemplates.detail.paused")}>
            {meta([times.join("；"), target && `${tr("teamTemplates.detail.assignee")} ${target}`])}
          </Item>
        );
      }),
    },
  ];
  return (
    <View style={{ gap: SPACE["5"] }}>
      {sections
        .filter((section) => section.rows.length > 0)
        .map((section) => (
          <View style={{ gap: SPACE["2"] }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"] }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.label() }}>{tr(`teamTemplates.kinds.${section.kind}`)}</Text>
              <Hint text={String(section.rows.length)} color={paint.tertiary()} />
            </View>
            <Card>
              {section.rows.map((row, index) => (
                <>
                  <If when={index > 0}>
                    <FullDivider />
                  </If>
                  {row}
                </>
              ))}
            </Card>
          </View>
        ))}
    </View>
  );
}

export function TemplateDetail(props: { template: TeamTemplateItem }): JSX.Element {
  const { template } = props;
  const detail = signal<Detail | "failed" | null>(null);
  const attempt = signal(0);
  effect(() => {
    attempt();
    let live = true;
    readTemplate(forSpace(), template)
      .then((found) => live && detail.set(found))
      .catch(() => live && detail.set("failed"));
    return () => {
      live = false;
    };
  });
  const found = () => {
    const state = detail();
    return state && state !== "failed" ? state : null;
  };
  const faces = () => (found()?.content.employees ?? []).slice(0, 3);
  const about = [
    template.published_by_name && trVars("teamTemplates.card.by", { name: template.published_by_name }),
    template.source_space_name && trVars("teamTemplates.card.from", { name: template.source_space_name }),
    installCount(template),
    countLine(template),
  ];
  return (
    <View testID="team-template-detail" style={{ gap: SPACE["6"] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: SPACE["5"], borderRadius: RADIUS.xl, borderWidth: 1, borderColor: paint.cardBorder(), backgroundColor: paint.card() }}>
        <If when={faces().length > 0} else={<TemplateIcon size={48} />}>
          <View style={{ flexDirection: "row", gap: 2 }}>
            <Each of={faces()} key={(face) => face.key}>
              {(face) => <TeamAvatarBadge name={face().name} avatar={face().avatar} kind="employee" size={faces().length === 1 ? "xl" : "md"} />}
            </Each>
          </View>
        </If>
        <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
          <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, color: paint.primary() }}>{template.name}</Text>
          <If when={template.description}>{(text) => <Hint size={FONT["13"]} text={text()} />}</If>
          <Hint text={about.filter(Boolean).join(" · ")} color={paint.tertiary()} />
        </View>
      </View>
      <If when={detail() === "failed"}>
        <Notice
          text={tr("teamTemplates.errors.generic")}
          retry={tr("team.settings.retry")}
          onRetry={() => {
            detail.set(null);
            attempt.set(attempt() + 1);
          }}
        />
      </If>
      <If when={detail() === null}>
        <Hint size={FONT["13"]} text={tr("teamTemplates.loading")} />
      </If>
      <If when={found()}>{(shown) => <Contents content={shown().content} />}</If>
    </View>
  );
}
