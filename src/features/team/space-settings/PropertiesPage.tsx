/**
 * [INPUT]:  The own fields a Team space adds to its issues.
 * [OUTPUT]: The page "properties"; owners and admins change them, everyone else reads.
 * [POS]:    `src/features/team/space-settings/`. Upstream: `PropertiesSettings.tsx`.
 */
import { View, signal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { AppSelect, AppSwitch, requestConfirm, showToast } from "../../../components/ui";
import { tr, trVars } from "../../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../../state/appStore";
import {
  createSpacePropertyAction,
  deletePropertyAction,
  spaceCustomProperties,
  toggleArchivePropertyAction,
  updateSpacePropertyAction,
} from "../../../state/teamP1Store";
import { FONT, RADIUS, SPACE } from "../../../theme/scale";
import type { SpaceCustomProperty } from "../../../transport/teamP1Client";
import { DialogActions, SettingsDialog } from "../../settings/SettingsDialog";
import { Card, Chip, Field, FieldTitle, Hint, PillButton, RoundIconButton, SearchField, Table, TableText, TextField, paint } from "../../settings/SettingsKit";
import { ALL_PROPERTY_TYPES, LABEL_COLOR_PALETTE } from "../spaceSettingsModel";
import { ColorDot, EmptyCard, RowMenu, canManage, said, showSpaceError, spaceId } from "./parts";
import { matchesText } from "../../../utils/pinyin";

type Kind = SpaceCustomProperty["type"];
interface Option {
  key: number;
  id?: string;
  name: string;
  color?: string;
}

const MAX_ACTIVE = 20;
const withOptions = (kind: Kind): boolean => kind === "select" || kind === "multi_select";
const colorAfter = (color: string | undefined): string => LABEL_COLOR_PALETTE[(LABEL_COLOR_PALETTE.indexOf(color ?? "") + 1) % LABEL_COLOR_PALETTE.length]!;

function PropertyDialog(props: { property: SpaceCustomProperty | null; onClose: () => void }): JSX.Element {
  const { property } = props;
  let next = 0;
  const name = signal(property?.name ?? "");
  const kind = signal<Kind>(property?.type ?? "text");
  const description = signal(property?.description ?? "");
  const options = signal<Option[]>((property?.config?.options ?? []).map((option) => ({ ...option, key: next++ })));
  const busy = signal(false);
  const valid = () => name().trim() !== "" && (!withOptions(kind()) || (options().length > 0 && options().every((option) => option.name.trim())));
  const change = (key: number, patch: Partial<Option>) => options.set(options().map((option) => (option.key === key ? { ...option, ...patch } : option)));
  const addOption = () => options.set([...options(), { key: next++, name: "", color: LABEL_COLOR_PALETTE[options().length % LABEL_COLOR_PALETTE.length] }]);
  async function save(): Promise<void> {
    if (!valid() || busy()) return;
    busy.set(true);
    const chosen = withOptions(kind()) ? options().map(({ key: _key, ...option }) => ({ ...option, name: option.name.trim() })) : undefined;
    try {
      if (property) {
        await updateSpacePropertyAction(
          connectionMode(),
          credentials(),
          property.id,
          { name: name(), description: description(), options: chosen },
          refreshCurrentCredentials,
        );
        said("teamSpaces.properties.saved");
      } else {
        await createSpacePropertyAction(connectionMode(), credentials(), spaceId(), name(), kind(), description().trim(), refreshCurrentCredentials, chosen);
        showToast({ title: trVars("teamSpaces.properties.created", { name: name().trim() }), tone: "success" });
      }
      props.onClose();
    } catch (err) {
      showSpaceError("property", err);
      busy.set(false);
    }
  }
  return (
    <SettingsDialog
      testID="team-property-dialog"
      width={520}
      title={tr(`teamSpaces.properties.${property ? "editTitle" : "createTitle"}`)}
      busy={busy()}
      onClose={props.onClose}
      onSubmit={() => void save()}
      actions={
        <DialogActions
          testID="team-property"
          cancel={tr("teamSpaces.common.cancel")}
          submit={tr(`teamSpaces.properties.${property ? "save" : "create"}`)}
          busy={busy()}
          disabled={!valid()}
          onCancel={props.onClose}
          onSubmit={() => void save()}
        />
      }
    >
      <Field label={tr("teamSpaces.properties.name")}>
        <TextField testID="team-prop-name-input" autoFocus maxLength={32} value={name()} placeholder={tr("teamSpaces.properties.namePlaceholder")} onChange={(value) => name.set(value)} />
      </Field>
      <Field label={tr("teamSpaces.properties.type")} hint={property ? tr("teamSpaces.properties.typeLocked") : undefined}>
        <AppSelect
          testID="team-prop-type-select"
          optionTestIDPrefix="team-prop-type-"
          accessibilityLabel={tr("teamSpaces.properties.type")}
          triggerStyle={{ width: "100%" }}
          disabled={property !== null}
          value={kind()}
          options={ALL_PROPERTY_TYPES.map((value) => ({ value, label: tr(`teamSpaces.properties.types.${value}`) }))}
          onChange={(value) => {
            kind.set(value);
            if (withOptions(value) && options().length === 0) addOption();
          }}
        />
      </Field>
      <Field label={tr("teamSpaces.properties.description")}>
        <TextField testID="team-prop-desc-input" lines={2} maxLength={256} value={description()} placeholder={tr("teamSpaces.properties.descriptionPlaceholder")} onChange={(value) => description.set(value)} />
      </Field>
      <If when={withOptions(kind())}>
        <View style={{ gap: SPACE["2"] }}>
          <FieldTitle text={tr("teamSpaces.properties.options")} />
          <Each of={options()} key={(option) => String(option.key)}>
            {(option, index) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                <Button
                  testID={`team-prop-option-color-${index()}`}
                  accessibilityLabel={tr("teamSpaces.properties.optionColor")}
                  onPress={() => change(option().key, { color: colorAfter(option().color) })}
                  hoverStyle={{ backgroundColor: paint.hover() }}
                  style={{ width: 28, height: 28, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center" }}
                >
                  <ColorDot color={option().color} />
                </Button>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <TextField
                    testID={`team-prop-option-${index()}`}
                    label={trVars("teamSpaces.properties.optionName", { index: index() + 1 })}
                    maxLength={64}
                    value={option().name}
                    placeholder={tr("teamSpaces.properties.optionPlaceholder")}
                    onChange={(value) => change(option().key, { name: value })}
                  />
                </View>
                <RoundIconButton
                  testID={`team-prop-option-remove-${index()}`}
                  icon="x"
                  label={tr("teamSpaces.properties.removeOption")}
                  disabled={options().length <= 1}
                  onPress={() => options.set(options().filter((other) => other.key !== option().key))}
                />
              </View>
            )}
          </Each>
          <View style={{ flexDirection: "row" }}>
            <PillButton testID="team-prop-option-add" size="xs" tone="quiet" icon="plus" label={tr("teamSpaces.properties.addOption")} onPress={addOption} />
          </View>
        </View>
      </If>
    </SettingsDialog>
  );
}

export function PropertiesPage(): JSX.Element {
  const query = signal("");
  const archivedToo = signal(false);
  const editing = signal<SpaceCustomProperty | "new" | null>(null);
  const active = () => spaceCustomProperties().filter((property) => !property.archived).length;
  const full = () => active() >= MAX_ACTIVE;
  const limit = () => trVars("teamSpaces.properties.limit", { count: active(), max: MAX_ACTIVE });
  const rows = () => {
    const words = query().trim().toLowerCase();
    return spaceCustomProperties().filter((property) => (archivedToo() || !property.archived) && (!words || matchesText(property.name, words)));
  };
  async function setArchived(property: SpaceCustomProperty): Promise<void> {
    if (!property.archived) {
      const ok = await requestConfirm({
        testID: "confirm-dialog",
        title: tr("teamSpaces.properties.archiveConfirmTitle"),
        description: trVars("teamSpaces.properties.archiveConfirmDesc", { name: property.name }),
        confirmLabel: tr("teamSpaces.properties.archive"),
      });
      if (!ok) return;
    }
    try {
      await toggleArchivePropertyAction(connectionMode(), credentials(), property, refreshCurrentCredentials);
      said(`teamSpaces.properties.${property.archived ? "restored" : "archived"}`);
    } catch (err) {
      showSpaceError("archiveProperty", err);
    }
  }
  async function remove(property: SpaceCustomProperty): Promise<void> {
    const ok = await requestConfirm({
      testID: "confirm-dialog",
      title: tr("teamSpaces.properties.deleteConfirmTitle"),
      description: trVars("teamSpaces.properties.deleteConfirmDesc", { name: property.name }),
      confirmLabel: tr("teamSpaces.properties.delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await deletePropertyAction(connectionMode(), credentials(), property.id, refreshCurrentCredentials);
      said("teamSpaces.properties.deleted");
    } catch (err) {
      showSpaceError("deleteProperty", err);
    }
  }
  return (
    <View testID="team-settings-properties" style={{ gap: SPACE["6"] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE["3"] }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 200, maxWidth: 384 }}>
          <SearchField testID="team-properties-search" value={query()} placeholder={tr("teamSpaces.properties.search")} onChange={(value) => query.set(value)} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"], marginLeft: "auto" }}>
          <AppSwitch testID="team-properties-show-archived" checked={archivedToo()} accessibilityLabel={tr("teamSpaces.properties.showArchived")} onChange={(on) => archivedToo.set(on)} />
          <Hint size={FONT["13"]} text={tr("teamSpaces.properties.showArchived")} />
        </View>
        <If when={canManage()}>
          <PillButton testID="team-property-new-btn" size="sm" tone="cta" icon="plus" label={tr("teamSpaces.properties.new")} disabled={full()} reason={limit()} onPress={() => editing.set("new")} />
        </If>
      </View>
      <Card>
        <If when={rows().length > 0} else={<EmptyCard icon="sliders-horizontal" title={tr(`teamSpaces.properties.${query() ? "noResults" : "empty"}`)} />}>
          <View style={{ paddingHorizontal: SPACE["4"], paddingVertical: SPACE["2"] }}>
            <Table
              lastOpen
              columns={[
                { title: tr("teamSpaces.properties.colName") },
                { title: tr("teamSpaces.properties.colType"), width: 104, align: "left" },
                { title: tr("teamSpaces.properties.colOptions"), width: 320, align: "left" },
                { title: "", width: 32 },
              ]}
              rows={rows()}
              rowKey={(property) => property.id}
              cells={(property) => [
                <View style={{ flex: 1, minWidth: 0, opacity: property().archived ? 0.6 : 1 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
                    <TableText strong text={property().name} />
                    <If when={property().archived}>
                      <Chip text={tr("teamSpaces.properties.archivedBadge")} color={paint.tertiary()} />
                    </If>
                  </View>
                  <If when={property().description}>{(text) => <Hint text={text()} color={paint.tertiary()} />}</If>
                </View>,
                <TableText quiet text={tr(`teamSpaces.properties.types.${property().type}`)} />,
                <View style={{ flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", gap: SPACE["2"] }}>
                  <Each of={property().config?.options ?? []} key="index">
                    {(option) => (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE["1"] }}>
                        <ColorDot color={option().color} />
                        <Hint text={option().name} />
                      </View>
                    )}
                  </Each>
                  <If when={!property().config?.options?.length}>
                    <Hint text="—" />
                  </If>
                </View>,
                <If when={canManage()}>
                  <RowMenu
                    testID={`team-property-menu-${property().id}`}
                    label={trVars("teamSpaces.properties.actions", { name: property().name })}
                    actions={[
                      { testID: `team-property-edit-${property().id}`, icon: "pencil", label: tr("teamSpaces.properties.edit"), run: () => editing.set(property()) },
                      {
                        testID: `team-property-archive-${property().id}`,
                        icon: property().archived ? "archive-restore" : "archive",
                        label: tr(`teamSpaces.properties.${property().archived ? "restore" : "archive"}`),
                        disabled: Boolean(property().archived) && full(),
                        run: () => void setArchived(property()),
                      },
                      { testID: `team-property-delete-${property().id}`, icon: "trash-2", label: tr("teamSpaces.properties.delete"), danger: true, run: () => void remove(property()) },
                    ]}
                  />
                </If>,
              ]}
            />
          </View>
        </If>
      </Card>
      <If when={canManage()}>
        <Hint text={limit()} color={paint.tertiary()} />
      </If>
      <If when={editing()}>
        {(target) => <PropertyDialog property={target() === "new" ? null : (target() as SpaceCustomProperty)} onClose={() => editing.set(null)} />}
      </If>
    </View>
  );
}
