/**
 * [INPUT]:  Skills or the plugins of an engine, and what to do when some were copied.
 * [OUTPUT]: `MachinePackages`: those Claude Code and Codex have on this computer, copied into the user's own folder on the server.
 * [POS]:    `src/features/solo/`, a way of `AddPackageDialog.tsx`. Upstream: `plugin/AddPackageDialog.tsx` (`MachineForm`).
 */
import { View, signal, type JSX } from "nsh";
import { tr, trVars } from "../../i18n";
import { connectionMode, credentials, refreshCurrentCredentials } from "../../state/appStore";
import { listMachinePlugins, listMachineSkills, machineFolder } from "../../state/machinePackages";
import { installPluginPackageAction, installSkillPackageAction, isPackageConflictError } from "../../state/p2NodeStore";
import { FONT, SPACE } from "../../theme/scale";
import type { AgentEngine } from "../../transport/types";
import { bytesToBase64 } from "../../utils/base64";
import { messageOf } from "../../utils/errors";
import { zipFolder } from "../../utils/folderZip";
import { DialogActions } from "../settings/SettingsDialog";
import { Hint } from "../settings/SettingsKit";
import { SkillImportList, type ImportWords, type PickItem } from "../team/SkillImportList";

const LEFT_BEHIND = new Set(["__MACOSX"]);

export function MachinePackages(props: {
  kind: "skill" | "plugin";
  engine: AgentEngine;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  /** Some are there now, though others failed. */
  onChanged: () => void;
  onDone: () => void;
  onCancel: () => void;
}): JSX.Element {
  const { kind, engine } = props;
  const skill = kind === "skill";
  const engineName = engine === "codex" ? "Codex" : "Claude Code";
  const noun = skill ? "Skill" : tr("addPackage.nounPlugin");
  const items = signal<readonly PickItem[] | null>(null);
  const error = signal("");
  void (skill ? listMachineSkills() : listMachinePlugins(engine))
    .then((found) => items.set(found.map(({ path, name, description, source }) => ({ key: path, name, about: [description, source].filter(Boolean).join(" · ") }))))
    .catch((err) => error.set(messageOf(err)));

  async function copy(path: string, overwrite: boolean): Promise<string> {
    const { bytes } = await zipFolder(machineFolder(path), LEFT_BEHIND);
    const made = skill
      ? await installSkillPackageAction(connectionMode(), credentials(), { archiveBytes: bytes, overwrite }, refreshCurrentCredentials)
      : await installPluginPackageAction(connectionMode(), credentials(), { agent: engine, archiveBase64: bytesToBase64(bytes), overwrite }, refreshCurrentCredentials);
    return made.name || (items()?.find((item) => item.key === path)?.name ?? "");
  }

  const words: ImportWords = {
    all: (count) => trVars("addPackage.selectAll", { count }),
    taken: (names) => trVars("addPackage.conflictMany", { noun, names: names.join(", ") }),
    overwriteAll: tr("addPackage.overwriteAll"),
    skipAll: tr("addPackage.skipAll"),
    done: ({ done, skipped, failed }, only) =>
      only
        ? trVars("addPackage.installed", { noun, name: only.name ?? "" })
        : [
            trVars("addPackage.copied", { count: done.length, noun }),
            skipped ? trVars("addPackage.skippedCount", { count: skipped }) : "",
            failed ? trVars("addPackage.failedCount", { count: failed }) : "",
          ]
            .filter(Boolean)
            .join(tr("teamSkills.copy.sep")),
    existing: (err, item) => (isPackageConflictError(err) ? { name: item.name, can_overwrite: true } : null),
    problem: messageOf,
  };

  return (
    <View testID="add-pkg-machine-view" style={{ gap: SPACE["3"], flexShrink: 1, minHeight: 0 }}>
      <Hint text={skill ? tr("addPackage.skillMachineBody") : trVars("addPackage.pluginMachineBody", { engine: engineName })} size={FONT["13"]} />
      <If when={items() === null && !error()}>
        <Hint text={tr("addPackage.scanning")} size={FONT["13"]} />
      </If>
      <SkillImportList
        items={items()}
        words={words}
        empty={skill ? tr("addPackage.skillMachineEmpty") : trVars("addPackage.pluginMachineEmpty", { engine: engineName })}
        error={error()}
        busy={props.busy}
        submit={tr("addPackage.submitCopy")}
        submitMany={(count) => trVars("addPackage.submitCopyCount", { count })}
        onBusy={props.onBusy}
        importOne={async (path, onConflict) => {
          const name = await copy(path, onConflict === "overwrite");
          return { status: "created", id: name || path, name };
        }}
        onSome={props.onChanged}
        onDone={props.onDone}
        footer={(action) => (
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE["2"] }}>
            <DialogActions testID="add-pkg-machine" cancel={tr("addPackage.cancel")} submit={action.label()} busy={props.busy} disabled={action.disabled()} onCancel={props.onCancel} onSubmit={action.run} />
          </View>
        )}
      />
    </View>
  );
}
