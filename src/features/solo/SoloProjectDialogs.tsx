/**
 * [INPUT]:  Target `SoloWorkspaceItem`, `setProjectAppearance`, and delete callbacks.
 * [OUTPUT]: Centered Solo project modals matching Electron 2.2.1 (`B11`):
 *           - `ProjectAppearanceDialog`: edit project display alias (<=80 chars) & icon
 *           - `AwbDeleteProjectDialog`: typed project-name confirmation before permanent AWB deletion
 * [POS]:    Solo sidebar project dialogs (`src/features/solo/SoloProjectDialogs.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import {
  MAX_PROJECT_ALIAS_LENGTH,
  PROJECT_ICON_OPTIONS,
  projectAppearanceById,
  projectSymbol,
  setProjectAppearance,
  type ProjectIconKey,
} from "../../state/projectPrefsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { SoloWorkspaceItem } from "../../transport/types";
import { TeamDialogShell } from "../team/TeamDialogShell";

export function ProjectAppearanceDialog(props: {
  workspace: () => SoloWorkspaceItem | null;
  onClose: () => void;
}) {
  return (
    <If when={props.workspace()}>
      {(ws) => <ProjectAppearanceDialogInner workspace={ws()} onClose={props.onClose} />}
    </If>
  );
}

function ProjectAppearanceDialogInner(props: {
  workspace: SoloWorkspaceItem;
  onClose: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const existing = projectAppearanceById()[props.workspace.id];
  const aliasDraft = signal(existing?.alias ?? "");
  const iconDraft = signal<ProjectIconKey>(existing?.icon ?? "default");

  const submit = () => {
    setProjectAppearance(props.workspace.id, {
      alias: aliasDraft().trim().slice(0, MAX_PROJECT_ALIAS_LENGTH),
      icon: iconDraft(),
    });
    props.onClose();
  };

  return (
    <TeamDialogShell
      testID="solo-project-appearance-dialog"
      escapeId="solo-project-appearance-dialog"
      onClose={props.onClose}
      onSubmitShortcut={submit}
      cardStyle={() => ({
        width: 420,
        maxWidth: "92%",
        padding: SPACE["5"],
        borderRadius: RADIUS.xl,
        gap: SPACE["3.5"],
      })}
    >
      <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
        {tr("ccAgent.sidebar.projectAppearance.title")}
      </Text>
      <Text style={{ marginTop: -SPACE["2"], fontSize: FONT["13"], color: themeColor("text-secondary", tokens().textSecondary) }}>
        {props.workspace.rootUri}
      </Text>

      <View style={{ gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("ccAgent.sidebar.projectAppearance.name")}
        </Text>
        <Input
          autoCorrect={false}
          testID="solo-project-appearance-alias-input"
          value={aliasDraft()}
          placeholder={props.workspace.name}
          onChange={({ value }) => aliasDraft.set(value.slice(0, MAX_PROJECT_ALIAS_LENGTH))}
          onSubmit={submit}
          style={{
            height: 34,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            fontSize: FONT.sm,
            color: themeColor("text-primary", tokens().textPrimary),
          }}
        />
      </View>

      <View style={{ gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("ccAgent.sidebar.projectAppearance.icon")}
        </Text>
        <View role="radiogroup" accessibilityLabel={tr("ccAgent.sidebar.projectAppearance.icon")} style={{ gap: SPACE["1.5"] }}>
          {[PROJECT_ICON_OPTIONS.slice(0, 4), PROJECT_ICON_OPTIONS.slice(4)].map((row) => (
            <View style={{ flexDirection: "row", gap: SPACE["1.5"] }}>
              {row.map((option) => {
                const selected = () => iconDraft() === option;
                const label = () => tr(`ccAgent.sidebar.projectAppearance.${option === "default" ? "defaultIcon" : `icons.${option}`}`);
                return (
                  <Button
                    testID={`solo-project-icon-${option}`}
                    role="radio"
                    accessibilityLabel={label()}
                    accessibilityState={{ checked: selected() }}
                    onPress={() => iconDraft.set(option)}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      gap: SPACE["1"],
                      padding: SPACE["1.5"],
                      borderRadius: RADIUS.md,
                      borderWidth: 1,
                      borderColor: selected() ? themeColor("text-primary", tokens().textPrimary) : themeColor("border-default", tokens().borderDefault),
                      backgroundColor: selected() ? themeColor("surface-hover", tokens().surfaceHover) : "transparent",
                      alignItems: "center",
                    }}
                  >
                    <Icon name={projectSymbol(option)} size={15} color={themeColor("text-primary", tokens().textPrimary)} />
                    <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>{label()}</Text>
                  </Button>
                );
              })}
              <If when={row.length < 4}>
                <View style={{ flex: 1 }} />
              </If>
            </View>
          ))}
        </View>
      </View>

      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"], paddingTop: SPACE["1"] }}>
        <Button
          testID="solo-project-appearance-cancel"
          onPress={props.onClose}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 32,
            paddingHorizontal: SPACE["3.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("dialog.cancel")}
          </Text>
        </Button>
        <Button
          testID="solo-project-appearance-save"
          onPress={submit}
          style={{
            height: 32,
            paddingHorizontal: SPACE["3.5"],
            borderRadius: RADIUS.md,
            backgroundColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: themeColor("accent-pure-cta-fg", tokens().accentFg) }}>
            {tr("common.save")}
          </Text>
        </Button>
      </View>
    </TeamDialogShell>
  );
}

export function AwbDeleteProjectDialog(props: {
  workspace: () => SoloWorkspaceItem | null;
  onClose: () => void;
  onConfirmDelete: (workspace: SoloWorkspaceItem) => Promise<void>;
}) {
  return (
    <If when={props.workspace()}>
      {(ws) => (
        <AwbDeleteProjectDialogInner
          workspace={ws()}
          onClose={props.onClose}
          onConfirmDelete={props.onConfirmDelete}
        />
      )}
    </If>
  );
}

function AwbDeleteProjectDialogInner(props: {
  workspace: SoloWorkspaceItem;
  onClose: () => void;
  onConfirmDelete: (workspace: SoloWorkspaceItem) => Promise<void>;
}) {
  const tokens = () => activeTheme().tokens;
  const typed = signal("");
  const deleting = signal(false);
  const canConfirm = () => !deleting() && typed().trim() === props.workspace.name;

  async function handleDelete(): Promise<void> {
    if (!canConfirm()) return;
    deleting.set(true);
    try {
      await props.onConfirmDelete(props.workspace);
      props.onClose();
    } finally {
      deleting.set(false);
    }
  }

  return (
    <TeamDialogShell
      testID="solo-awb-delete-project-dialog"
      escapeId="solo-awb-delete-project-dialog"
      onClose={props.onClose}
      canDismiss={() => !deleting()}
      onSubmitShortcut={() => void handleDelete()}
      cardStyle={() => ({
        width: 440,
        maxWidth: "92%",
        padding: SPACE["5"],
        borderRadius: RADIUS.xl,
        gap: SPACE["3"],
      })}
    >
      <Text style={{ fontSize: FONT.base, fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
        {trVars("solo.project.deleteAwbTitle", { name: props.workspace.name })}
      </Text>
      <Text style={{ fontSize: FONT["13"], lineHeight: 20, color: themeColor("text-secondary", tokens().textSecondary) }}>
        {tr("solo.project.deleteAwbDesc")}
      </Text>
      <View style={{ gap: SPACE["1.5"] }}>
        <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {trVars("solo.project.deleteAwbPrompt", { name: props.workspace.name })}
        </Text>
        <Input
          autoCorrect={false}
          testID="solo-awb-delete-confirm-input"
          value={typed()}
          disabled={deleting()}
          placeholder={props.workspace.name}
          onChange={({ value }) => typed.set(value)}
          onSubmit={() => void handleDelete()}
          style={{
            height: 34,
            paddingHorizontal: SPACE["3"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            fontSize: FONT.sm,
            color: themeColor("text-primary", tokens().textPrimary),
          }}
        />
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"], paddingTop: SPACE["1"] }}>
        <Button
          testID="solo-awb-delete-cancel"
          disabled={deleting()}
          onPress={props.onClose}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 32,
            paddingHorizontal: SPACE["3.5"],
            borderRadius: RADIUS.md,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("dialog.cancel")}
          </Text>
        </Button>
        <Button
          testID="solo-awb-delete-submit"
          disabled={!canConfirm()}
          onPress={() => void handleDelete()}
          style={{
            height: 32,
            paddingHorizontal: SPACE["3.5"],
            borderRadius: RADIUS.md,
            backgroundColor: themeColor("error-fg", tokens().destructive),
            opacity: canConfirm() ? 1 : 0.45,
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.semibold, color: "#FFFFFF" }}>
            {tr("solo.project.deleteAwbConfirm")}
          </Text>
        </Button>
      </View>
    </TeamDialogShell>
  );
}
