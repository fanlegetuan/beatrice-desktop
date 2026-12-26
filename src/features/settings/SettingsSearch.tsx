/**
 * [INPUT]:  Words typed by the user.
 * [OUTPUT]: The search field of the settings and what it finds; a result opens its page and points the setting out.
 * [POS]:    `src/features/settings/`. Upstream: `SettingsSearchBox.tsx`.
 */
import { Scroll, Text, View, computed, signal, type InputRef, type JSX } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { bindListKeys, stepIn } from "../../components/ui";
import { loadTexts, tr } from "../../i18n";
import { reportSilentError } from "../../utils/diagnostics";
import { openSettingsAt, openTeamSpaceSettings } from "../../state/appStore";
import { highlightedSettingsSection } from "../../state/settingsWaveDStore";
import { teamChannelsConfig } from "../../state/teamChannelsStore";
import { settingsAnchor } from "../../state/teamSpaceSettingsStore";
import { themeShadow } from "../../theme/elevation";
import { FONT, RADIUS, SPACE } from "../../theme/scale";
import { activeTheme, themeColor, withWallpaperGlass } from "../../theme/themeStore";
import type { TeamSpaceItem } from "../../transport/types";
import { buildSettingsSearchDocs, searchSettingsDocs, visibleTeamSettingsTabIds } from "../team/spaceSettingsModel";
import { Hint, RoundIconButton, paint } from "./SettingsKit";
import { searchSettings } from "./settingsSearchCatalog";

interface Result {
  id: string;
  testID: string;
  title: string;
  where: string;
  open: () => void;
}

export function SettingsSearch(props: { space: TeamSpaceItem | null; inputRef: (node: InputRef) => void }): JSX.Element {
  const query = signal("");
  const active = signal(0);
  let input: InputRef | null = null;

  const results = computed<Result[]>(() => {
    const own = searchSettings(query()).map(({ entry, title, where }) => ({
      id: entry.id,
      testID: `settings-search-hit-${entry.at ?? entry.id}`,
      title,
      where,
      open: () => {
        highlightedSettingsSection.set(entry.at ?? null);
        openSettingsAt(entry.tab, { preserveSpaceContext: true });
      },
    }));
    const { space } = props;
    if (!space || !query().trim()) return own;
    const docs = buildSettingsSearchDocs((key) => tr(key), visibleTeamSettingsTabIds(teamChannelsConfig().enabled));
    return [
      ...own,
      ...searchSettingsDocs(docs, query()).map((doc) => ({
        id: `team-${doc.id}`,
        testID: `settings-team-search-hit-${doc.id}`,
        title: doc.label,
        where: [space.name, doc.tabLabel].filter(Boolean).join(" · "),
        open: () => {
          settingsAnchor.set(doc.anchor ?? null);
          openTeamSpaceSettings(space.id, doc.tab);
        },
      })),
    ];
  });
  const hasQuery = () => query().trim().length > 0;
  const type = (text: string) => {
    // Pages are found by their English names too.
    void loadTexts("en-US").catch((err) => reportSilentError("settings.search.texts", err));
    query.set(text);
    active.set(0);
  };
  const open = (result: Result | undefined) => {
    if (!result) return;
    result.open();
    type("");
  };
  bindListKeys(hasQuery, {
    step: (by) => {
      if (results().length > 0) active.set(stepIn(active(), by, results().length));
    },
  });

  return (
    <View
      style={{ paddingHorizontal: SPACE["1"], marginBottom: SPACE["3"] }}
    >
      <View style={{ position: "relative", height: 32, justifyContent: "center" }}>
        <Input
          autoCorrect={false}
          testID="settings-search-input"
          ref={(node) => {
            input = node;
            props.inputRef(node);
          }}
          accessibilityLabel={tr("settings.search.ariaLabel")}
          value={query()}
          placeholder={tr("settings.search.placeholder")}
          onChange={({ value }) => type(value)}
          onSubmit={() => open(results()[active()])}
          style={{
            height: 32,
            paddingLeft: 36,
            paddingRight: 36,
            borderRadius: RADIUS.full,
            borderWidth: 1,
            borderColor: paint.border(),
            backgroundColor: withWallpaperGlass(paint.elevated()),
            fontSize: FONT.xs,
            color: themeColor("settings-input-text", activeTheme().tokens.textPrimary),
            placeholderColor: themeColor("settings-input-placeholder", activeTheme().tokens.textTertiary),
          }}
        />
        <View style={{ position: "absolute", left: SPACE["3"], pointerEvents: "none" }}>
          <Icon name="search" size={15} color={paint.label()} />
        </View>
        <If when={hasQuery()}>
          <View style={{ position: "absolute", right: 4 }}>
            <RoundIconButton
              testID="settings-search-clear-btn"
              icon="x"
              size={24}
              label={tr("settings.search.clear")}
              onPress={() => {
                type("");
                input?.focus();
              }}
            />
          </View>
        </If>
      </View>
      <If when={hasQuery()}>
        <Scroll
          testID="settings-deep-search-results"
          accessibilityLabel={tr("settings.search.resultsLabel")}
          style={{
            marginTop: SPACE["1"],
            maxHeight: 420,
            borderRadius: RADIUS.xl,
            borderWidth: 1,
            borderColor: paint.border(),
            backgroundColor: paint.elevated(),
            boxShadow: themeShadow("menu"),
          }}
          contentStyle={{ padding: SPACE["1"], gap: 2 }}
        >
          <If
            when={results().length > 0}
            else={
              <View style={{ paddingHorizontal: SPACE["2.5"], paddingVertical: SPACE["3"] }}>
                <Hint text={tr("settings.search.noResults")} color={paint.label()} />
              </View>
            }
          >
            <Each of={results()} key={(result) => result.id}>
              {(result, index) => (
                <Button
                  testID={result().testID}
                  onMouseEnter={() => active.set(index())}
                  onPress={() => open(result())}
                  style={{
                    alignItems: "stretch",
                    gap: 1,
                    paddingHorizontal: SPACE["2.5"],
                    paddingVertical: SPACE["2"],
                    borderRadius: RADIUS.lg,
                    backgroundColor: active() === index() ? paint.hover() : "transparent",
                  }}
                >
                  <Text style={{ fontSize: FONT["13"], color: paint.primary(), numberOfLines: 1, textOverflow: "ellipsis" }}>{result().title}</Text>
                  <Text style={{ fontSize: FONT.xs, color: themeColor("cmd-palette-item-meta", activeTheme().tokens.textTertiary), numberOfLines: 1, textOverflow: "ellipsis" }}>
                    {result().where}
                  </Text>
                </Button>
              )}
            </Each>
          </If>
        </Scroll>
      </If>
    </View>
  );
}
