/**
 * [INPUT]:  Plugin/Skill dialog open state, kind/engine, and install completion callbacks.
 * [OUTPUT]: Upstream-aligned `AddPackageDialog` (`#05–#06`, `#08–#09`) modal shell and `PluginAddDialog` alias.
 * [POS]:    `src/features/solo/`, extracted from `PluginsSubpanels.tsx` for modularity.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { Text, View } from "nsh";
import { Button, Dialog } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr } from "../../i18n";
import { modalOverlayColor, themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine } from "../../transport/types";
import {
  DEFAULT_SKILL_MD_TEMPLATE,
  createAddPackageController,
  type AddPackageDialogProps,
  type AddPackageKind,
  type AddPackageMethod,
} from "./addPackageController";
import {
  AddPackageChooserView,
  AddPackageConflictBanner,
  AddPackageLocalView,
  AddPackageManualSkillView,
  AddPackageUrlView,
} from "./AddPackageViews";
import { MachinePackages } from "./MachinePackages";

export { DEFAULT_SKILL_MD_TEMPLATE, type AddPackageKind, type AddPackageMethod };

/**
 * Shared 520px Add Plugin / Add Skill dialog mirroring upstream `AddPackageDialog.tsx`:
 *   - Plugin chooser (`#05`): 3 cards (`从本地导入`, `从 URL 导入`, `从本机复制`).
 *   - Skill chooser (`#08`): 4 cards (`手动创建`, `从本地导入`, `从 URL 导入`, `从本机复制`).
 *   - `url` (`#06`): verified `POST /team/v1/skills/fetch-url` + Node install + conflict overwrite.
 *   - `manual` (`#09`): Name + Description + prefilled SKILL.md editor.
 *   - `local`: Choose folder / Choose `.zip` archive.
 *   - `machine`: what Claude Code and Codex have on this computer (`MachinePackages.tsx`).
 */
export function AddPackageDialog(props: AddPackageDialogProps) {
  const tokens = () => activeTheme().tokens;
  const ctrl = createAddPackageController(props);

  const dialogTestId = ctrl.isSkill() ? "skills-add-dialog" : "plugins-add-dialog";
  const closeTestId = ctrl.isSkill() ? "skills-add-cancel-btn" : "plugins-add-cancel-btn";

  return (
    <If when={props.open()}>
      <Dialog
        testID={dialogTestId}
        open={props.open()}
        role="dialog"
        animation="fade"
        accessibilityLabel={ctrl.chooserTitle()}
        onOpenChange={({ open }) => {
          if (!open) ctrl.handleClose();
        }}
        backdropStyle={{ backgroundColor: modalOverlayColor() }}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          alignItems: "center",
          justifyContent: "center",
          padding: 16,
          pointerEvents: "box-none",
        }}
      >
        <View
          testID={`${dialogTestId}-card`}
          style={{
            width: 520,
            maxWidth: "94%",
            maxHeight: "92%",
            padding: 20,
            borderRadius: RADIUS["2xl"],
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("confirm-bg", tokens().surfaceElevated),
            boxShadow: themeShadow("softPanel"),
            pointerEvents: "auto",
          }}
        >
          {/* Header */}
          <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: SPACE["2"] }}>
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <If when={ctrl.method() !== "chooser"}>
                  <Button
                    testID="add-pkg-back-btn"
                    accessibilityLabel={tr("addPkg.back")}
                    onPress={() => ctrl.handleBack()}
                    hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: RADIUS.full,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon name="arrow-left" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                  </Button>
                </If>
                <Text
                  style={{
                    fontSize: FONT.lg,
                    lineHeight: 24,
                    fontWeight: WEIGHT.medium,
                    color: themeColor("text-primary", tokens().textPrimary),
                  }}
                >
                  {ctrl.subTitle()}
                </Text>
              </View>
              <If when={ctrl.method() === "chooser"}>
                <Text
                  style={{
                    fontSize: FONT.sm,
                    lineHeight: 20,
                    color: themeColor("text-secondary", tokens().textSecondary),
                  }}
                >
                  {ctrl.chooserSubtitle()}
                </Text>
              </If>
            </View>

            <Button
              testID={closeTestId}
              accessibilityLabel={tr("addPkg.close")}
              disabled={ctrl.busy()}
              onPress={() => ctrl.handleClose()}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                width: 28,
                height: 28,
                borderRadius: RADIUS.full,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Icon name="x" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          </View>

          {/* Body */}
          <View style={{ marginTop: 20 }}>
            <AddPackageConflictBanner controller={ctrl} />

            <If when={ctrl.method() === "chooser"}>
              <AddPackageChooserView controller={ctrl} />
            </If>

            <If when={ctrl.method() === "local"}>
              <AddPackageLocalView controller={ctrl} />
            </If>

            <If when={ctrl.method() === "url"}>
              <AddPackageUrlView controller={ctrl} />
            </If>

            <If when={ctrl.method() === "machine"}>
              <MachinePackages
                kind={props.kind}
                engine={ctrl.resolvedEngine()}
                busy={ctrl.busy()}
                onBusy={(on) => ctrl.busy.set(on)}
                onChanged={() => ctrl.refreshList()}
                onDone={() => ctrl.finishMachineInstall()}
                onCancel={() => ctrl.handleClose()}
              />
            </If>

            <If when={ctrl.method() === "manual" && ctrl.isSkill()}>
              <AddPackageManualSkillView controller={ctrl} />
            </If>
          </View>
        </View>
      </Dialog>
    </If>
  );
}

/** Backwards-compatible alias for PluginsSkillsView. */
export function PluginAddDialog(props: {
  open: () => boolean;
  engine: () => AgentEngine;
  onClose: () => void;
}) {
  return (
    <AddPackageDialog
      open={props.open}
      kind="plugin"
      engine={props.engine}
      onClose={props.onClose}
    />
  );
}
