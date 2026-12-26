/**
 * [INPUT]:  What the user wants to hear about in a Team space; saved with the account.
 * [OUTPUT]: The page "notifications".
 * [POS]:    `src/features/team/space-settings/`. Upstream: `NotificationsSettings.tsx`.
 */
import { Text, View, effect, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr } from "../../../i18n";
import { activeSpaceId, activeTeamNav, appMode, closeSettings, connectionMode, credentials, refreshCurrentCredentials, switchActiveSpace } from "../../../state/appStore";
import {
  loadSpaceSettingsP1Action,
  spaceNotificationPrefs,
  spaceNotificationPrefsError,
  spaceNotificationPrefsLoaded,
  updateNotificationPrefAction,
} from "../../../state/teamP1Store";
import { requestedInboxViewTab } from "../../../state/teamP2Store";
import { FONT, SPACE, WEIGHT } from "../../../theme/scale";
import { Card, FullDivider, Notice, Row, Section, SelectBox, SwitchRow, Waiting, paint } from "../../settings/SettingsKit";
import { NOTIFICATION_GROUPS, isNotificationEnabled, type NotificationPrefKey } from "../spaceSettingsModel";
import { showSpaceError, spaceId } from "./parts";

const MUTED_AT_FIRST: ReadonlySet<string> = new Set(["status_changes", "auto_archive_agent_trigger"]);

export function NotificationsPage(): JSX.Element {
  // Nothing may be changed before the server's own choices are known: saving replaces all of them.
  const ready = () => connectionMode() !== "real" || spaceNotificationPrefsLoaded();
  const save = (key: string, value: "all" | "muted" | undefined) =>
    void updateNotificationPrefAction(connectionMode(), credentials(), spaceId(), key, value, refreshCurrentCredentials).catch((err) =>
      showSpaceError("notifications", err),
    );
  const load = () => void loadSpaceSettingsP1Action(connectionMode(), credentials(), spaceId(), refreshCurrentCredentials);
  // A load that was given up on, as when the space was switched meanwhile, leaves nothing behind.
  effect(() => {
    if (spaceId() && untracked(() => !ready())) untracked(load);
  });

  function Choice(own: { id: NotificationPrefKey; label: string; hint?: string; nested?: boolean }): JSX.Element {
    return (
      <View style={{ paddingLeft: own.nested ? SPACE["4"] : 0 }}>
        <SwitchRow
          testID={`team-notif-${own.id}`}
          switchTestID={`team-notif-${own.id}-switch`}
          label={own.label}
          hint={own.hint}
          checked={isNotificationEnabled(spaceNotificationPrefs(), own.id)}
          disabled={!ready()}
          onChange={(on) => save(own.id, on ? (MUTED_AT_FIRST.has(own.id) ? "all" : undefined) : "muted")}
        />
      </View>
    );
  }

  return (
    <View testID="team-settings-notifications-tab" style={{ gap: SPACE["6"] }}>
      <Section title={tr("teamInbox.settings.title")}>
        <If when={spaceNotificationPrefsError()}>
          {(error) => <Notice testID="team-notif-error" text={error()} retry={tr("team.settings.retry")} onRetry={load} />}
        </If>
        <If when={!ready() && !spaceNotificationPrefsError()}>
          <Waiting testID="team-notif-loading" text={tr("common.loading")} />
        </If>
        <Card>
          <Row label={tr("teamInbox.settings.others_issues.label")} hint={tr("teamInbox.settings.others_issues.description")}>
            <SelectBox
              testID="team-notif-others-select"
              optionTestIDPrefix="team-notif-others_issues-"
              label={tr("teamInbox.settings.others_issues.label")}
              disabled={!ready()}
              value={spaceNotificationPrefs().others_issues === "all" ? "all" : "key_updates"}
              options={[
                { value: "key_updates", label: tr("teamInbox.settings.others_issues.key_updates") },
                { value: "all", label: tr("teamInbox.settings.others_issues.all") },
              ]}
              onChange={(value) => save("others_issues", value === "all" ? "all" : undefined)}
            />
          </Row>
          <Each of={NOTIFICATION_GROUPS} key={(key) => key}>
            {(key) => (
              <>
                <FullDivider />
                <Choice id={key()} label={tr(`teamInbox.settings.groups.${key()}.label`)} hint={tr(`teamInbox.settings.groups.${key()}.description`)} />
                <If when={key() === "comments" && ready() && isNotificationEnabled(spaceNotificationPrefs(), "comments")}>
                  <Choice nested id="squad_handoffs" label={tr("teamInbox.settings.groups.squad_handoffs.label")} hint={tr("teamInbox.settings.groups.squad_handoffs.description")} />
                </If>
              </>
            )}
          </Each>
        </Card>
      </Section>

      <Section title={tr("teamInbox.settings.leaving.title")}>
        <Card>
          <Choice id="auto_archive_completed" label={tr("teamInbox.settings.leaving.auto_archive")} hint={tr("teamInbox.settings.leaving.description")} />
          <FullDivider />
          <Choice id="auto_archive_agent_trigger" label={tr("teamInbox.settings.leaving.auto_archive_agent_trigger")} hint={tr("teamInbox.settings.leaving.agent_trigger_description")} />
          <FullDivider />
          <Button
            testID="team-notif-open-archived-inbox"
            onPress={() => {
              const target = spaceId();
              requestedInboxViewTab.set("archived");
              appMode.set("team");
              activeTeamNav.set("inbox");
              if (target && activeSpaceId() !== target) void switchActiveSpace(target);
              closeSettings();
            }}
            hoverStyle={{ backgroundColor: paint.hover() }}
            style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], alignItems: "flex-start" }}
          >
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.normal, color: paint.primary() }}>{tr("teamInbox.list.archived_title")}</Text>
          </Button>
        </Card>
      </Section>

      <Section title={tr("teamInbox.settings.system.title")}>
        <Card>
          <Choice id="system_notifications" label={tr("teamInbox.settings.system.label")} />
          <FullDivider />
          <Choice id="chat_replies" label={tr("teamInbox.settings.groups.chat_replies.label")} hint={tr("teamInbox.settings.groups.chat_replies.description")} />
        </Card>
      </Section>
    </View>
  );
}
