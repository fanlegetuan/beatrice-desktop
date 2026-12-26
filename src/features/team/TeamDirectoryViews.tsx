import { Scroll, Text, View, cleanup, effect, type ScrollRef, type ViewRef } from "nsh";
import { Icon, type IconName } from "../../components/Icon";
import { tr } from "../../i18n";
import { activeTeamNav } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { selectedSkillId } from "../../state/teamStore";
import { selectedSquadId } from "../../state/teamSpaceSettingsStore";
import { projectFilesPageOpen, selectedProjectDetailId } from "../../state/teamWaveCStore";
import { FONT, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { employeeCreatePageOpen, employeePageOpen } from "../../state/employeePageStore";
import { MemberPage } from "./MemberPage";
import { SquadPage } from "./squads/SquadPage";
import { TeamAiDirectoryView } from "./TeamAiDirectoryView";
import { TeamAutopilotsUsageView } from "./TeamAutopilotsUsageView";
import { TeamGoalsProjectsView } from "./TeamGoalsProjectsView";

const ROUTE_HEADER_ICON: Record<string, IconName> = {
  autopilots: "zap",
  usage: "chart-column",
  squads: "users",
  skills: "book-open-text",
  templates: "layout-grid",
};

/** Router view for Team secondary routes (goals, projects, autopilots, usage, employees, squads, skills, templates). */
export function TeamDirectoryViews() {
  const tokens = () => activeTheme().tokens;
  let prevTeamNav = activeTeamNav();
  effect(() => {
    const nav = activeTeamNav();
    const clearCreate = nav !== "employees" && employeeCreatePageOpen();
    const clearFiles = (nav !== "projects" || !selectedProjectDetailId()) && projectFilesPageOpen();
    const clearSkill = prevTeamNav === "skills" && nav !== "skills" && Boolean(selectedSkillId());
    prevTeamNav = nav;
    if (clearCreate || clearFiles || clearSkill) {
      queueMicrotask(() => {
        if (clearCreate && activeTeamNav() !== "employees" && employeeCreatePageOpen()) {
          employeeCreatePageOpen.set(false);
        }
        if (clearFiles && (activeTeamNav() !== "projects" || !selectedProjectDetailId()) && projectFilesPageOpen()) {
          projectFilesPageOpen.set(false);
        }
        if (clearSkill && activeTeamNav() !== "skills" && selectedSkillId()) {
          selectedSkillId.set("");
        }
      });
    }
  });
  cleanup(() => {
    employeeCreatePageOpen.set(false);
    projectFilesPageOpen.set(false);
  });
  const isFullBleedEmployee = () =>
    activeTeamNav() === "employees" && employeePageOpen();
  const isFullBleedProjectDetail = () =>
    activeTeamNav() === "projects" && Boolean(selectedProjectDetailId());
  const isFullBleedSkillDetail = () =>
    activeTeamNav() === "skills" && Boolean(selectedSkillId());
  const isFullBleedSquad = () => activeTeamNav() === "squads" && Boolean(selectedSquadId());
  const isMember = () => activeTeamNav() === "members";
  const usesOwnHeader = () =>
    isMember() ||
    activeTeamNav() === "goals" ||
    activeTeamNav() === "projects" ||
    activeTeamNav() === "autopilots" ||
    activeTeamNav() === "employees" ||
    activeTeamNav() === "squads" ||
    activeTeamNav() === "skills" ||
    activeTeamNav() === "usage";

  const cardStyle = () => ({
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: themeColor("settings-theme-card-border", tokens().borderDefault),
    backgroundColor: themeColor("settings-theme-card-bg", tokens().surfaceCard),
    gap: 8,
  });

  const inputStyle = () => ({
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tokens().chatInputBorder,
    backgroundColor: tokens().chatInputBg,
    fontSize: 14,
    color: tokens().textPrimary,
    placeholderColor: tokens().textTertiary,
    caretColor: tokens().accentBg,
  });

  let scroller: ScrollRef | null = null;
  let scrolled = 0;
  /** Scrolls no further than it takes to see the whole view, or its top if it is higher than the page. */
  async function reveal(node: ViewRef): Promise<void> {
    const [place, around] = await Promise.all([node.measure(), scroller?.measure()]);
    if (!place || !around) return;
    const above = place.pagePosition.y - around.pagePosition.y;
    const below = above + place.bounds.size.height - around.bounds.size.height;
    const by = above < 0 ? above : Math.min(above, Math.max(0, below));
    if (by !== 0) scroller?.scrollTo({ y: Math.max(0, scrolled + by), animated: true });
  }

  return (
    <View testID="team-route-panel" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      {/* Upstream TeamPage.tsx:241 list header (68px tall, border-b, icon + 18px title) */}
      <If when={!usesOwnHeader()}>
        <View
          style={{
            minHeight: 68,
            paddingHorizontal: SPACE["6"],
            paddingVertical: SPACE["4"],
            borderBottomWidth: 1,
            borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["3"],
            flexShrink: 0,
          }}
        >
          <If when={Boolean(ROUTE_HEADER_ICON[activeTeamNav()])}>
            <Icon
              name={ROUTE_HEADER_ICON[activeTeamNav()] ?? "layers"}
              size={18}
              color={themeColor("settings-section-desc", tokens().textSecondary)}
            />
          </If>
          <Text
            style={{
              fontSize: FONT.lg,
              fontWeight: WEIGHT.medium,
              lineHeight: 20,
              color: themeColor("msg-assistant-text", tokens().textPrimary),
            }}
          >
            {tr(`team.nav.${activeTeamNav()}`)}
          </Text>
        </View>
      </If>

      <If
        when={isFullBleedEmployee() || isFullBleedProjectDetail() || isFullBleedSkillDetail() || isFullBleedSquad() || isMember()}
        else={
          <Scroll
            ref={(node) => void (scroller = node)}
            onScroll={(event) => void (scrolled = Math.max(0, event.offset.y))}
            style={{
              flex: 1,
              minHeight: 0,
              paddingHorizontal: activeTeamNav() === "usage" ? 0 : SPACE["6"],
              paddingVertical: usesOwnHeader() ? 0 : SPACE["4"],
            }}
          >
            <View style={{ gap: SPACE["4"], width: "100%" }}>
              <If when={activeTeamNav() === "goals" || activeTeamNav() === "projects"}>
                <TeamGoalsProjectsView cardStyle={cardStyle} inputStyle={inputStyle} />
              </If>

              <If when={activeTeamNav() === "autopilots" || activeTeamNav() === "usage"}>
                <TeamAutopilotsUsageView cardStyle={cardStyle} inputStyle={inputStyle} onReveal={(node) => void reveal(node).catch((err) => reportSilentError("team.page.reveal", err))} />
              </If>

              <If
                when={
                  activeTeamNav() === "employees" ||
                  activeTeamNav() === "squads" ||
                  activeTeamNav() === "skills"
                }
              >
                <TeamAiDirectoryView cardStyle={cardStyle} inputStyle={inputStyle} />
              </If>
            </View>
          </Scroll>
        }
      >
        <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          <If when={isFullBleedEmployee() || isFullBleedSkillDetail()}>
            <TeamAiDirectoryView cardStyle={cardStyle} inputStyle={inputStyle} />
          </If>
          <If when={isMember()}>
            <MemberPage />
          </If>
          <If when={isFullBleedSquad()}>
            <SquadPage />
          </If>
          <If when={isFullBleedProjectDetail()}>
            <TeamGoalsProjectsView cardStyle={cardStyle} inputStyle={inputStyle} />
          </If>
        </View>
      </If>
    </View>
  );
}
