/**
 * [INPUT]:  `SkillDetailController` from `./skillDetailController`, `skillDetailError`.
 * [OUTPUT]: `SkillDetailBreadcrumbBar` (46px top bar with breadcrumb & narrow props toggle) and
 *           `SkillDetailHeroAndBanners` (icon, inline-editable title/description, history/refresh/delete
 *           actions, load error & version-conflict banners).
 * [POS]:    Header & banner views for Team Skill Detail (`src/features/team/SkillDetailHeader.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View, platform } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { tr, trVars } from "../../i18n";
import { skillDetailError } from "../../state/teamWaveCStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { isSkillUpdatable } from "./orgPagesModel";
import type { SkillDetailController } from "./skillDetailController";

export function SkillDetailBreadcrumbBar(props: { ctrl: SkillDetailController }) {
  const tokens = () => activeTheme().tokens;

  return (
    <View
      desktop={WINDOW_DRAG_DESKTOP}
      style={{
        height: TITLE_BAR_HEIGHT,
        paddingLeft: SPACE["5"],
        paddingRight: platform.os === "macos" ? SPACE["4"] : 124,
        borderBottomWidth: 1,
        borderColor: themeColor("border-default", tokens().borderDefault),
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: SPACE["2"],
        flexShrink: 0,
        zIndex: 40,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flex: 1, minWidth: 0 }}>
        <Button
          testID="team-skill-detail-back"
          desktop={WINDOW_NO_DRAG_DESKTOP}
          onPress={() => void props.ctrl.handleBackToList()}
          hoverStyle={{ opacity: 0.78 }}
          style={{ paddingVertical: 2 }}
        >
          <Text style={{ fontSize: FONT.sm, color: themeColor("text-secondary", tokens().textSecondary) }}>
            {tr("team.nav.skills")}
          </Text>
        </Button>
        <Icon name="chevron-right" size={13} color={themeColor("text-tertiary", tokens().textTertiary)} />
        <Text
          testID="team-skill-breadcrumb-name"
          style={{
            fontSize: FONT.sm,
            fontWeight: WEIGHT.semibold,
            color: themeColor("text-primary", tokens().textPrimary),
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.ctrl.detail().name}
        </Text>
      </View>

      <If when={props.ctrl.isNarrow()}>
        <Button
          testID="team-skill-toggle-props-btn"
          desktop={WINDOW_NO_DRAG_DESKTOP}
          onPress={() => props.ctrl.narrowSidebarOpen.set(!props.ctrl.narrowSidebarOpen())}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            height: 28,
            paddingHorizontal: SPACE["2.5"],
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: props.ctrl.narrowSidebarOpen()
              ? themeColor("surface-chip", tokens().surfaceChip)
              : themeColor("surface-elevated", tokens().surfaceElevated),
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["1"],
          }}
        >
          <Icon name="panel-right" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("team.skills.detail.properties")}
          </Text>
        </Button>
      </If>
    </View>
  );
}

export function SkillDetailHeroAndBanners(props: { ctrl: SkillDetailController }) {
  const tokens = () => activeTheme().tokens;

  return (
    <>
      {/* Skill Hero Header */}
      <View
        style={{
          paddingHorizontal: SPACE["6"],
          paddingVertical: SPACE["4"],
          borderBottomWidth: 1,
          borderColor: themeColor("border-default", tokens().borderDefault),
          flexDirection: "row",
          alignItems: "flex-start",
          gap: SPACE["3"],
          flexShrink: 0,
        }}
      >
        {/* 36x36 rounded square book icon */}
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: RADIUS.lg,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            marginTop: 2,
          }}
        >
          <Icon name="book-open-text" size={17} color={themeColor("text-secondary", tokens().textSecondary)} />
        </View>

        {/* Editable Name + Description */}
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <If
            when={props.ctrl.editingName()}
            else={
              <Button
                testID="team-skill-title-trigger"
                disabled={!props.ctrl.canManage()}
                onPress={() => {
                  if (!props.ctrl.canManage()) return;
                  props.ctrl.nameDraft.set(props.ctrl.detail().name);
                  props.ctrl.editingName.set(true);
                }}
                hoverStyle={props.ctrl.canManage() ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) } : undefined}
                style={{
                  alignSelf: "flex-start",
                  marginLeft: -6,
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                  borderRadius: RADIUS.md,
                }}
              >
                <Text
                  style={{
                    fontSize: FONT.base,
                    fontWeight: WEIGHT.semibold,
                    color: themeColor("text-primary", tokens().textPrimary),
                  }}
                >
                  {props.ctrl.detail().name}
                </Text>
              </Button>
            }
          >
            <Input
              autoCorrect={false}
              testID="team-skill-edit-name"
              autoFocus
              value={props.ctrl.nameDraft()}
              onChange={({ value }) => props.ctrl.nameDraft.set(value.slice(0, 128))}
              onBlur={() => {
                props.ctrl.editingName.set(false);
                void props.ctrl.handleSaveMeta({ name: props.ctrl.nameDraft() });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  props.ctrl.editingName.set(false);
                  void props.ctrl.handleSaveMeta({ name: props.ctrl.nameDraft() });
                }
                if (e.key === "Escape") props.ctrl.editingName.set(false);
              }}
              style={{
                height: 30,
                paddingHorizontal: SPACE["2"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                fontSize: FONT.base,
                fontWeight: WEIGHT.semibold,
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            />
          </If>

          <If
            when={props.ctrl.editingDesc()}
            else={
              <Button
                testID="team-skill-desc-trigger"
                disabled={!props.ctrl.canManage()}
                onPress={() => {
                  if (!props.ctrl.canManage()) return;
                  props.ctrl.descDraft.set(props.ctrl.detail().description);
                  props.ctrl.editingDesc.set(true);
                }}
                hoverStyle={props.ctrl.canManage() ? { backgroundColor: themeColor("surface-hover", tokens().surfaceHover) } : undefined}
                style={{
                  alignSelf: "flex-start",
                  marginLeft: -6,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: RADIUS.md,
                  maxWidth: "100%",
                }}
              >
                <Text
                  style={{
                    fontSize: FONT["13"],
                    lineHeight: 20,
                    color: props.ctrl.detail().description
                      ? themeColor("text-secondary", tokens().textSecondary)
                      : themeColor("text-tertiary", tokens().textTertiary),
                    numberOfLines: 2,
                    textOverflow: "ellipsis",
                  }}
                >
                  {props.ctrl.detail().description || (props.ctrl.canManage() ? tr("team.skills.detail.addDescription") : "")}
                </Text>
              </Button>
            }
          >
            <Input
              autoCorrect={false}
              testID="team-skill-edit-desc"
              autoFocus
              multiline
              value={props.ctrl.descDraft()}
              placeholder={tr("team.skills.detail.addDescription")}
              onChange={({ value }) => props.ctrl.descDraft.set(value)}
              onBlur={() => {
                props.ctrl.editingDesc.set(false);
                void props.ctrl.handleSaveMeta({ description: props.ctrl.descDraft() });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.modifiers?.shift) {
                  props.ctrl.editingDesc.set(false);
                  void props.ctrl.handleSaveMeta({ description: props.ctrl.descDraft() });
                }
                if (e.key === "Escape") props.ctrl.editingDesc.set(false);
              }}
              style={{
                minHeight: 48,
                paddingHorizontal: SPACE["2"],
                paddingVertical: SPACE["1.5"],
                borderRadius: RADIUS.md,
                borderWidth: 1,
                borderColor: themeColor("accent-cta-bg-pure", tokens().accentBg),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                fontSize: FONT["13"],
                color: themeColor("text-primary", tokens().textPrimary),
                placeholderColor: themeColor("text-tertiary", tokens().textTertiary),
              }}
            />
          </If>
        </View>

        {/* Right Header Actions: 历史版本 + optional 从来源更新 + Trash */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], flexShrink: 0 }}>
          <Button
            testID="team-skill-history-btn"
            onPress={() => props.ctrl.historyOpen.set(true)}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 30,
              paddingHorizontal: SPACE["3"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE["1.5"],
            }}
          >
            <Icon name="history" size={13} color={themeColor("text-secondary", tokens().textSecondary)} />
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.skills.detail.historyOpen")}
            </Text>
          </Button>

          <If when={props.ctrl.canManage() && isSkillUpdatable(props.ctrl.detail())}>
            <Button
              testID="team-skill-detail-refresh-btn"
              disabled={props.ctrl.busy()}
              onPress={() => void props.ctrl.handleRefreshFromSource()}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                height: 30,
                paddingHorizontal: SPACE["3"],
                borderRadius: RADIUS.full,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE["1.5"],
              }}
            >
              <Icon name="refresh-cw" size={12} color={themeColor("text-secondary", tokens().textSecondary)} />
              <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
                {tr("team.org.skills.batchUpdate")}
              </Text>
            </Button>
          </If>

          <If when={props.ctrl.canManage()}>
            <Button
              testID="team-skill-detail-delete-btn"
              accessibilityLabel={tr("team.org.skills.batchDelete")}
              disabled={props.ctrl.busy()}
              onPress={() => void props.ctrl.handleDeleteSkill()}
              hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
              style={{
                width: 30,
                height: 30,
                borderRadius: RADIUS.md,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="trash-2" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
            </Button>
          </If>
        </View>
      </View>

      {/* Load Error or Version Conflict Banner */}
      <If when={Boolean(skillDetailError())}>
        <View
          style={{
            paddingHorizontal: SPACE["5"],
            paddingVertical: SPACE["2"],
            borderBottomWidth: 1,
            borderColor: themeColor("error-border", tokens().destructive),
            backgroundColor: themeColor("error-bg", tokens().surfaceCard),
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["2"],
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive), flex: 1 }}>
            {skillDetailError() ?? ""}
          </Text>
          <Button onPress={() => void props.ctrl.handleReloadSkill()} style={{ paddingHorizontal: SPACE["2"], paddingVertical: 3 }}>
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.skills.detail.conflictReload")}
            </Text>
          </Button>
        </View>
      </If>

      <If when={props.ctrl.conflictVersion() !== null}>
        <View
          testID="team-skill-conflict-banner"
          style={{
            paddingHorizontal: SPACE["5"],
            paddingVertical: SPACE["2"],
            borderBottomWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: SPACE["2"],
          }}
        >
          <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary), flex: 1 }}>
            {`${trVars("team.skills.detail.conflictBanner", { version: String(props.ctrl.conflictVersion() ?? "") })}${props.ctrl.isDirty() ? (tr("team.skills.detail.conflictDraft", " · 重新加载将丢弃本地未保存草稿")) : ""}`}
          </Text>
          <Button
            testID="team-skill-conflict-reload-btn"
            onPress={() => void props.ctrl.handleReloadSkill()}
            style={{
              height: 26,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.skills.detail.conflictReload")}
            </Text>
          </Button>
        </View>
      </If>
    </>
  );
}
