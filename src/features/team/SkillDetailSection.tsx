/**
 * [INPUT]:  Active `TeamSkillItem`, `createSkillDetailController`, `SkillDetailHeader`,
 *           `SkillFileTree`, `SkillDetailEditorPane`, `SkillPropertiesSidebar`, `SkillHistoryModal`.
 * [OUTPUT]: Independent full-page Team Skill Detail view matching Electron 2.2.1 `SkillDetailPage.tsx`:
 *           - 46px top breadcrumb (`SkillDetailBreadcrumbBar`)
 *           - Main header + error/conflict banners (`SkillDetailHeroAndBanners`)
 *           - Left 224px `SkillFileTree` + center `SkillDetailEditorPane`
 *           - Right 280px `SkillPropertiesSidebar` + `SkillDetailUnsavedDialog` + `SkillHistoryModal`
 * [POS]:    Team Skill Detail composition shell (`src/features/team/SkillDetailSection.tsx`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { View } from "nsh";
import { activeTheme, themeColor, wallpaperMode } from "../../theme/themeStore";
import type { TeamSkillItem } from "../../transport/types";
import { SkillDetailEditorPane, SkillDetailUnsavedDialog } from "./SkillDetailEditorPane";
import { SkillDetailBreadcrumbBar, SkillDetailHeroAndBanners } from "./SkillDetailHeader";
import { SkillFileTree } from "./SkillFileTree";
import { SkillHistoryModal } from "./SkillHistoryModal";
import { SkillPropertiesSidebar } from "./SkillPropertiesSidebar";
import { createSkillDetailController } from "./skillDetailController";
import { computeSkillLineDiff } from "./skillTreeModel";

export { computeSkillLineDiff };

export function SkillDetailSection(props: {
  skill: () => TeamSkillItem;
  isGuest: () => boolean;
  cardStyle?: () => Record<string, unknown>;
  inputStyle?: () => Record<string, unknown>;
}) {
  const tokens = () => activeTheme().tokens;
  const ctrl = createSkillDetailController({
    skill: () => props.skill(),
    isGuest: () => props.isGuest(),
  });

  return (
    <View
      testID="team-skill-detail-section"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && Math.abs(bounds.size.width - ctrl.containerWidth()) >= 2) {
          ctrl.containerWidth.set(bounds.size.width);
        }
      }}
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor:
          wallpaperMode() !== "off" ? "transparent" : themeColor("content-area", tokens().surface),
      }}
    >
      <SkillDetailBreadcrumbBar ctrl={ctrl} />

      {/* Main 2-Pane Split: Left Main Workspace + Right Properties Sidebar */}
      <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row" }}>
        {/* Main Column */}
        <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          <SkillDetailHeroAndBanners ctrl={ctrl} />

          {/* File Tree + Viewer/Editor Split */}
          <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row" }}>
            <SkillFileTree
              skillId={() => ctrl.detail().id}
              files={() => ctrl.detail().files}
              activePath={ctrl.activePath}
              dirtyPath={() => (ctrl.isDirty() ? ctrl.activePath() : null)}
              canManage={ctrl.canManage}
              busy={ctrl.busy}
              onSelectFile={(path, openRaw) => void ctrl.handleSelectFile(path, openRaw)}
              onCreateFile={ctrl.handleCreateFile}
              onRenameFile={ctrl.handleRenameFile}
              onDeleteFile={ctrl.handleDeleteFile}
            />

            <SkillDetailEditorPane ctrl={ctrl} />
          </View>
        </View>

        {/* Right 280px Properties Sidebar */}
        <If when={!ctrl.isNarrow() || ctrl.narrowSidebarOpen()}>
          <SkillPropertiesSidebar
            skill={ctrl.detail}
            isGuest={props.isGuest}
            onOpenHistory={() => ctrl.historyOpen.set(true)}
            onChanged={ctrl.handlePropertiesChanged}
          />
        </If>
      </View>

      <SkillDetailUnsavedDialog ctrl={ctrl} />

      <SkillHistoryModal
        skill={ctrl.detail}
        open={ctrl.historyOpen}
        onClose={() => ctrl.historyOpen.set(false)}
        onRestored={ctrl.handleHistoryRestored}
      />
    </View>
  );
}
