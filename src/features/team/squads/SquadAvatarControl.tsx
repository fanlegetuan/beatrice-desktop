/**
 * [INPUT]:  A squad and its picture; without one its first members stand for it.
 * [OUTPUT]: The picture as a button that offers one of the user, cut to the form of an avatar, or none again.
 * [POS]:    `src/features/team/squads/`; the page of a squad and the dialog for a new one. Upstream: `avatar/AvatarControl.tsx`.
 */
import { View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../../../components/Icon";
import { AvatarCropDialog, pickAvatar, type ChosenPicture } from "../../../components/avatar/AvatarCropDialog";
import { AppMenu, AppMenuItem, showToast } from "../../../components/ui";
import { tr } from "../../../i18n";
import type { TeamSquadDetail } from "../../../transport/types";
import { SquadFace } from "./SquadFace";

export function SquadAvatarControl(props: { testID: string; label: string; squad: TeamSquadDetail; size: number; onChange: (avatar: string) => void }): JSX.Element {
  const open = signal(false);
  const over = signal(false);
  const cropping = signal<ChosenPicture | null>(null);
  async function upload(): Promise<void> {
    const problem = await pickAvatar(cropping);
    if (problem) showToast({ title: problem, tone: "error" });
  }
  return (
    <>
      <AppMenu
        open={open()}
        onOpenChange={({ open: next }) => open.set(next)}
        align="start"
        trigger={
          <Button
            testID={props.testID}
            accessibilityLabel={props.label}
            onMouseEnter={() => over.set(true)}
            onMouseLeave={() => over.set(false)}
            style={{ width: props.size, height: props.size, flexShrink: 0, alignSelf: "flex-start", borderRadius: Math.round(props.size * 0.22), overflow: "hidden" }}
          >
            <SquadFace squad={props.squad} size={props.size} />
            <If when={over()}>
              <View style={{ position: "absolute", top: 0, left: 0, width: props.size, height: props.size, backgroundColor: "#00000073", alignItems: "center", justifyContent: "center" }}>
                <Icon name="camera" size={18} color="#ffffff" />
              </View>
            </If>
          </Button>
        }
      >
        <AppMenuItem testID={`${props.testID}-upload`} icon="image-plus" label={tr("avatar.upload")} onSelect={() => void upload()} />
        <If when={props.squad.avatar}>
          <AppMenuItem testID={`${props.testID}-reset`} icon="rotate-ccw" label={tr("avatar.reset")} onSelect={() => props.onChange("")} />
        </If>
      </AppMenu>
      <If when={cropping()}>
        {(picture) => (
          <AvatarCropDialog
            picture={picture()}
            onCancel={() => cropping.set(null)}
            onConfirm={(cut) => {
              cropping.set(null);
              props.onChange(cut);
            }}
          />
        )}
      </If>
    </>
  );
}
