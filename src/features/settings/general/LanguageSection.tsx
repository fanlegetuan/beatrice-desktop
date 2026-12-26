/**
 * [INPUT]:  The chosen display language.
 * [OUTPUT]: The "display language" setting. Upstream also has traditional Chinese, for which there is no dictionary
 *           here yet.
 * [POS]:    `src/features/settings/general/`. Upstream: `LanguageSection.tsx`.
 */
import type { JSX } from "nsh";
import { localePreference, tr } from "../../../i18n";
import { switchLocale } from "../../../state/appStore";
import { Card, Row, Section, SelectBox } from "../SettingsKit";

export function LanguageSection(props: { highlighted: boolean }): JSX.Element {
  return (
    <Section testID="settings-language-section" title={tr("settings.language.title")}>
      <Card highlighted={props.highlighted}>
        <Row label={tr("settings.language.label")} hint={tr("settings.language.hint")}>
          <SelectBox
            testID="settings-language-select-btn"
            optionTestIDPrefix="settings-lang-opt-"
            label={tr("settings.language.ariaLabel")}
            width={320}
            value={localePreference()}
            options={[
              { value: "system", label: tr("settings.language.options.system") },
              { value: "en-US", label: tr("settings.language.options.en") },
              { value: "zh-CN", label: tr("settings.language.options.zh-CN") },
              { value: "zh-TW", label: tr("settings.language.options.zh-TW") },
            ]}
            onChange={(next) => switchLocale(next)}
          />
        </Row>
      </Card>
    </Section>
  );
}
