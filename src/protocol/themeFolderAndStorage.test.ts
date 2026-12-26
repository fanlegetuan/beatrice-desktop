import "../theme/allThemes";
import { expect, test } from "nsh/test";
import { messagesBySession, sessions } from "../state/app/coreSignals";
import { messagesToClean } from "../state/storageStore";
import { themeFamilies } from "../theme/themeFamilies";
import { freeThemeId, themesOfFiles } from "../theme/themeFolder";
import type { SoloMessage, SoloSessionItem } from "../transport/types";

const file = (name: string, theme: unknown) => ({ name, text: JSON.stringify(theme) });
const colors = { "text-primary": "#123456" };

test("files of the theme folder become themes, and a wrong one says why", () => {
  const { themes, problems } = themesOfFiles([
    file("sea-dark.json", { id: "sea-dark", name: "Sea", type: "dark", family: "sea", colors }),
    file("sea-light.json", { id: "sea-light", name: "Sea", type: "light", family: "sea", colors }),
    file("alone.json", { id: "alone", name: "Alone", type: "dark", colors }),
    file("again.json", { id: "alone", name: "Again", type: "dark", colors }),
    file("half.json", { id: "half", name: "Half", type: "blue", colors }),
    { name: "broken.json", text: "{" },
  ]);
  expect(themes.map((theme) => [theme.id, theme.family, theme.file])).toEqual([
    ["sea-dark-local", "sea-local", "sea-dark.json"],
    ["sea-light-local", "sea-local", "sea-light.json"],
    ["alone-local", "alone-local", "alone.json"],
  ]);
  expect(problems.map((problem) => problem.split(":")[0])).toEqual(["again.json", "half.json", "broken.json"]);
  const local = themeFamilies(themes).filter((family) => family.local);
  expect(local.map((family) => [family.id, Boolean(family.light), Boolean(family.dark)])).toEqual([
    ["sea-local", true, true],
    ["alone-local", false, true],
  ]);
  expect(local[1]!.dark!.colors["text-primary"]).toBe("#123456");

  // Neither a file, a theme nor the name both variants share is taken twice.
  expect(freeThemeId("Sea", themes, [])).toBe("Sea-2");
  expect(freeThemeId("half", themes, ["half.json", "half-2.json"])).toBe("half-3");
  expect(freeThemeId("../new one", themes, [])).toBe("new-one");
});

test("only messages of tasks archived long enough ago are cleaned", () => {
  const now = Date.parse("2026-12-23T00:00:00Z");
  const session = (id: string, days: number, archived: boolean) => ({ id, archived, updatedAt: now - days * 86_400_000 }) as SoloSessionItem;
  const before = [sessions(), messagesBySession()] as const;
  sessions.set([session("old", 40, true), session("fresh", 3, true), session("open", 400, false), session("empty", 400, true)]);
  const message = { id: "m", content: "hello" } as SoloMessage;
  messagesBySession.set({ old: [message, message], fresh: [message], open: [message], empty: [] });
  expect(messagesToClean(30, now)).toEqual({ sessionIds: ["old"], messages: 2, bytes: 2 * JSON.stringify(message).length });
  expect(messagesToClean(90, now).sessionIds).toEqual([]);
  sessions.set(before[0]);
  messagesBySession.set(before[1]);
});
