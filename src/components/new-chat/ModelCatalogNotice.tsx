/**
 * [INPUT]:  Whether the server's models of an engine are being read (`modelCatalogState`).
 * [OUTPUT]: What stands where models would be while there are none: that they are being read, or why not and a way to try again.
 * [POS]:    `src/components/new-chat/`, for whatever lets a model be chosen. Seeing it asks for the models once.
 */
import { effect, Text, untracked, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { tr, trVars } from "../../i18n";
import { ensureModelCatalog, loadModelCatalog, modelCatalogState } from "../../state/modelCatalogStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import type { AgentEngine } from "../../transport/types";

export function ModelCatalogNotice(props: { engine: AgentEngine; centered?: boolean }): JSX.Element {
  const tokens = () => activeTheme().tokens;
  const state = () => modelCatalogState()[props.engine];
  const text = () => {
    if (state().loading) return tr("settings.awb.catalog.loading");
    return state().error ? trVars("settings.awb.catalog.loadFailed", { appTitle: tr("app.title") }) : trVars("settings.awb.catalog.empty", { appTitle: tr("app.title") });
  };
  effect(() => {
    const engine = props.engine;
    untracked(() => void ensureModelCatalog(engine));
  });
  return (
    <View
      testID="model-catalog-notice"
      style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: props.centered ? "center" : "flex-start", gap: SPACE["2"] }}
    >
      <Text style={{ fontSize: FONT.xs, color: themeColor("text-tertiary", tokens().textTertiary) }}>{text()}</Text>
      <If when={!state().loading}>
        <Button
          testID="model-catalog-retry"
          onPress={() => void loadModelCatalog(props.engine)}
          hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
          style={{ height: 24, paddingHorizontal: SPACE["2"], borderRadius: RADIUS.md, justifyContent: "center" }}
        >
          <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: themeColor("text-primary", tokens().textPrimary) }}>{tr("awbOffline.retry")}</Text>
        </Button>
      </If>
    </View>
  );
}
