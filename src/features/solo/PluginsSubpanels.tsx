/**
 * [INPUT]:  Subpanel modules (`AddPackageDialog`, `PluginDetailView`, `SkillsTabSection`).
 * [OUTPUT]: Compatibility barrel re-exporting Solo Plugins & Skills subpanels.
 * [POS]:    `src/features/solo/`, preserving existing imports from `PluginsSkillsView.tsx` and tests.
 */
export {
  AddPackageDialog,
  DEFAULT_SKILL_MD_TEMPLATE,
  PluginAddDialog,
  type AddPackageKind,
  type AddPackageMethod,
} from "./AddPackageDialog";
export { PluginDetailView } from "./PluginDetailView";
export { SkillsTabSection } from "./SkillsTabSection";
