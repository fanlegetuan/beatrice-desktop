/**
 * [INPUT]:  `AddPackageController`.
 * [OUTPUT]: Sub-views for `AddPackageDialog`: `AddPackageConflictBanner`, `AddPackageChooserView`,
 *           `AddPackageLocalView`, `AddPackageUrlView`, and `AddPackageManualSkillView`.
 * [POS]:    `src/features/solo/`, method panel subcomponents for `AddPackageDialog.tsx`.
 */
import { Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AddPackageController } from "./addPackageController";

function focusRingBorder(focused: boolean): string {
  const tokens = activeTheme().tokens;
  return focused
    ? themeColor("focus-ring", "#6c87c4")
    : themeColor("border-default", tokens.borderDefault);
}

/** Inline conflict banner offering overwrite or cancel when a same-name package already exists. */
export function AddPackageConflictBanner(props: { controller: AddPackageController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <If when={Boolean(ctrl.conflict())}>
      <View
        testID="add-pkg-conflict-banner"
        style={{
          marginBottom: 12,
          padding: 12,
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          gap: 8,
        }}
      >
        <Text style={{ fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
          {trVars("addPkg.conflictOne", { noun: ctrl.noun(), name: ctrl.conflict()?.name ?? "" })}
        </Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button
            testID="add-pkg-conflict-overwrite"
            onPress={() => ctrl.conflict()?.overwrite()}
            style={{
              height: 28,
              paddingHorizontal: 12,
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("addPkg.overwrite")}
            </Text>
          </Button>
          <Button
            onPress={() => ctrl.conflict.set(null)}
            style={{
              height: 28,
              paddingHorizontal: 12,
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {tr("common.cancel")}
            </Text>
          </Button>
        </View>
      </View>
    </If>
  );
}

/** Method chooser cards (`#05` 3 cards for Plugin, `#08` 4 cards for Skill). */
export function AddPackageChooserView(props: { controller: AddPackageController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <View style={{ gap: 12 }}>
      <Each of={ctrl.chooserItems()} key={(item) => item.key}>
        {(item) => (
          <Button
            testID={item().testID}
            onPress={() => ctrl.selectMethod(item().key)}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              paddingHorizontal: 16,
              paddingVertical: 14,
              borderRadius: RADIUS.xl,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              flexDirection: "row",
              alignItems: "center",
              gap: 16,
            }}
          >
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: RADIUS.lg,
                backgroundColor: themeColor("settings-btn-secondary-bg", tokens().surfaceChip),
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Icon name={item().icon} size={16} color={themeColor("text-secondary", tokens().textSecondary)} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text
                style={{
                  fontSize: 15,
                  lineHeight: 20,
                  fontWeight: WEIGHT.medium,
                  color: themeColor("text-primary", tokens().textPrimary),
                }}
              >
                {item().title}
              </Text>
              <Text
                style={{
                  fontSize: FONT["13"],
                  lineHeight: 19,
                  color: themeColor("text-secondary", tokens().textSecondary),
                }}
              >
                {item().hint}
              </Text>
            </View>
            <Icon name="chevron-right" size={16} color={themeColor("text-tertiary", tokens().textTertiary)} />
          </Button>
        )}
      </Each>
    </View>
  );
}

/** Local import view: pick folder or `.zip` archive. */
export function AddPackageLocalView(props: { controller: AddPackageController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <View testID="add-pkg-local-view" style={{ gap: 16 }}>
      <Text style={{ fontSize: FONT["13"], lineHeight: 20, color: themeColor("text-secondary", tokens().textSecondary) }}>
        {ctrl.localDesc()}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button
          testID="add-pkg-pick-folder"
          disabled={ctrl.busy()}
          onPress={() => void ctrl.handleFolderPick()}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 36,
            paddingHorizontal: 16,
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("addPkg.pickFolder")}
          </Text>
        </Button>
        <Button
          testID="add-pkg-pick-zip"
          disabled={ctrl.busy()}
          onPress={() => void ctrl.handleZipImport()}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 36,
            paddingHorizontal: 16,
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("addPkg.pickZip")}
          </Text>
        </Button>
      </View>
      <If when={Boolean(ctrl.folderHint())}>
        <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {ctrl.folderHint()}
        </Text>
      </If>
      <If when={Boolean(ctrl.errorText())}>
        <Text style={{ fontSize: FONT["13"], color: tokens().destructive }}>{ctrl.errorText()}</Text>
      </If>
    </View>
  );
}

/** URL import form (`#06`). */
export function AddPackageUrlView(props: { controller: AddPackageController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <View testID="add-pkg-url-view" style={{ gap: 10 }}>
      <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
        {tr("addPkg.fieldUrl")}
      </Text>
      <View
        style={{
          height: 44,
          borderRadius: RADIUS.full,
          borderWidth: ctrl.urlFocused() ? 1.5 : 1,
          borderColor: focusRingBorder(ctrl.urlFocused()),
          backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
          paddingHorizontal: 16,
          justifyContent: "center",
        }}
      >
        <Input
          autoCorrect={false}
          testID="add-pkg-url-input"
          autoFocus
          value={ctrl.urlDraft()}
          placeholder={ctrl.urlPlaceholder()}
          onFocus={() => ctrl.urlFocused.set(true)}
          onBlur={() => ctrl.urlFocused.set(false)}
          onChange={({ value }) => ctrl.urlDraft.set(value)}
          style={{
            borderWidth: 0,
            backgroundColor: "transparent",
            paddingHorizontal: 0,
            paddingVertical: 0,
            fontSize: FONT.sm,
            color: themeColor("settings-input-text", tokens().textPrimary),
            placeholderColor: themeColor("settings-input-placeholder", tokens().textTertiary),
            caretColor: tokens().accentBg,
          }}
        />
      </View>
      <Text style={{ fontSize: FONT.xs, lineHeight: 18, color: themeColor("text-secondary", tokens().textSecondary) }}>
        {ctrl.urlHint()}
      </Text>

      <If when={Boolean(ctrl.errorText())}>
        <Text testID="add-pkg-url-error" style={{ fontSize: FONT["13"], color: tokens().destructive }}>
          {ctrl.errorText()}
        </Text>
      </If>

      <View style={{ marginTop: 12, flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button
          testID="add-pkg-url-cancel"
          onPress={() => ctrl.handleClose()}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 36,
            minWidth: 74,
            paddingHorizontal: 18,
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("common.cancel")}
          </Text>
        </Button>
        <Button
          testID="add-pkg-url-submit"
          disabled={!ctrl.urlDraft().trim() || ctrl.busy()}
          onPress={() => void ctrl.handleUrlSubmit()}
          hoverStyle={{ opacity: 0.9 }}
          style={{
            height: 36,
            minWidth: 74,
            paddingHorizontal: 18,
            borderRadius: RADIUS.full,
            backgroundColor:
              ctrl.urlDraft().trim() && !ctrl.busy()
                ? themeColor("lightbox-cta-bg", tokens().accentBg)
                : themeColor("surface-chip", tokens().surfaceChip),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              fontSize: FONT["13"],
              fontWeight: WEIGHT.medium,
              color:
                ctrl.urlDraft().trim() && !ctrl.busy()
                  ? themeColor("lightbox-cta-fg", tokens().accentFg)
                  : themeColor("text-tertiary", tokens().textTertiary),
            }}
          >
            {ctrl.busy() ? tr("addPkg.submitImporting") : tr("addPkg.submitImport")}
          </Text>
        </Button>
      </View>
    </View>
  );
}

/** Manual Skill creation form (`#09`): Name, Description, and prefilled `SKILL.md` editor. */
export function AddPackageManualSkillView(props: { controller: AddPackageController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <View testID="add-pkg-manual-view" style={{ gap: 14 }}>
      {/* Name */}
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("addPkg.fieldName")}
        </Text>
        <View
          style={{
            height: 44,
            borderRadius: RADIUS.full,
            borderWidth: ctrl.skillNameFocused() ? 1.5 : 1,
            borderColor:
              ctrl.skillNameDraft().trim() && !ctrl.validSkillName()
                ? tokens().destructive
                : focusRingBorder(ctrl.skillNameFocused()),
            backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
            paddingHorizontal: 16,
            justifyContent: "center",
          }}
        >
          <Input
            autoCorrect={false}
            testID="skill-new-name"
            autoFocus
            value={ctrl.skillNameDraft()}
            placeholder=""
            onFocus={() => ctrl.skillNameFocused.set(true)}
            onBlur={() => ctrl.skillNameFocused.set(false)}
            onChange={({ value }) => ctrl.skillNameDraft.set(value)}
            style={{
              borderWidth: 0,
              backgroundColor: "transparent",
              paddingHorizontal: 0,
              paddingVertical: 0,
              fontSize: FONT.sm,
              color: themeColor("settings-input-text", tokens().textPrimary),
              caretColor: tokens().accentBg,
            }}
          />
        </View>
        <Text
          style={{
            fontSize: FONT.xs,
            lineHeight: 17,
            color:
              ctrl.skillNameDraft().trim() && !ctrl.validSkillName()
                ? tokens().destructive
                : themeColor("text-secondary", tokens().textSecondary),
          }}
        >
          {ctrl.skillNameDraft().trim() && !ctrl.validSkillName()
            ? tr("addPkg.fieldNameError")
            : tr("addPkg.fieldNameHint")}
        </Text>
      </View>

      {/* Description */}
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
          {tr("addPkg.fieldDescription")}
        </Text>
        <View
          style={{
            height: 44,
            borderRadius: RADIUS.full,
            borderWidth: ctrl.skillDescFocused() ? 1.5 : 1,
            borderColor: focusRingBorder(ctrl.skillDescFocused()),
            backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
            paddingHorizontal: 16,
            justifyContent: "center",
          }}
        >
          <Input
            autoCorrect={false}
            testID="skill-new-desc"
            value={ctrl.skillDescDraft()}
            placeholder=""
            onFocus={() => ctrl.skillDescFocused.set(true)}
            onBlur={() => ctrl.skillDescFocused.set(false)}
            onChange={({ value }) => ctrl.skillDescDraft.set(value)}
            style={{
              borderWidth: 0,
              backgroundColor: "transparent",
              paddingHorizontal: 0,
              paddingVertical: 0,
              fontSize: FONT.sm,
              color: themeColor("settings-input-text", tokens().textPrimary),
              caretColor: tokens().accentBg,
            }}
          />
        </View>
        <Text style={{ fontSize: FONT.xs, lineHeight: 17, color: themeColor("text-secondary", tokens().textSecondary) }}>
          {tr("addPkg.fieldDescriptionHint")}
        </Text>
      </View>

      {/* SKILL.md */}
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
          SKILL.md
        </Text>
        <View
          style={{
            height: 240,
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: themeColor("settings-input-border", tokens().borderDefault),
            backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
            paddingHorizontal: 14,
            paddingVertical: 10,
          }}
        >
          <Input
            autoCorrect={false}
            testID="skill-new-content"
            multiline
            value={ctrl.skillContentDraft()}
            onChange={({ value }) => ctrl.skillContentDraft.set(value)}
            style={{
              flex: 1,
              minHeight: 216,
              borderWidth: 0,
              backgroundColor: "transparent",
              paddingHorizontal: 0,
              paddingVertical: 0,
              fontSize: FONT.xs,
              lineHeight: 18,
              color: themeColor("settings-input-text", tokens().textPrimary),
              caretColor: tokens().accentBg,
            }}
          />
        </View>
      </View>

      <If when={Boolean(ctrl.errorText())}>
        <Text style={{ fontSize: FONT["13"], color: tokens().destructive }}>{ctrl.errorText()}</Text>
      </If>

      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button
          testID="add-pkg-manual-cancel"
          onPress={() => ctrl.handleClose()}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 36,
            minWidth: 74,
            paddingHorizontal: 18,
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("common.cancel")}
          </Text>
        </Button>
        <Button
          testID="skill-new-submit"
          disabled={!ctrl.canSubmitManual()}
          onPress={() => void ctrl.handleManualSubmit()}
          hoverStyle={{ opacity: 0.9 }}
          style={{
            height: 36,
            minWidth: 74,
            paddingHorizontal: 18,
            borderRadius: RADIUS.full,
            backgroundColor: ctrl.canSubmitManual()
              ? themeColor("lightbox-cta-bg", tokens().accentBg)
              : themeColor("surface-chip", tokens().surfaceChip),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              fontSize: FONT["13"],
              fontWeight: WEIGHT.medium,
              color: ctrl.canSubmitManual()
                ? themeColor("lightbox-cta-fg", tokens().accentFg)
                : themeColor("text-tertiary", tokens().textTertiary),
            }}
          >
            {tr("addPkg.submitCreate")}
          </Text>
        </Button>
      </View>
    </View>
  );
}
