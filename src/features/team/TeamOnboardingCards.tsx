/**
 * INPUT:  Onboarding wizard signals and callbacks from `TeamOnboardingView.tsx`, company templates
 *         (`teamTemplates`), and Server model catalog (`capabilitiesByEngine`).
 * OUTPUT: Presentation cards and pill controls (`FieldRow`, `SegmentedPillControl`,
 *         `TeamOnboardingStartCard`, `TeamOnboardingNameCard`, `TeamOnboardingAssistantCard`)
 *         for the full-page `新建团队空间` onboarding wizard (`#51–#52`).
 * POS:    Decomposed section cards for `TeamOnboardingView.tsx` (`src/features/team/`).
 */
import { Scroll, Text, View, type JSX, type Signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { ModelCatalogNotice } from "../../components/new-chat/ModelCatalogNotice";
import { ModelSelector } from "../../components/new-chat/ModelSelector";
import { AppPopover, AppSwitch } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import { capabilitiesByEngine } from "../../state/appStore";
import { teamTemplates } from "../../state/teamTemplatesStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { TeamAvatarBadge } from "./TeamNavBits";
import {
  TEAM_ONBOARDING_SEARCH_FROM,
  type OnboardingTemplateContentItem,
} from "./teamOnboardingModel";

function cardSurface() {
  const tokens = activeTheme().tokens;
  return {
    borderRadius: RADIUS["2xl"],
    borderWidth: 1,
    borderColor: themeColor("settings-theme-card-border", tokens.borderSubtle),
    backgroundColor: themeColor("settings-theme-card-bg", tokens.surfaceCard),
  };
}

function dividerStyle() {
  const tokens = activeTheme().tokens;
  return {
    height: 1,
    width: "100%" as const,
    backgroundColor: themeColor("settings-theme-card-border", tokens.borderSubtle),
  };
}

function pillInputStyle() {
  const tokens = activeTheme().tokens;
  return {
    height: 40,
    paddingHorizontal: SPACE["3.5"],
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: themeColor("settings-input-border", tokens.chatInputBorder),
    backgroundColor: themeColor("settings-input-bg", tokens.chatInputBg),
    fontSize: FONT["13"],
    color: themeColor("settings-input-text", tokens.textPrimary),
    placeholderColor: themeColor("settings-input-placeholder", tokens.textTertiary),
    caretColor: themeColor("caret-accent", tokens.accentBg),
  };
}

function sectionHeadingStyle() {
  const tokens = activeTheme().tokens;
  return {
    fontSize: FONT.sm,
    fontWeight: WEIGHT.semibold,
    color: themeColor("text-primary", tokens.textPrimary),
    paddingHorizontal: SPACE["1"],
  };
}

export function FieldRow(props: { label: string; hint?: string; children: JSX.Element }) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      style={{
        paddingHorizontal: SPACE["4"],
        paddingVertical: SPACE["3.5"],
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE["4"],
      }}
    >
      <View style={{ width: 184, flexShrink: 0, gap: 2 }}>
        <Text
          style={{
            fontSize: FONT.sm,
            fontWeight: WEIGHT.normal,
            color: themeColor("text-primary", tokens().textPrimary),
          }}
        >
          {props.label}
        </Text>
        <If when={Boolean(props.hint)}>
          <Text style={{ fontSize: FONT["11"], color: themeColor("text-tertiary", tokens().textTertiary) }}>
            {props.hint ?? ""}
          </Text>
        </If>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>{props.children}</View>
    </View>
  );
}

export function SegmentedPillControl<T extends string>(props: {
  options: ReadonlyArray<{ value: T; label: string; testID: string }>;
  value: () => T;
  disabled?: () => boolean;
  onChange: (next: T) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        padding: 3,
        borderRadius: RADIUS.full,
        backgroundColor: themeColor("surface-chip", tokens().surfaceChip),
        gap: 2,
        opacity: props.disabled?.() ? 0.55 : 1,
      }}
    >
      {props.options.map((opt) => {
        const selected = () => props.value() === opt.value;
        return (
          <Button
            testID={opt.testID}
            disabled={props.disabled?.()}
            onPress={() => props.onChange(opt.value)}
            hoverStyle={
              selected()
                ? undefined
                : { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }
            }
            style={{
              height: 30,
              paddingHorizontal: SPACE["3.5"],
              borderRadius: RADIUS.full,
              backgroundColor: selected()
                ? themeColor("surface-elevated", tokens().surfaceElevated)
                : "transparent",
              boxShadow: selected() ? themeShadow("chipRaised") : undefined,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: FONT["13"],
                fontWeight: selected() ? WEIGHT.medium : WEIGHT.normal,
                color: selected()
                  ? themeColor("text-primary", tokens().textPrimary)
                  : themeColor("text-secondary", tokens().textSecondary),
              }}
            >
              {opt.label}
            </Text>
          </Button>
        );
      })}
    </View>
  );
}

export function TeamOnboardingStartCard(props: {
  templateId: Signal<string>;
  startPickerOpen: Signal<boolean>;
  templateSearch: Signal<string>;
  selectedItemKeys: Signal<string[]>;
  locked: () => boolean;
  filteredTemplates: () => ReturnType<typeof teamTemplates>;
  selectedTemplate: () => ReturnType<typeof teamTemplates>[number] | null;
  previewItems: () => OnboardingTemplateContentItem[];
  selectedKeySet: () => Set<string>;
  onToggleTemplateItemKey: (key: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View testID="team-onboarding-start-section" style={cardSurface()}>
      <FieldRow
        label={tr("team.onboarding.startTitle")}
        hint={
          props.selectedTemplate() && teamTemplates().length > 0
            ? trVars("team.onboarding.libraryCount", { count: teamTemplates().length })
            : undefined
        }
      >
        <AppPopover
          testID="team-onboarding-start-popover"
          open={props.startPickerOpen()}
          onOpenChange={({ open }) => props.startPickerOpen.set(open)}
          placement="bottom"
          align="start"
          offset={6}
          popupStyle={{ width: 420, padding: SPACE["1.5"] }}
          trigger={
            <Button
              testID="team-onboarding-start-trigger"
              disabled={props.locked()}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 40,
                width: "100%",
                maxWidth: 420,
                paddingHorizontal: SPACE["3"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["2"],
                opacity: props.locked() ? 0.5 : 1,
              }}
            >
              <Icon
                name={props.selectedTemplate() ? "layout-template" : "plus"}
                size={15}
                color={themeColor("text-secondary", tokens().textSecondary)}
              />
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: FONT["13"],
                  color: themeColor("text-primary", tokens().textPrimary),
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {props.selectedTemplate()?.name ?? tr("team.onboarding.blank")}
              </Text>
              <Icon name="chevron-down" size={14} color={themeColor("text-tertiary", tokens().textTertiary)} />
            </Button>
          }
        >
          <View style={{ gap: SPACE["1"] }}>
            <If when={teamTemplates().length >= TEAM_ONBOARDING_SEARCH_FROM}>
              <Input
                autoCorrect={false}
                testID="team-onboarding-tpl-search"
                disabled={props.locked()}
                value={props.templateSearch()}
                placeholder={tr("team.onboarding.searchTemplates")}
                onChange={({ value }) => props.templateSearch.set(value)}
                style={{
                  height: 32,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  backgroundColor: themeColor("surface", tokens().surface),
                  fontSize: FONT.xs,
                  color: themeColor("text-primary", tokens().textPrimary),
                  placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
                }}
              />
            </If>
            <Scroll style={{ maxHeight: 260 }}>
              <View style={{ gap: 2 }}>
                <Button
                  testID="team-onboarding-tpl-blank"
                  disabled={props.locked()}
                  onPress={() => {
                    props.templateId.set("");
                    props.startPickerOpen.set(false);
                  }}
                  hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                  style={{
                    height: 34,
                    paddingHorizontal: SPACE["2.5"],
                    borderRadius: RADIUS.md,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE["2"],
                  }}
                >
                  <Icon name="plus" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                  <Text style={{ flex: 1, fontSize: FONT["13"], color: themeColor("text-primary", tokens().textPrimary) }}>
                    {tr("team.onboarding.blank")}
                  </Text>
                  <If when={props.templateId() === ""}>
                    <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                  </If>
                </Button>
                <Each of={props.filteredTemplates()} key={(t) => t.id}>
                  {(tpl) => {
                    const selected = () => props.templateId() === tpl().id;
                    return (
                      <Button
                        testID={`team-onboarding-tpl-${tpl().id}`}
                        disabled={props.locked()}
                        onPress={() => {
                          props.templateId.set(tpl().id);
                          props.startPickerOpen.set(false);
                        }}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{
                          height: 34,
                          paddingHorizontal: SPACE["2.5"],
                          borderRadius: RADIUS.md,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE["2"],
                        }}
                      >
                        <Icon name="layout-template" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                        <Text
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontSize: FONT["13"],
                            color: themeColor("text-primary", tokens().textPrimary),
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {tpl().name}
                        </Text>
                        <If when={selected()}>
                          <Icon name="check" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
                        </If>
                      </Button>
                    );
                  }}
                </Each>
              </View>
            </Scroll>
          </View>
        </AppPopover>
      </FieldRow>

      <If when={Boolean(props.selectedTemplate())}>
        <View style={dividerStyle()} />
        <View
          testID="team-onboarding-tpl-preview"
          style={{ padding: SPACE["4"], gap: SPACE["2.5"] }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE["2"] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
              <Text style={{ fontSize: FONT["13"], fontWeight: WEIGHT.semibold, color: themeColor("text-primary", tokens().textPrimary) }}>
                {`${tr("team.onboarding.templateContents")} · ${props.selectedTemplate()?.name ?? ""}`}
              </Text>
              <If when={props.previewItems().length > 0}>
                <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>
                  {trVars("team.onboarding.selectionCount", {
                    picked: props.selectedItemKeys().length,
                    total: props.previewItems().length,
                  })}
                </Text>
              </If>
            </View>
            <If when={props.selectedItemKeys().length > 0}>
              <Button
                testID="team-onboarding-tpl-clear-selection"
                disabled={props.locked()}
                onPress={() => props.selectedItemKeys.set([])}
                hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                style={{
                  height: 26,
                  paddingHorizontal: SPACE["2.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("border-default", tokens().borderDefault),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: FONT["11"], color: themeColor("text-secondary", tokens().textSecondary) }}>
                  {tr("team.onboarding.clearSelection")}
                </Text>
              </Button>
            </If>
          </View>
          <If when={Boolean(props.selectedTemplate()?.description)}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-secondary", tokens().textSecondary) }}>
              {props.selectedTemplate()?.description ?? ""}
            </Text>
          </If>
          <If when={props.previewItems().length > 0}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE["1.5"] }}>
              <Each of={props.previewItems()} key={(item) => `${item.kind}:${item.key}`}>
                {(item) => {
                  const checked = () => props.selectedKeySet().has(item().key);
                  return (
                    <Button
                      testID={`team-onboarding-tpl-item-${item().key}`}
                      disabled={props.locked()}
                      onPress={() => props.onToggleTemplateItemKey(item().key)}
                      style={{
                        height: 28,
                        paddingHorizontal: SPACE["2.5"],
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: checked()
                          ? themeColor("border-default", tokens().borderDefault)
                          : themeColor("border-default", tokens().borderSubtle),
                        backgroundColor: checked()
                          ? themeColor("surface-chip", tokens().surfaceChip)
                          : "transparent",
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE["1.5"],
                        opacity: checked() ? 1 : 0.55,
                      }}
                    >
                      <Icon
                        name={checked() ? "check-square" : "square"}
                        size={12}
                        color={themeColor("text-secondary", tokens().textSecondary)}
                      />
                      <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                        {`${item().kind}: ${item().name}`}
                      </Text>
                    </Button>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

export function TeamOnboardingNameCard(props: {
  spaceName: Signal<string>;
  spaceSlug: Signal<string>;
  spacePrefix: Signal<string>;
  showAdvanced: Signal<boolean>;
  locked: () => boolean;
  effectiveSlug: () => string;
  effectivePrefix: () => string;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View testID="team-onboarding-name-section" style={{ gap: SPACE["2.5"] }}>
      <Text style={sectionHeadingStyle()}>{tr("team.onboarding.spaceNameTitle")}</Text>
      <View style={{ ...cardSurface(), padding: SPACE["4"], gap: SPACE["3"] }}>
        <Input
          autoCorrect={false}
          testID="team-onboarding-name-input"
          autoFocus
          disabled={props.locked()}
          value={props.spaceName()}
          placeholder={tr("team.onboarding.namePlaceholder")}
          onChange={({ value }) => props.spaceName.set(value)}
          focusStyle={{ borderColor: themeColor("focus-ring", tokens().info) }}
          style={pillInputStyle()}
        />
        <If when={!props.showAdvanced()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], paddingHorizontal: SPACE["1"] }}>
            <Text
              testID="team-onboarding-slug-preview"
              style={{
                fontSize: FONT.xs,
                color: themeColor("text-tertiary", tokens().textTertiary),
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {props.spaceName().trim()
                ? trVars("team.onboarding.addressPreview", {
                    slug: props.effectiveSlug(),
                    prefix: props.effectivePrefix(),
                  })
                : tr("team.onboarding.addressAuto")}
            </Text>
            <If when={!props.locked()}>
              <Button
                testID="team-onboarding-advanced-toggle"
                onPress={() => props.showAdvanced.set(true)}
                style={{ flexShrink: 0 }}
              >
                <Text
                  style={{
                    fontSize: FONT.xs,
                    fontWeight: WEIGHT.medium,
                    color: themeColor("text-primary", tokens().textPrimary),
                  }}
                >
                  {tr("team.onboarding.editAddress")}
                </Text>
              </Button>
            </If>
          </View>
        </If>
        <If when={props.showAdvanced()}>
          <View style={{ flexDirection: "row", gap: SPACE["3"] }}>
            <View style={{ flex: 1, minWidth: 0, gap: SPACE["1.5"] }}>
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.onboarding.slugLabel")}
              </Text>
              <View
                style={{
                  height: 40,
                  paddingHorizontal: SPACE["3.5"],
                  borderRadius: RADIUS.full,
                  borderWidth: 1,
                  borderColor: themeColor("settings-input-border", tokens().chatInputBorder),
                  backgroundColor: themeColor("settings-input-bg", tokens().chatInputBg),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 2,
                }}
              >
                <Text style={{ fontSize: FONT["13"], color: themeColor("text-tertiary", tokens().textTertiary), flexShrink: 0 }}>
                  team/
                </Text>
                <Input
                  autoCorrect={false}
                  testID="team-onboarding-slug-input"
                  disabled={props.locked()}
                  value={props.spaceSlug()}
                  placeholder={props.effectiveSlug()}
                  onChange={({ value }) => props.spaceSlug.set(value)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    backgroundColor: "transparent",
                    borderWidth: 0,
                    fontSize: FONT["13"],
                    color: themeColor("settings-input-text", tokens().textPrimary),
                    placeholderColor: themeColor("settings-input-placeholder", tokens().textTertiary),
                  }}
                />
              </View>
            </View>
            <View style={{ width: 160, gap: SPACE["1.5"] }}>
              <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-secondary", tokens().textSecondary) }}>
                {tr("team.onboarding.prefixLabel")}
              </Text>
              <Input
                autoCorrect={false}
                testID="team-onboarding-prefix-input"
                disabled={props.locked()}
                value={props.spacePrefix()}
                placeholder={props.effectivePrefix()}
                onChange={({ value }) => props.spacePrefix.set(value)}
                style={pillInputStyle()}
              />
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}

export function TeamOnboardingAssistantCard(props: {
  amadeusOn: Signal<boolean>;
  runtimeEngine: Signal<"claude" | "codex">;
  runtimeModel: Signal<string>;
  runtimeEffort: Signal<string>;
  busy: () => boolean;
  needsRuntime: () => boolean;
  availableModelsCount: () => number;
  activeEfforts: () => string[];
  onSelectEngine: (next: "claude" | "codex") => void;
  onSelectModel: (nextId: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  return (
    <View testID="team-onboarding-assistant-section" style={{ gap: SPACE["2.5"] }}>
      <Text style={sectionHeadingStyle()}>{tr("team.onboarding.assistant")}</Text>
      <View style={cardSurface()}>
        <View
          style={{
            paddingHorizontal: SPACE["4"],
            paddingVertical: SPACE["3.5"],
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["3"],
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["3"] }}>
            <TeamAvatarBadge
              name="Amadeus"
              avatar="preset:steins-gate/kurisu"
              kind="employee"
              size="md"
            />
            <Text style={{ fontSize: FONT.sm, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              Amadeus
            </Text>
          </View>
          <AppSwitch
            testID="team-onboarding-amadeus-switch"
            checked={props.amadeusOn()}
            disabled={props.busy()}
            accessibilityLabel={tr("team.onboarding.amadeusEnable")}
            onChange={(checked) => props.amadeusOn.set(checked)}
          />
        </View>

        <If when={props.needsRuntime()}>
          <View testID="team-onboarding-runtime-fields">
            <View style={dividerStyle()} />
            <FieldRow label={tr("team.onboarding.engineLabel")}>
              <SegmentedPillControl
                value={props.runtimeEngine}
                disabled={props.busy}
                onChange={props.onSelectEngine}
                options={[
                  { value: "claude", label: "Claude Code", testID: "team-onboarding-engine-claude" },
                  { value: "codex", label: "Codex", testID: "team-onboarding-engine-codex" },
                ]}
              />
            </FieldRow>

            <View style={dividerStyle()} />
            <FieldRow label={tr("team.onboarding.modelLabel")}>
              <View style={{ width: "100%", maxWidth: 420, gap: SPACE["1.5"] }}>
                <If when={props.availableModelsCount() === 0}>
                  <ModelCatalogNotice engine={props.runtimeEngine() === "codex" ? "codex" : "claude-code"} />
                </If>
                <ModelSelector
                  testID="team-onboarding-model-selector"
                  capabilitiesByEngine={capabilitiesByEngine()}
                  engine={props.runtimeEngine() === "codex" ? "codex" : "claude-code"}
                  modelId={props.runtimeModel()}
                  effort=""
                  triggerVariant="field"
                  popoverSide="top"
                  maxVisibleModelRows={6}
                  unifiedPanel={false}
                  configurationEnabled={false}
                  disabled={props.busy()}
                  onModelChange={(id) => props.onSelectModel(id)}
                  onEffortChange={() => undefined}
                />
              </View>
            </FieldRow>

            <If when={props.activeEfforts().length > 0}>
              <View style={dividerStyle()} />
              <FieldRow label={tr("team.onboarding.effortLabel")}>
                <SegmentedPillControl
                  value={props.runtimeEffort}
                  disabled={props.busy}
                  onChange={(val) => props.runtimeEffort.set(val)}
                  options={props.activeEfforts().map((e) => ({
                    value: e,
                    label: tr(`effortLevels.${e}`, e),
                    testID: `team-onboarding-effort-${e}`,
                  }))}
                />
              </FieldRow>
            </If>
          </View>
        </If>
      </View>
    </View>
  );
}
