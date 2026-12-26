/**
 * [INPUT]:  The signed-in account and its profile on the server.
 * [OUTPUT]: Who is signed in, with the id to copy, a dialog to change name and picture, and the way out.
 * [POS]:    `src/features/settings/general/`. Upstream: `UserProfileCard.tsx`, `ProfileEditDialog.tsx`.
 */
import { AvatarCropDialog, pickAvatar, type ChosenPicture } from "../../../components/avatar/AvatarCropDialog";
import { Clipboard, Image, Text, View, linkedSignal, signal, untracked, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { beatriceTooltip, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials, signOut } from "../../../state/appStore";
import {
  authEpochVersion,
  captureAccountOwnership,
  getAuthEpoch,
  isAccountOwnershipCurrent,
  isAuthEpochCurrent,
} from "../../../state/authEpoch";
import { accountNamespace } from "../../../state/persistence";
import {
  OFFLINE_PROFILE_SAVED_RESULT,
  STALE_PROFILE_SAVE_RESULT,
  manageSquadSkillTemplateSpaceP2Action,
  serverProfile,
} from "../../../state/teamP2Store";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../../theme/scale";
import { activeTheme, themeColor } from "../../../theme/themeStore";
import { TeamDialogShell } from "../../team/TeamDialogShell";
import { Field, Hint, PillButton, RoundIconButton, TextField, paint } from "../SettingsKit";
import { messageOf } from "../../../utils/errors";

const NAME_MAX = 40;

const displayName = (): string =>
  serverProfile().display_name || credentials()?.displayName || credentials()?.username || tr("settings.userProfile.fallbackName");

/** Whose profile it is; a draft of one account is not another's. */
const owner = (): string => {
  const creds = credentials();
  return `${authEpochVersion()}|${creds ? accountNamespace(creds) : ""}`;
};

function abbreviated(id: string): string {
  return id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}

function Avatar(props: { size: number; radius: number; src: string; name: string; testID?: string }): JSX.Element {
  const broken = signal("");
  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        borderRadius: props.radius,
        backgroundColor: themeColor("surface-chip", activeTheme().tokens.surfaceChip),
      }}
    >
      <If
        when={Boolean(props.src) && broken() !== props.src}
        else={
          <Text
            style={{
              fontSize: Math.round(props.size * 0.45),
              fontWeight: WEIGHT.medium,
              color: themeColor("text-secondary", activeTheme().tokens.textSecondary),
            }}
          >
            {(props.name.trim().charAt(0) || "B").toUpperCase()}
          </Text>
        }
      >
        <Image
          testID={props.testID}
          src={props.src}
          onError={() => broken.set(props.src)}
          style={{ width: props.size, height: props.size, objectFit: "cover" }}
        />
      </If>
    </View>
  );
}

export function ProfileCard(): JSX.Element {
  const editing = linkedSignal(() => {
    void owner();
    return false;
  });
  /** By the name one signs in with, as upstream; the server's own key of the account says nothing to anybody. */
  const userId = () => (credentials()?.username ? `awb:${credentials()!.username}` : "");

  async function copyId(): Promise<void> {
    const copied = await Clipboard.writeText(userId()).then(
      () => true,
      () => false,
    );
    showToast({ title: tr(`settings.userProfile.copyUserId.${copied ? "success" : "failed"}`), tone: copied ? "success" : "error" });
  }

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["3.5"],
        padding: SPACE["5"],
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: themeColor("settings-profile-card-border", activeTheme().tokens.borderDefault),
        backgroundColor: themeColor("settings-profile-card-bg", activeTheme().tokens.surfaceCard),
      }}
    >
      <Button
        testID="settings-profile-avatar-btn"
        accessibilityLabel={tr("settings.userProfile.edit.open")}
        tooltip={beatriceTooltip(tr("settings.userProfile.edit.open"))}
        onPress={() => editing.set(true)}
        hoverStyle={{ opacity: 0.8 }}
        style={{ borderRadius: RADIUS.xl }}
      >
        <Avatar testID="settings-profile-avatar-img" size={56} radius={RADIUS.xl} src={serverProfile().avatar ?? ""} name={displayName()} />
      </Button>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          testID="settings-profile-name"
          style={{
            fontSize: FONT.lg,
            lineHeight: 22,
            fontWeight: WEIGHT.medium,
            color: themeColor("settings-profile-name", activeTheme().tokens.textPrimary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {displayName()}
        </Text>
        <Button
          testID="settings-copy-userid-btn"
          accessibilityLabel={tr("settings.userProfile.copyUserId.action")}
          tooltip={beatriceTooltip(tr("settings.userProfile.copyUserId.action"))}
          onPress={() => void copyId()}
          hoverStyle={{ backgroundColor: themeColor("settings-profile-avatar-bg", activeTheme().tokens.surfaceHover) }}
          style={{
            alignSelf: "flex-start",
            marginLeft: -6,
            marginTop: 2,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1"],
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: RADIUS.full,
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: paint.tertiary() }}>
            {trVars("settings.userProfile.copyUserId.display", { id: abbreviated(userId()) })}
          </Text>
          <Icon name="copy" size={11} color={paint.tertiary()} />
        </Button>
      </View>
      <RoundIconButton
        testID="settings-profile-edit-btn"
        icon="pencil"
        size={32}
        iconSize={15}
        label={tr("settings.userProfile.edit.open")}
        onPress={() => editing.set(true)}
      />
      <PillButton testID="settings-logout-btn" label={tr("settings.logout.button")} onPress={() => void signOut()} />
      <If when={editing()}>
        <ProfileDialog onClose={() => editing.set(false)} />
      </If>
    </View>
  );
}

function ProfileDialog(props: { onClose: () => void }): JSX.Element {
  const saved = untracked(displayName);
  const name = signal(saved);
  /** `undefined`: as it is; empty: none. */
  const avatar = signal<string | undefined>(undefined);
  const saving = signal(false);
  const error = signal("");
  const managed = () => Boolean(serverProfile().display_name_managed);
  const picture = () => avatar() ?? serverProfile().avatar ?? "";

  const cropping = signal<ChosenPicture | null>(null);

  async function pick(): Promise<void> {
    error.set((await pickAvatar(cropping)) ?? "");
  }

  async function save(): Promise<void> {
    if (saving()) return;
    const mode = connectionMode();
    const creds = credentials();
    const typed = name().trim();
    const nextName = !managed() && typed && typed !== saved ? typed : undefined;
    const nextAvatar = avatar();
    if (nextName === undefined && nextAvatar === undefined) return props.onClose();
    const epoch = getAuthEpoch();
    const account = creds ? captureAccountOwnership(creds) : null;
    const isCurrent = () => isAuthEpochCurrent(epoch) && (!account || isAccountOwnershipCurrent(account));
    saving.set(true);
    try {
      const result = await manageSquadSkillTemplateSpaceP2Action(
        mode,
        creds,
        {
          kind: "profile-save",
          ...(nextName === undefined ? {} : { displayName: nextName }),
          ...(nextAvatar === undefined ? {} : { avatar: nextAvatar }),
        },
        refreshCurrentCredentials,
      );
      if (!isCurrent() || result === STALE_PROFILE_SAVE_RESULT) return;
      const current = credentials();
      if (current) credentials.set({ ...current, displayName: displayName() });
      if (result === OFFLINE_PROFILE_SAVED_RESULT) showToast({ title: tr("settings.userProfile.edit.savedLocally"), tone: "warning" });
      props.onClose();
    } catch (err) {
      if (!isCurrent()) return;
      const text = messageOf(err);
      showToast({
        title: tr(`settings.userProfile.edit.${text.includes("display_name_managed_by_directory") ? "nameManagedByDirectory" : "saveFailed"}`),
        tone: "error",
      });
      saving.set(false);
    }
  }

  return (
    <TeamDialogShell
      testID="settings-profile-edit-popover"
      escapeId="settings-profile-edit"
      canDismiss={() => !saving()}
      onClose={props.onClose}
      cardStyle={() => ({ width: 440, maxWidth: "100%", padding: SPACE["4"], borderRadius: RADIUS.xl })}
    >
      <Text style={{ fontSize: FONT.lg, fontWeight: WEIGHT.medium, color: paint.primary() }}>{tr("settings.userProfile.edit.title")}</Text>
      <View style={{ gap: SPACE["4"], marginTop: SPACE["3"] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
          <Avatar size={56} radius={RADIUS.xl} src={picture()} name={name().trim() || saved} />
          <PillButton testID="settings-profile-avatar-upload-btn" size="sm" label={tr("settings.profile.avatarUpload")} onPress={() => void pick()} />
          <If when={Boolean(picture())}>
            <PillButton
              testID="settings-profile-avatar-reset-btn"
              size="sm"
              tone="quiet"
              label={tr("settings.profile.avatarReset")}
              onPress={() => avatar.set("")}
            />
          </If>
        </View>
        <If when={error()}>{(text) => <Hint text={text()} color={paint.error()} />}</If>
        <If when={cropping()}>
          {(picture) => (
            <AvatarCropDialog
              picture={picture()}
              onCancel={() => cropping.set(null)}
              onConfirm={(cut) => {
                avatar.set(cut);
                cropping.set(null);
              }}
            />
          )}
        </If>
        <Field
          label={tr("settings.userProfile.edit.nameLabel")}
          hint={tr(managed() ? "settings.userProfile.edit.nameManagedByDirectory" : "settings.userProfile.edit.nameHint")}
        >
          <TextField
            testID="settings-profile-edit-name-input"
            size="sm"
            onPanel
            label={tr("settings.userProfile.edit.nameLabel")}
            value={name()}
            placeholder={saved}
            maxLength={NAME_MAX}
            disabled={managed()}
            onChange={(value) => name.set(value)}
            onSubmit={() => void save()}
          />
        </Field>
        <Hint text={tr("settings.userProfile.edit.syncHint")} size={FONT["11"]} color={paint.tertiary()} />
      </View>
      <View style={{ marginTop: SPACE["6"], flexDirection: "row", justifyContent: "flex-end", gap: 10 }}>
        <PillButton testID="settings-profile-edit-cancel-btn" size="lg" label={tr("settings.userProfile.edit.cancel")} disabled={saving()} onPress={props.onClose} />
        <PillButton testID="settings-profile-edit-save-btn" size="lg" tone="cta" label={tr("settings.userProfile.edit.save")} loading={saving()} onPress={() => void save()} />
      </View>
    </TeamDialogShell>
  );
}
