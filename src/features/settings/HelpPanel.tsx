/**
 * [INPUT]:  Nothing but the questions of the user.
 * [OUTPUT]: The "help" page of the settings and the assistant beside it.
 * [POS]:    `src/features/settings/`. Upstream: `HelpSection.tsx`, `HelpAssistantPanel.tsx`, `HelpThreadView.tsx`.
 */
import { Scroll, Text, View, effect, signal, type JSX, type ScrollRef } from "nsh";
import { Icon, type IconName } from "../../components/Icon";
import { MarkdownRenderer } from "../../components/chat/MarkdownRenderer";
import { tr, trVars } from "../../i18n";
import { activeSession, connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { reportSilentError } from "../../state/diagnosticsStore";
import { askHelpAssistantAction, clearHelpThread, helpAssistantBusy, helpThreadMessages, type HelpMessageItem } from "../../state/settingsP1Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { Spinner } from "../right-sidebar/PanelKit";
import { TeamDialogShell } from "../team/TeamDialogShell";
import { Card, FieldTitle, Hint, PageTitle, PillButton, RoundIconButton, TextField, paint } from "./SettingsKit";

function Guide(props: { icon: IconName; id: string; items: readonly string[]; desc?: boolean; numbered?: boolean }): JSX.Element {
  const text = (key: string) => trVars(`settings.help.${props.id}.${key}`, { appName: tr("app.title") });
  return (
    <Card padding={18}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE["3"] }}>
        <Icon name={props.icon} size={16} color={paint.title()} />
        <View style={{ flex: 1, minWidth: 0, gap: SPACE["2"] }}>
          <View style={{ gap: SPACE["1"] }}>
            <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: paint.title() }}>{text("title")}</Text>
            <If when={props.desc}>
              <Hint text={text("description")} />
            </If>
          </View>
          <Each of={props.items} key={(item) => item}>
            {(item, index) => <Hint size={FONT["13"]} color={paint.title()} text={props.numbered ? `${index() + 1}. ${text(item())}` : text(item())} />}
          </Each>
        </View>
      </View>
    </Card>
  );
}

function Message(props: { message: HelpMessageItem }): JSX.Element {
  const mine = () => props.message.role === "user";
  return (
    <View style={{ flexDirection: "row", justifyContent: mine() ? "flex-end" : "flex-start" }}>
      <View
        style={{
          maxWidth: mine() ? "80%" : "92%",
          paddingHorizontal: SPACE["3.5"],
          paddingVertical: SPACE["2.5"],
          borderRadius: RADIUS.xl,
          borderWidth: mine() ? 0 : 1,
          borderColor: paint.cardBorder(),
          backgroundColor: mine() ? paint.chip() : paint.card(),
          gap: SPACE["2"],
        }}
      >
        <If
          when={!mine() && props.message.content.trim()}
          else={<Hint size={FONT["13"]} color={paint.title()} text={mine() ? props.message.content : tr("settings.help.qnaNoAnswer")} />}
        >
          <MarkdownRenderer content={props.message.content} />
          <Hint size={FONT["11"]} color={paint.tertiary()} text={tr("settings.help.qnaAiDisclaimer")} />
        </If>
      </View>
    </View>
  );
}

function HelpAssistant(props: { onClose: () => void }): JSX.Element {
  const question = signal("");
  let list: ScrollRef | null = null;
  const canSend = () => question().trim().length > 0 && !helpAssistantBusy();
  effect(() => {
    helpThreadMessages();
    helpAssistantBusy();
    const timer = setTimeout(() => list?.scrollToEnd(), 0);
    return () => clearTimeout(timer);
  });
  function send(): void {
    if (!canSend()) return;
    const text = question();
    question.set("");
    askHelpAssistantAction(text, {
      mode: connectionMode(),
      creds: credentials(),
      engine: activeSession()?.engine ?? "claude-code",
      model: activeSession()?.model,
      refreshToken: refreshCurrentCredentials,
    }).catch((err) => reportSilentError("settings.help", err));
  }
  return (
    <TeamDialogShell
      testID="settings-help-assistant"
      escapeId="settings-help-assistant"
      onClose={props.onClose}
      overlayStyle={() => ({ padding: 0, alignItems: "flex-end", justifyContent: "flex-start" })}
      cardStyle={() => ({ width: 520, maxWidth: "100%", height: "100%", borderRadius: 0, overflow: "hidden" })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], borderBottomWidth: 1, borderColor: paint.cardBorder() }}>
        <Text style={{ flex: 1, minWidth: 0, fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.title() }}>{tr("settings.help.panelTitle")}</Text>
        <If when={helpThreadMessages().length > 0}>
          <PillButton testID="settings-help-new" size="sm" label={tr("settings.help.newSession")} disabled={helpAssistantBusy()} onPress={clearHelpThread} />
        </If>
        <RoundIconButton testID="settings-help-close" icon="x" size={28} label={tr("settings.remote.button.collapse")} onPress={props.onClose} />
      </View>
      <Scroll
        ref={(node) => {
          list = node;
        }}
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{ flexGrow: 1, padding: SPACE["4"], gap: SPACE["3.5"] }}
      >
        <If
          when={helpThreadMessages().length > 0}
          else={
            <View style={{ flexGrow: 1, alignItems: "center", justifyContent: "center", gap: SPACE["2"] }}>
              <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: paint.title() }}>{tr("settings.help.threadEmptyTitle")}</Text>
              <Hint size={FONT["13"]} text={tr("settings.help.threadEmptyHint")} color={paint.label()} />
            </View>
          }
        >
          <Each of={helpThreadMessages()} key={(message) => message.id}>
            {(message) => <Message message={message()} />}
          </Each>
          <If when={helpAssistantBusy()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <Spinner size={14} spinning />
              <Hint size={FONT["13"]} text={tr("settings.help.qnaPending")} color={paint.label()} />
            </View>
          </If>
        </If>
      </Scroll>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["4"], paddingVertical: SPACE["3"], borderTopWidth: 1, borderColor: paint.cardBorder() }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <TextField
            testID="settings-help-input"
            autoFocus
            label={tr("settings.help.panelTitle")}
            value={question()}
            placeholder={tr("settings.help.qnaPlaceholder")}
            onChange={(value) => question.set(value)}
            onSubmit={send}
          />
        </View>
        <PillButton testID="settings-help-ask-btn" tone="primary" size="lg" label={tr("settings.help.qnaSend")} disabled={!canSend()} onPress={send} />
      </View>
    </TeamDialogShell>
  );
}

export function HelpPanel(): JSX.Element {
  const open = signal(false);
  return (
    <View testID="settings-help-panel" style={{ gap: SPACE["3"] }}>
      <View style={{ gap: SPACE["1"] }}>
        <PageTitle title={tr("settings.help.title")} />
        <Hint size={FONT["13"]} text={trVars("settings.help.description", { appName: tr("app.title") })} color={paint.desc()} />
      </View>
      <Guide icon="sparkles" id="gettingStarted" numbered items={["step1", "step2", "step3"]} />
      <Guide icon="git-branch" id="workflows" desc items={["item1", "item2", "item3"]} />
      <Guide icon="message-square-text" id="recommendedWays" desc items={["item1", "item2", "item3"]} />
      <Card padding={18}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["3"] }}>
          <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
            <FieldTitle text={tr("settings.help.qnaTitle")} />
            <Hint text={tr("settings.help.qnaDescription")} />
          </View>
          <PillButton testID="settings-help-open-assistant-btn" label={tr("settings.help.openAssistant")} onPress={() => open.set(true)} />
        </View>
      </Card>
      <If when={open()}>
        <HelpAssistant onClose={() => open.set(false)} />
      </If>
    </View>
  );
}
