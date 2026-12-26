import { expect, test } from "nsh/test";
import { GITHUB_DARK_SYNTAX, GITHUB_LIGHT_SYNTAX, askCodeKinds, knownCodeKinds, languageOfFile, paintCode } from "./codeHighlightTokens";

test("each piece takes the color of its kind, and the text stays whole", () => {
  const code = "## 计划\n> 记录\n";
  const light = paintCode(code, [5, 8, 1, 0, 4, 7, 1, 0], false);
  expect(light).toEqual([{ text: "## 计划", color: GITHUB_LIGHT_SYNTAX.section, bold: true }, { text: "\n" }, { text: "> 记录", color: GITHUB_LIGHT_SYNTAX.tag }, { text: "\n" }]);
  expect(paintCode("+a", [2, 12], true)).toEqual([{ text: "+a", color: GITHUB_DARK_SYNTAX.addition, background: GITHUB_DARK_SYNTAX.additionBg }]);
  expect(paintCode("a", [], true)).toEqual([{ text: "a" }]);
});

test("code without a language is plain at once, other code once it was read", async () => {
  expect([knownCodeKinds("a", ""), knownCodeKinds("", "ts"), knownCodeKinds("a".repeat(50_000), "ts"), knownCodeKinds("const a = 1;", "ts")]).toEqual([[], [], [], undefined]);
  const kinds = await askCodeKinds("const a = 1;", "ts");
  expect(knownCodeKinds("const a = 1;", " TS")).toBe(kinds);
});

test("a file is read by its extension or its name", () => {
  expect(["a/b.TS", "Makefile", "C:\\x\\run.ps1", "a.log", "a.csv", ".env"].map(languageOfFile)).toEqual(["ts", "Makefile", "ps1", undefined, undefined, "env"]);
});
