/**
 * PermissionSelector — Composer & Settings permission mode picker.
 *
 * Ported from upstream `components/new-chat/PermissionSelector.tsx`:
 *   - `chip` (default): bare borderless `h-[30px]` pill (`min-w-[72px] px-2.5` or `iconOnly` `w-[34px]`),
 *     hover reveals `border-default` + `composer-pill-bg`; `300px` popover (`RADIUS.xl`, `p-2`, `menu` shadow).
 *   - `field`: Settings full-width `h-9` (`dense`) / `h-10` pill (`border-default`, `settings-input-bg`,
 *     hover `surface-hover-soft`), chevron pushed to right edge (`marginLeft: "auto"`).
 *   - Danger tiers tint TEXT ONLY (never background):
 *       `auto` -> `perm-auto-selected-text`
 *       `bypassPermissions` -> `perm-bypass-selected-text`
 *   - Codex normalization: hides `acceptEdits` / `plan` and falls back to the first option.
 *   - Optional `confirmFullAccess`: prompts `FullAccessConfirmContent` via `requestConfirm` before
 *     upgrading into `bypassPermissions`.
 */
import { effect, keymap, linkedSignal, Text, View, type ViewRef } from "nsh";
import { Button, Popover } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { themeShadow } from "../../theme/elevation";
import { FONT, LINE_HEIGHT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine, PermissionMode } from "../../transport/types";
import { Icon } from "../Icon";
import { beatriceTooltip } from "../ui";
import {
  getPermissionModeTone,
  needsFullAccessConfirmation,
  normalizePermissionMode,
  permissionModeIcon,
  resolvePermissionOptions,
  type PermissionModeOption,
} from "./composerControlsModel";
import { confirmFullAccessUpgrade } from "./FullAccessConfirmContent";

export interface PermissionSelectorProps {
  permissionMode: PermissionMode;
  onPermissionModeChange: (mode: PermissionMode) => void;
  engine?: AgentEngine;
  capabilityModes?: readonly (PermissionMode | PermissionModeOption)[];
  disabled?: boolean;
  dense?: boolean;
  iconOnly?: boolean;
  visualVariant?: "default" | "create-agent";
  triggerVariant?: "chip" | "field";
  ariaContext?: string;
  disabledModes?: Partial<Record<PermissionMode, string>>;
  allowedModes?: readonly PermissionMode[];
  /** When true (default), upgrading into `bypassPermissions` prompts `FullAccessConfirmContent`. */
  confirmFullAccess?: boolean;
  testID?: string;
}

export function PermissionSelector(props: PermissionSelectorProps) {
  const optionRefs = new Map<PermissionMode, ViewRef>();
  const tokens = () => activeTheme().tokens;

  const engine = (): AgentEngine => props.engine ?? "claude-code";
  const isCreateAgent = () => props.visualVariant === "create-agent";
  const isField = () => props.triggerVariant === "field";
  const isIconOnly = () => Boolean(props.iconOnly) && !isField();
  const disabled = () => Boolean(props.disabled);
  const open = linkedSignal(() => {
    void disabled();
    return false;
  });
  const keyboardNavActive = linkedSignal(() => {
    void open();
    void disabled();
    return false;
  });

  // Upstream PermissionSelector.tsx:287-323: keyboard navigation (ArrowDown/ArrowUp/Home/End/Enter)
  // while the permission listbox is open, skipping disabled options.
  const focusedOptionId = linkedSignal<PermissionMode | null>(() => {
    if (!open() || disabled()) return null;
    const enabledList = options().filter((o) => !props.disabledModes?.[o.id]);
    const initial = enabledList.find((o) => o.id === effectiveMode()) ?? enabledList[0];
    return initial ? initial.id : null;
  });

  effect(() => {
    if (!open() || disabled()) return;
    const enabledList = () => options().filter((o) => !props.disabledModes?.[o.id]);

    const stepFocus = (kind: "down" | "up" | "home" | "end") => {
      const list = enabledList();
      if (list.length === 0) return;
      const curIdx = list.findIndex((o) => o.id === (focusedOptionId() ?? effectiveMode()));
      let nextIdx = 0;
      if (kind === "home") nextIdx = 0;
      else if (kind === "end") nextIdx = list.length - 1;
      else if (kind === "down") nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % list.length;
      else nextIdx = curIdx < 0 ? list.length - 1 : (curIdx - 1 + list.length) % list.length;
      const nextId = list[nextIdx].id;
      keyboardNavActive.set(true);
      focusedOptionId.set(nextId);
      optionRefs.get(nextId)?.focus();
    };

    const disposers: Array<() => void> = [];
    const bindKey = (combo: string, fn: () => void) => {
      try {
        disposers.push(keymap.bind(combo, fn, { when: "always", overFocused: true, scope: "app" }));
      } catch {
        // Ignore unsupported key bindings on hosts without keyboard
      }
    };
    bindKey("down", () => stepFocus("down"));
    bindKey("up", () => stepFocus("up"));
    bindKey("home", () => stepFocus("home"));
    bindKey("end", () => stepFocus("end"));
    bindKey("escape", () => open.set(false));
    bindKey("enter", () => {
      const list = enabledList();
      const target = list.find((o) => o.id === focusedOptionId()) ?? list[0];
      if (target) void handleSelectMode(target.id);
    });
    return () => {
      for (const unbind of disposers) unbind();
    };
  });

  const options = () =>
    resolvePermissionOptions({
      engine: engine(),
      capabilityModes: props.capabilityModes,
      allowedModes: props.allowedModes,
    });

  const effectiveMode = () =>
    options().length > 0 ? normalizePermissionMode(props.permissionMode, options()) : props.permissionMode;

  const currentOption = () => options().find((o) => o.id === effectiveMode());

  function labelOf(option: PermissionModeOption | undefined, fallbackId: PermissionMode): string {
    const id = option?.id ?? fallbackId;
    const key = `newChat.permissionSelector.modes.${engine()}.${id}.label`;
    const translated = tr(key);
    if (translated !== key) return translated;
    const fallbackKey = `newChat.permissionSelector.modes.claude-code.${id}.label`;
    const fallbackTr = tr(fallbackKey);
    return fallbackTr !== fallbackKey ? fallbackTr : (option?.displayName ?? fallbackId);
  }

  function descriptionOf(option: PermissionModeOption | undefined, fallbackId: PermissionMode): string {
    const id = option?.id ?? fallbackId;
    const key = `newChat.permissionSelector.modes.${engine()}.${id}.description`;
    const translated = tr(key);
    if (translated !== key) return translated;
    const fallbackKey = `newChat.permissionSelector.modes.claude-code.${id}.description`;
    const fallbackTr = tr(fallbackKey);
    return fallbackTr !== fallbackKey ? fallbackTr : (option?.description ?? "");
  }

  function toneColor(mode: PermissionMode, baseColor: string): string {
    const tone = getPermissionModeTone(mode);
    if (tone === "auto") return themeColor("perm-auto-selected-text", tokens().info);
    if (tone === "bypassPermissions") return themeColor("perm-bypass-selected-text", tokens().warning);
    return baseColor;
  }

  const triggerLabel = () => labelOf(currentOption(), effectiveMode());
  const triggerDescription = () => descriptionOf(currentOption(), effectiveMode());
  const triggerColor = () =>
    toneColor(effectiveMode(), themeColor("text-primary", tokens().textPrimary));
  const triggerAriaLabel = () => {
    const base = trVars("newChat.permissionSelector.triggerAria", { label: triggerLabel() });
    return props.ariaContext ? `${props.ariaContext}:${base}` : base;
  };

  async function handleSelectMode(next: PermissionMode): Promise<void> {
    if (props.disabledModes?.[next]) return;
    open.set(false);
    if (
      props.confirmFullAccess !== false &&
      needsFullAccessConfirmation(effectiveMode(), next)
    ) {
      const confirmed = await confirmFullAccessUpgrade();
      if (!confirmed) return;
    }
    props.onPermissionModeChange(next);
  }

  const triggerNode = (
    <Button
      testID={props.testID ?? "solo-permission-select"}
      disabled={disabled()}
      role="combobox"
      accessibilityLabel={triggerAriaLabel()}
      tooltip={
        triggerDescription()
          ? beatriceTooltip(triggerDescription(), undefined, "top")
          : undefined
      }
      hoverStyle={
        isField()
          ? { backgroundColor: themeColor("surface-hover-soft", tokens().surfaceHover) }
          : {
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("composer-pill-bg", tokens().surfaceCard),
            }
      }
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: isIconOnly() ? "center" : "flex-start",
        gap: SPACE["1"],
        borderRadius: RADIUS.full,
        borderWidth: 1,
        opacity: disabled() ? 0.5 : 1,
        ...(isField()
          ? {
              width: "100%",
              minWidth: 0,
              height: props.dense ? SPACE["9"] : SPACE["10"],
              paddingHorizontal: SPACE["3"],
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("settings-input-bg", tokens().surfaceCard),
            }
          : {
              height: 30,
              borderColor: open()
                ? themeColor("border-default", tokens().borderDefault)
                : "transparent",
              backgroundColor: open()
                ? themeColor("composer-pill-bg", tokens().surfaceCard)
                : "transparent",
              ...(isIconOnly()
                ? { width: 34, minWidth: 34, paddingHorizontal: 0 }
                : { minWidth: 72, maxWidth: 200, paddingHorizontal: SPACE["2.5"] }),
            }),
      }}
    >
      <Icon
        name={permissionModeIcon(effectiveMode())}
        size={isCreateAgent() ? 11 : props.dense ? 13 : 14}
        color={triggerColor()}
      />
      <If when={!isIconOnly()}>
        <Text
          style={{
            minWidth: 0,
            flexShrink: 1,
            fontSize: isCreateAgent() || props.dense ? FONT.xs : FONT["13"],
            fontWeight: WEIGHT.normal,
            color: triggerColor(),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {triggerLabel()}
        </Text>
        <View style={{ paddingTop: 2, marginLeft: isField() ? "auto" : 0, flexShrink: 0 }}>
          <Icon
            name="chevron-down"
            size={isCreateAgent() ? 8 : props.dense ? 13 : 14}
            color={triggerColor()}
          />
        </View>
      </If>
    </Button>
  );

  return (
    <Popover
      open={open() && !disabled()}
      placement={isField() ? "bottom" : "top"}
      align={isField() ? "end" : "start"}
      offset={SPACE["1"]}
      margin={SPACE["2"]}
      onOpenChange={({ open: next }) => open.set(disabled() ? false : next)}
      onOpen={() => {
        const target = focusedOptionId() ?? effectiveMode();
        optionRefs.get(target)?.focus();
      }}
      trigger={triggerNode}
      popupStyle={{
        width: isField() ? 280 : 300,
        borderRadius: RADIUS.xl,
        borderWidth: 1,
        borderColor: themeColor("model-dropdown-border", tokens().borderDefault),
        backgroundColor: themeColor("model-dropdown-bg", tokens().surfaceElevated),
        ...(isField() ? {} : { boxShadow: themeShadow("menu") }),
        padding: SPACE["2"],
      }}
    >
      <View testID="permission-selector-panel" role="listbox" style={{ gap: SPACE["0.5"] }}>
        <Each of={options()} key={(opt) => opt.id}>
          {(opt) => {
            const isSelected = () => effectiveMode() === opt().id;
            const disabledReason = () => props.disabledModes?.[opt().id];
            const rowTextColor = () =>
              isSelected() || opt().id === "bypassPermissions"
                ? toneColor(opt().id, themeColor("model-item-text", tokens().textPrimary))
                : themeColor("model-item-text", tokens().textPrimary);
            const checkColor = () => {
              const tone = getPermissionModeTone(opt().id);
              return tone
                ? toneColor(opt().id, themeColor("model-item-check", tokens().accentBg))
                : themeColor("model-item-check", tokens().accentBg);
            };
            const tipText = () => disabledReason() ?? descriptionOf(opt(), opt().id);

            return (
              <Button
                testID={`permission-option-${opt().id}`}
                ref={(el: ViewRef | null) => {
                  if (el) optionRefs.set(opt().id, el);
                  else optionRefs.delete(opt().id);
                }}
                role="option"
                disabled={Boolean(disabledReason()) && !isSelected()}
                accessibilityLabel={labelOf(opt(), opt().id)}
                tooltip={tipText() ? beatriceTooltip(tipText(), undefined, "right") : undefined}
                onPress={() => {
                  void handleSelectMode(opt().id);
                }}
                hoverStyle={{
                  backgroundColor: themeColor("model-item-hover", tokens().surfaceHover),
                }}
                style={{
                  width: "100%",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE["3"],
                  paddingHorizontal: SPACE["3"],
                  paddingVertical: SPACE["2"],
                  borderRadius: RADIUS.lg,
                  backgroundColor:
                    keyboardNavActive() && focusedOptionId() === opt().id
                      ? themeColor("model-item-hover", tokens().surfaceHover)
                      : "transparent",
                  opacity: disabledReason() ? 0.45 : 1,
                }}
              >
                <Icon name={permissionModeIcon(opt().id)} size={17} color={rowTextColor()} />
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: FONT.sm,
                    lineHeight: LINE_HEIGHT.sm,
                    fontWeight: isSelected() ? WEIGHT.medium : WEIGHT.normal,
                    color: rowTextColor(),
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {labelOf(opt(), opt().id)}
                </Text>
                <If when={isSelected()}>
                  <Icon name="check" size={13} color={checkColor()} />
                </If>
              </Button>
            );
          }}
        </Each>
      </View>
    </Popover>
  );
}
