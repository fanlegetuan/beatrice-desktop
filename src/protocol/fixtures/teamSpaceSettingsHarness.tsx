import { Text, View, mount, signal } from "nsh";
import { Button } from "nsh/base";
import { AppToastHost, ConfirmDialogHost } from "../../components/ui";
import { TeamGuestPortalView } from "../../features/team/TeamGuestPortalView";
import { SettingsView } from "../../features/settings/SettingsView";
import { initI18n } from "../../i18n";
import { activeSpaceId, connectionMode, settingsScope, settingsSpaceId, spaces } from "../../state/appStore";
import { seedDemoTeamP1State } from "../../state/teamP1Store";
import { resetTeamP2State } from "../../state/teamP2Store";
import { seedDemoTeamSpaceSettings, spaceSettingsTab } from "../../state/teamSpaceSettingsStore";
import { seedDemoTeamWaveC } from "../../state/teamWaveCStore";

initI18n();

const harnessRole = signal<"owner" | "member" | "guest">("owner");

function seedHarnessSpace(role: "owner" | "member" | "guest"): void {
  harnessRole.set(role);
  connectionMode.set("demo");
  spaces.set([
    {
      id: "space-eng",
      name: "Engineering",
      slug: "eng",
      role,
      issue_prefix: "BEA",
      icon: "🚀",
      description: "Core engineering workspace",
      context: "Use TypeScript and NSH signals.",
      settings: { auto_archive_days: 30, vcs_pr_sidebar: true, vcs_auto_link: true, vcs_co_author: true, pr_merge_status: "done" },
      pinned: true,
    },
  ]);
  activeSpaceId.set("space-eng");
  seedDemoTeamSpaceSettings("space-eng");
  seedDemoTeamP1State();
  seedDemoTeamWaveC();
  resetTeamP2State();
  settingsSpaceId.set("space-eng");
  settingsScope.set("team");
  spaceSettingsTab.set("general");
}

seedHarnessSpace("owner");

function TeamSpaceSettingsHarness() {
  return (
    <View testID="team-space-settings-harness" style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <View style={{ flexDirection: "row", gap: 6, padding: 6 }}>
        <Button testID="harness-role-owner" onPress={() => seedHarnessSpace("owner")}>
          <Text>Owner</Text>
        </Button>
        <Button testID="harness-role-member" onPress={() => seedHarnessSpace("member")}>
          <Text>Member</Text>
        </Button>
        <Button testID="harness-role-guest" onPress={() => seedHarnessSpace("guest")}>
          <Text>Guest</Text>
        </Button>
      </View>

      <View style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative" }}>
        <If when={harnessRole() !== "guest"}>
          <SettingsView />
        </If>
        <If when={harnessRole() === "guest"}>
          <TeamGuestPortalView />
        </If>
      </View>
      <ConfirmDialogHost />
      <AppToastHost />
    </View>
  );
}

mount(() => <TeamSpaceSettingsHarness />, { title: "Team Space Settings Harness", width: 1280, height: 860 });
