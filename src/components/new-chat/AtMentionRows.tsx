/**
 * [INPUT]:  `AtMentionController` and reactive row getters (`AtMentionEntry` / `ComposerPlusQuickAction`).
 * [OUTPUT]: `AtMentionSectionHeader`, `AtMentionQuickActionRow`, `AtMentionEntryRow`, and
 *           `AtMentionReferenceDirsSection` for `AtMentionPanel.tsx`.
 * [POS]:    `src/components/new-chat/`, row and reference-directory subcomponents for `AtMentionPanel.tsx`.
 */
import { Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { Icon, type IconName } from "../Icon";
import { beatriceTooltip } from "../ui";
import type { AtMentionController, ComposerPlusQuickAction } from "./atMentionController";
import { extraDirBasename, isAtMentionEntryDisabled, type AtMentionEntry } from "./composerPalettesModel";

export function AtMentionSectionHeader(props: { title: string }) {
  const tokens = () => activeTheme().tokens;
  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 6, paddingBottom: 4 }}>
      <Text
        style={{
          fontSize: FONT.xs,
          fontWeight: WEIGHT.medium,
          lineHeight: 16,
          color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
        }}
      >
        {props.title}
      </Text>
    </View>
  );
}

export function AtMentionQuickActionRow(props: {
  controller: AtMentionController;
  action: () => ComposerPlusQuickAction;
  flatIndex: () => number;
}) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  const getAction = props.action;
  const isFocused = () => ctrl.focusedIndex() === props.flatIndex();
  const disabled = () => Boolean(getAction().disabled);
  const isCheckbox = () => getAction().checked !== undefined;
  const isChecked = () => getAction().checked === true;
  const emphasized = () => Boolean(getAction().emphasized && isChecked());

  return (
    <Button
      testID={getAction().testID}
      disabled={disabled()}
      role={isCheckbox() ? "menuitemcheckbox" : "menuitem"}
      accessibilityLabel={
        getAction().disabledReason
          ? `${getAction().label}: ${getAction().disabledReason}`
          : getAction().label
      }
      accessibilityState={{
        disabled: disabled(),
        ...(isCheckbox() ? { checked: isChecked() } : {}),
      }}
      tooltip={
        disabled() && getAction().disabledReason
          ? beatriceTooltip(getAction().disabledReason!, undefined, "right")
          : undefined
      }
      onMouseEnter={() => {
        if (!disabled()) ctrl.setFocusedIndex(props.flatIndex());
      }}
      onPress={() => {
        if (!disabled()) getAction().onSelect();
      }}
      hoverStyle={
        disabled()
          ? undefined
          : { backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover) }
      }
      activeStyle={disabled() ? undefined : { opacity: 0.78 }}
      style={{
        width: "100%",
        height: 38,
        paddingHorizontal: 10,
        borderRadius: RADIUS.lg,
        backgroundColor:
          !disabled() && isFocused()
            ? themeColor("cmd-palette-item-hover", tokens().surfaceHover)
            : "transparent",
        opacity: disabled() ? 0.45 : 1,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2.5"],
      }}
    >
      <Icon
        name={getAction().icon}
        size={16}
        color={
          emphasized()
            ? themeColor("warning-accent", tokens().warning)
            : themeColor("cmd-palette-item-icon", tokens().textSecondary)
        }
      />
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: FONT.sm,
          fontWeight: isChecked() ? WEIGHT.medium : WEIGHT.normal,
          color: emphasized()
            ? themeColor("warning-accent", tokens().warning)
            : themeColor("cmd-palette-item-text", tokens().textPrimary),
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {getAction().label}
      </Text>
      <If when={Boolean(getAction().disabledReason) && disabled()}>
        <Text
          testID={`${getAction().testID}-reason`}
          style={{
            maxWidth: 180,
            flexShrink: 0,
            fontSize: FONT.xs,
            color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {getAction().disabledReason ?? ""}
        </Text>
      </If>
      <If when={isCheckbox() && isChecked()}>
        <View testID={`${getAction().testID}-check`} style={{ flexShrink: 0 }}>
          <Icon name="check" size={13} color={themeColor("model-item-check", tokens().accentBg)} />
        </View>
      </If>
    </Button>
  );
}

export function AtMentionEntryRow(props: {
  controller: AtMentionController;
  entry: () => AtMentionEntry;
  flatIndex: () => number;
}) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  const getEntry = props.entry;
  const isFocused = () => ctrl.focusedIndex() === props.flatIndex();
  const disabled = () => isAtMentionEntryDisabled(getEntry());

  const iconName = (): IconName => {
    const entry = getEntry();
    return entry.kind === "action"
      ? entry.id === "add-files"
        ? "paperclip"
        : "folder-plus"
      : entry.kind === "plugin"
        ? "plug"
        : entry.kind === "session"
          ? "history"
          : entry.isDir
            ? "folder"
            : "file-code";
  };

  const label = () => {
    const entry = getEntry();
    return entry.kind === "action"
      ? tr(entry.labelKey)
      : entry.kind === "plugin"
        ? entry.name
        : entry.kind === "session"
          ? entry.title
          : entry.isDir
            ? `${entry.name}/`
            : entry.name;
  };

  const meta = () => {
    const entry = getEntry();
    if (entry.kind === "action") return entry.disabledReason ?? "";
    if (entry.kind === "plugin") return entry.disabledReason ?? tr("extraDirs.pluginAgentInvoked");
    if (entry.kind === "session") return tr("newChat.atMention.task");
    const slash = entry.relPath.lastIndexOf("/");
    return slash >= 0 ? entry.relPath.slice(0, slash) : "";
  };

  const testId = () => {
    const entry = getEntry();
    return entry.kind === "file"
      ? `composer-mention-item-${entry.name}`
      : entry.kind === "action"
        ? `at-mention-action-${entry.id}`
        : entry.kind === "plugin"
          ? `at-mention-plugin-${entry.name}`
          : `at-mention-session-${entry.sessionId}`;
  };

  return (
    <Button
      testID={testId()}
      disabled={disabled()}
      onMouseEnter={() => {
        if (!disabled()) ctrl.setFocusedIndex(props.flatIndex());
      }}
      onPress={() => ctrl.handleSelectEntry(getEntry())}
      hoverStyle={
        disabled()
          ? undefined
          : { backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover) }
      }
      activeStyle={disabled() ? undefined : { opacity: 0.78 }}
      style={{
        width: "100%",
        height: getEntry().kind === "action" ? 38 : 42,
        paddingHorizontal: 10,
        borderRadius: RADIUS.lg,
        backgroundColor:
          !disabled() && isFocused()
            ? themeColor("cmd-palette-item-hover", tokens().surfaceHover)
            : "transparent",
        opacity: disabled() ? 0.45 : 1,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["2.5"],
      }}
    >
      <Icon name={iconName()} size={16} color={themeColor("cmd-palette-item-icon", tokens().textSecondary)} />
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: getEntry().kind === "action" ? FONT.sm : FONT["13"],
          fontWeight: WEIGHT.normal,
          color: themeColor("cmd-palette-item-text", tokens().textPrimary),
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {label()}
      </Text>
      <If when={Boolean(meta())}>
        <Text
          style={{
            maxWidth: 220,
            flexShrink: 0,
            fontSize: FONT.xs,
            fontWeight: WEIGHT.normal,
            color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {meta()}
        </Text>
      </If>
    </Button>
  );
}

/** Reference directories (read-only) section inside embedded `+` popover, including inline add-dir form. */
export function AtMentionReferenceDirsSection(props: { controller: AtMentionController }) {
  const tokens = () => activeTheme().tokens;
  const ctrl = props.controller;
  return (
    <If when={ctrl.embedded() && Boolean(ctrl.props.onAddReferenceDir)}>
      <AtMentionSectionHeader title={tr("extraDirs.sectionTitle")} />
      <If
        when={ctrl.refDirs().length > 0}
        else={
          <View style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", tokens().textTertiary) }}>
              {tr("extraDirs.empty")}
            </Text>
          </View>
        }
      >
        <View style={{ gap: 2 }}>
          <Each of={ctrl.refDirs()} key={(p) => p}>
            {(dirPath) => {
              const hovered = () => ctrl.hoveredRefDir() === dirPath();
              return (
                <View
                  testID={`extra-dir-row-${extraDirBasename(dirPath())}`}
                  onMouseEnter={() => ctrl.hoveredRefDir.set(dirPath())}
                  onMouseLeave={() => {
                    if (ctrl.hoveredRefDir() === dirPath()) ctrl.hoveredRefDir.set(null);
                  }}
                  style={{
                    height: 44,
                    paddingHorizontal: 10,
                    borderRadius: RADIUS.lg,
                    backgroundColor: hovered()
                      ? themeColor("cmd-palette-item-hover", tokens().surfaceHover)
                      : "transparent",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["2"],
                  }}
                >
                  <Icon name="folder-plus" size={16} color={themeColor("text-tertiary", tokens().textTertiary)} />
                  <View tooltip={beatriceTooltip(dirPath(), undefined, "top")} style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      style={{
                        fontSize: FONT["13"],
                        color: themeColor("cmd-palette-item-text", tokens().textPrimary),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {extraDirBasename(dirPath())}
                    </Text>
                  </View>
                  <If when={Boolean(ctrl.props.onRemoveReferenceDir) && hovered()}>
                    <Button
                      testID={`extra-dir-remove-${extraDirBasename(dirPath())}`}
                      accessibilityLabel={trVars("extraDirs.remove", {
                        name: extraDirBasename(dirPath()),
                      })}
                      onPress={() => ctrl.props.onRemoveReferenceDir?.(dirPath())}
                      hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                      activeStyle={{ opacity: 0.75 }}
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: RADIUS.full,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="x" size={12} color={themeColor("cmd-palette-item-text", tokens().textPrimary)} />
                    </Button>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <If
        when={ctrl.addingDirMode()}
        else={
          <If when={ctrl.view().addDirEntry}>
            {(dirEntry) => (
              <AtMentionEntryRow
                controller={ctrl}
                entry={dirEntry}
                flatIndex={() =>
                  ctrl.view().addEntries.length +
                  ctrl.quickActions().length +
                  ctrl.view().pluginEntries.length
                }
              />
            )}
          </If>
        }
      >
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 6,
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1.5"],
          }}
        >
          <View
            style={{
              flex: 1,
              minWidth: 0,
              height: 30,
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
              paddingHorizontal: SPACE["2.5"],
              justifyContent: "center",
            }}
          >
            <View
              style={{ flex: 1, minWidth: 0 }}
              onKeyDown={(e) => {
                if (e.key === "Escape") ctrl.cancelAddDir();
              }}
            >
              <Input
                autoCorrect={false}
                testID="extra-dir-add-input"
                autoFocus
                value={ctrl.dirDraft()}
                placeholder={tr("extraDirs.addPromptPlaceholder")}
                onChange={({ value }) => ctrl.dirDraft.set(value)}
                onCompositionChange={({ composing }) => ctrl.dirImeComposing.set(composing)}
                onSubmit={() => void ctrl.submitNewReferenceDir()}
                style={{
                  width: "100%",
                  backgroundColor: "transparent",
                  borderWidth: 0,
                  paddingHorizontal: 0,
                  paddingVertical: 0,
                  fontSize: FONT.xs,
                  color: themeColor("cmd-palette-item-text", tokens().textPrimary),
                  placeholderColor: themeColor("text-placeholder", tokens().textTertiary),
                }}
              />
            </View>
          </View>
          <Button
            testID="extra-dir-add-confirm-btn"
            onPress={() => void ctrl.submitNewReferenceDir()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            activeStyle={{ opacity: 0.75 }}
            style={{
              width: 26,
              height: 26,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="check" size={13} color={themeColor("cmd-palette-item-text", tokens().textPrimary)} />
          </Button>
          <Button
            testID="extra-dir-add-cancel-btn"
            onPress={() => ctrl.cancelAddDir()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            activeStyle={{ opacity: 0.75 }}
            style={{
              width: 26,
              height: 26,
              borderRadius: RADIUS.full,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="x" size={13} color={themeColor("cmd-palette-item-meta", tokens().textSecondary)} />
          </Button>
        </View>
      </If>
    </If>
  );
}
