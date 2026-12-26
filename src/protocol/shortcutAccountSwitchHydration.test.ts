/**
 * [INPUT]: 生产快捷键设置、账号存储和加载入口
 * [OUTPUT]: 校验写入存储的合法键位在切换账号再返回时保持一致
 * [POS]: 位于隔离副本 src/protocol，使用测试存储和合成账号
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import { Storage } from "nsh";
import { hydrateSettingsP1ForAccount, resetSettingsP1State, setShortcutOverrideAction, shortcutOverrides } from "../state/settingsP1Store";
import { getActivePersistenceOwner, setActivePersistenceOwner, scopedStorageKey } from "../state/persistence";

for (const mode of ["control", "chain", "swap"]) {
  test("设置写入及切号返回 " + mode, async () => {
    const prev = getActivePersistenceOwner();
    const owner = "batch7-test-" + mode;
    const key = scopedStorageKey("appShortcuts.v1", owner)!;
    try {
      resetSettingsP1State();
      setActivePersistenceOwner(owner);
      const bind = (id: string, combo: string | null) =>
        expect(setShortcutOverrideAction(id, combo)).toEqual({ ok: true });
      if (mode === "control") {
        bind("command-palette", null);
        bind("solo-sidebar-search", "Mod+K");
      } else {
        bind("solo-sidebar-search", "Mod+Shift+9");
        bind("command-palette", "Mod+/");
        if (mode === "swap") bind("solo-sidebar-search", "Mod+K");
      }
      const saved = { ...shortcutOverrides() };
      await new Promise(r => setTimeout(r, 25));
      const stored = JSON.parse((await Storage.getItem(key)) ?? "{}").overrides;
      expect(stored).toEqual(saved);
      setActivePersistenceOwner("batch7-other");
      await hydrateSettingsP1ForAccount("batch7-other");
      expect(shortcutOverrides()).toEqual({});
      setActivePersistenceOwner(owner);
      await hydrateSettingsP1ForAccount(owner);
      const loaded = shortcutOverrides();
      if (Object.keys(stored).some(k => stored[k] !== loaded[k]))
        throw new Error(JSON.stringify({mode, saved, stored, loaded}));
      expect(loaded).toEqual(saved);
    } finally {
      resetSettingsP1State();
      setActivePersistenceOwner(prev);
      await Storage.removeItem(key);
    }
  });
}
