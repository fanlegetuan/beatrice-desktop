/**
 * [INPUT]:  Filter query accessor, uninstall callback, and `personalSkills` / P2 skill file inspector state.
 * [OUTPUT]: `SkillsTabSection` mirroring upstream `SkillhubHomeView.tsx` (`#07–#09`).
 * [POS]:    `src/features/solo/`, extracted from `PluginsSubpanels.tsx` for modularity.
 */
import { Text, View, signal } from "nsh";
import { Button, Input, TextView } from "nsh/base";
import { Icon } from "../../components/Icon";
import { AppSwitch, showToast } from "../../components/ui";
import { tr } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { personalSkills, toggleSkillAction } from "../../state/m3Store";
import {
  inspectedSkillDirPath,
  inspectedSkillError,
  inspectedSkillFileContent,
  inspectedSkillFileDirty,
  inspectedSkillFilePath,
  inspectedSkillFiles,
  inspectedSkillLoading,
  loadSkillFilesAction,
  openSkillFileAction,
  saveSkillFileAction,
  stripSkillFrontmatter,
} from "../../state/p2NodeStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { messageOf } from "../../utils/errors";
import { AddPackageDialog } from "./AddPackageDialog";

/**
 * Personal Skills management tab mirroring upstream `SkillhubHomeView.tsx` (`#07–#09`):
 *   - Hero: `Skills` + `管理当前账号远程个人目录的 Skill。` + right `+ 添加 Skill` pill button.
 *   - Section: `远程个人 Skill {count}` + empty card (`还没有远程个人 Skill`) or installed skill cards with inline file inspector/editor.
 *   - Modal: `AddPackageDialog` (`kind="skill"`) supporting manual create, local import, URL import, and honest sandbox machine notice.
 */
export function SkillsTabSection(props: {
  filterQuery: () => string;
  onConfirmUninstallSkill: (name: string) => void;
}) {
  const tokens = () => activeTheme().tokens;
  const addSkillOpen = signal(false);
  const selectedSkillName = signal<string | null>(null);

  const visibleSkills = () => {
    const q = props.filterQuery().trim().toLowerCase();
    return personalSkills().filter(
      (s) => !q || s.name.toLowerCase().includes(q) || (s.description ?? "").toLowerCase().includes(q),
    );
  };

  const inspectedSkill = () =>
    personalSkills().find((s) => s.name === selectedSkillName()) ?? null;

  const inputStyle = () => ({
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tokens().chatInputBorder,
    backgroundColor: tokens().chatInputBg,
    fontSize: 13,
    color: tokens().textPrimary,
    placeholderColor: tokens().textTertiary,
    caretColor: tokens().accentBg,
  });

  return (
    <View testID="skills-tab-section" style={{ gap: 40 }}>
      {/* Hero row matching Electron SkillhubHomeView.tsx:215-254 (#07) */}
      <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: SPACE["4"] }}>
        <View style={{ flex: 1, minWidth: 0, paddingTop: SPACE["1"] }}>
          <Text
            testID="skills-page-title"
            style={{
              fontSize: FONT["28"],
              fontWeight: WEIGHT.medium,
              lineHeight: 35,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          >
            Skills
          </Text>
          <Text
            style={{
              marginTop: SPACE["2"],
              fontSize: FONT.sm,
              lineHeight: 24,
              maxWidth: 672,
              color: themeColor("text-secondary", tokens().textSecondary),
            }}
          >
            {tr("skills.subtitleRemotePersonal")}
          </Text>
        </View>

        <Button
          testID="skills-add-btn"
          onPress={() => addSkillOpen.set(true)}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{
            marginTop: SPACE["1"],
            height: 36,
            paddingHorizontal: 14,
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: themeColor("border-default", tokens().borderDefault),
            backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE["2"],
            flexShrink: 0,
          }}
        >
          <Icon name="plus" size={14} color={themeColor("text-primary", tokens().textPrimary)} />
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>
            {tr("skills.addSkill")}
          </Text>
        </Button>
      </View>

      {/* Remote Personal Skills Section (#07) */}
      <View style={{ gap: SPACE["3"] }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE["2"] }}>
          <Text
            testID="skills-remote-heading"
            style={{
              fontSize: 18,
              lineHeight: 24,
              fontWeight: WEIGHT.medium,
              color: themeColor("text-primary", tokens().textPrimary),
            }}
          >
            {tr("skills.remotePersonalHeading")}
          </Text>
          <Text
            testID="skills-remote-count"
            style={{
              fontSize: FONT["13"],
              color: themeColor("text-tertiary", tokens().textTertiary),
            }}
          >
            {String(visibleSkills().length)}
          </Text>
        </View>

        <If
          when={visibleSkills().length > 0}
          else={
            <View
              testID="skills-empty-card"
              style={{
                borderRadius: 12,
                borderWidth: 1,
                borderColor: themeColor("border-default", tokens().borderDefault),
                paddingHorizontal: SPACE["4"],
                paddingVertical: SPACE["5"],
              }}
            >
              <Text
                style={{
                  fontSize: FONT["13"],
                  lineHeight: 20,
                  color: themeColor("text-secondary", tokens().textSecondary),
                }}
              >
                {tr("skills.remotePersonalEmpty")}
              </Text>
            </View>
          }
        >
          <View style={{ gap: SPACE["3"] }}>
            <Each of={visibleSkills()} key={(s) => s.name}>
              {(sk) => (
                <View
                  testID={`skill-card-${sk().name}`}
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor:
                      selectedSkillName() === sk().name ? tokens().accentBg : themeColor("border-default", tokens().borderDefault),
                    backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
                    gap: 8,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <Button
                      onPress={() => {
                        const next = selectedSkillName() === sk().name ? null : sk().name;
                        selectedSkillName.set(next);
                        if (next) {
                          void loadSkillFilesAction(
                            connectionMode(),
                            credentials(),
                            next,
                            sk().path,
                            refreshCurrentCredentials,
                          );
                        }
                      }}
                      style={{ flex: 1, minWidth: 0, alignItems: "flex-start", gap: 2 }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={{ fontSize: 14, fontWeight: WEIGHT.medium, color: tokens().textPrimary }}>
                          {sk().name}
                        </Text>
                        <View
                          testID={`skill-scope-${sk().name}`}
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 1,
                            borderRadius: RADIUS.full,
                            backgroundColor: tokens().surfaceChip,
                          }}
                        >
                          <Text style={{ fontSize: 10, color: tokens().textTertiary }}>
                            {sk().scope === "project" ? tr("skills.scopeProject") : tr("skills.scopePersonal")}
                          </Text>
                        </View>
                      </View>
                      <Text style={{ fontSize: 13, color: tokens().textSecondary }}>
                        {sk().description ?? "SKILL.md"}
                      </Text>
                    </Button>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <AppSwitch
                        testID={`skill-switch-${sk().name}`}
                        checked={sk().enabled}
                        accessibilityLabel={sk().name}
                        onChange={(checked) => {
                          void toggleSkillAction(
                            connectionMode(),
                            credentials(),
                            sk().name,
                            checked,
                            refreshCurrentCredentials,
                          ).catch((err) => {
                            showToast({ title: messageOf(err), tone: "error" });
                          });
                        }}
                      />
                      <Button
                        testID={`skill-uninstall-${sk().name}`}
                        onPress={() => props.onConfirmUninstallSkill(sk().name)}
                        hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: RADIUS.full,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Icon name="trash-2" size={14} color={themeColor("text-secondary", tokens().textSecondary)} />
                      </Button>
                    </View>
                  </View>

                  <If when={selectedSkillName() === sk().name}>
                    <View testID={`skill-p2-editor-${sk().name}`} style={{ padding: 10, borderRadius: 8, backgroundColor: tokens().surfaceCard, gap: 8 }}>
                      <If when={inspectedSkillLoading()}>
                        <Text testID="skill-p2-loading" style={{ fontSize: 12, color: tokens().textSecondary }}>
                          {tr("skills.loadingFile")}
                        </Text>
                      </If>
                      <If when={!inspectedSkillLoading() && Boolean(inspectedSkillError())}>
                        <Text testID="skill-p2-error" style={{ fontSize: 12, color: tokens().destructive }}>
                          {`${tr("skills.loadFileFailed")}: ${inspectedSkillError()}`}
                        </Text>
                      </If>
                      <If
                        when={Boolean(
                          (inspectedSkill()?.content?.trim()) ||
                            stripSkillFrontmatter(inspectedSkillFileContent()).trim(),
                        )}
                      >
                        <TextView
                          testID={`skill-p2-preview-${sk().name}`}
                          markdown={
                            inspectedSkill()?.content?.trim()
                              ? inspectedSkill()!.content!
                              : stripSkillFrontmatter(inspectedSkillFileContent())
                          }
                          selectable
                        />
                      </If>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                        <Each of={inspectedSkillFiles()} key={(e) => e.name}>
                          {(f) => (
                            <Button
                              onPress={() => {
                                const baseDir = (inspectedSkillDirPath() || "").replace(/\/+$/, "");
                                if (!baseDir) return;
                                const entryPath = `${baseDir}/${f().name}`;
                                if (f().kind === "dir") {
                                  void loadSkillFilesAction(connectionMode(), credentials(), sk().name, entryPath, refreshCurrentCredentials);
                                } else {
                                  void openSkillFileAction(connectionMode(), credentials(), entryPath, refreshCurrentCredentials);
                                }
                              }}
                              style={{ paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, backgroundColor: tokens().surfaceElevated }}
                            >
                              <Text style={{ fontSize: 11, color: tokens().textPrimary }}>
                                {f().kind === "dir" ? `${f().name}/` : f().name}
                              </Text>
                            </Button>
                          )}
                        </Each>
                      </View>
                      <If when={Boolean(inspectedSkillFilePath())}>
                        <View style={{ gap: 6 }}>
                          <Input
                            autoCorrect={false}
                            testID="skill-p2-file-editor"
                            multiline
                            value={inspectedSkillFileContent()}
                            onChange={({ value }) => {
                              inspectedSkillFileContent.set(value);
                              inspectedSkillFileDirty.set(true);
                            }}
                            style={{ ...inputStyle(), minHeight: 72 }}
                          />
                          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                            <Text style={{ fontSize: 11, color: tokens().textTertiary }}>
                              {inspectedSkillFilePath()}
                            </Text>
                            <Button
                              testID="skill-p2-save-file-btn"
                              onPress={async () => {
                                await saveSkillFileAction(connectionMode(), credentials(), refreshCurrentCredentials);
                                showToast({ title: tr("skills.fileSaved"), tone: "success" });
                              }}
                              style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: tokens().accentBg }}
                            >
                              <Text style={{ fontSize: 12, fontWeight: "600", color: tokens().accentFg }}>
                                {inspectedSkillFileDirty() ? tr("skills.saveChanges") : tr("skills.saveFile")}
                              </Text>
                            </Button>
                          </View>
                        </View>
                      </If>
                    </View>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>

      <AddPackageDialog
        open={addSkillOpen}
        kind="skill"
        onClose={() => addSkillOpen.set(false)}
        onAdded={(name) => {
          if (name) selectedSkillName.set(name);
        }}
      />
    </View>
  );
}
