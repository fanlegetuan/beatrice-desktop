/** Files that were pasted or let go over a field, and what is mentioned in a text. */
import { expect, test } from "nsh/test";
import { changedRange, flatText, movedTo, placeOf, refsIn } from "../features/team/editorPlaces";
import { mentionOptions } from "../features/team/mentionPicker";
import { spaceEmployees, spaceIssues, spaceProjects } from "../state/teamStore";
import { droppedFiles, pastedFiles, pastedText, pathOfUri } from "../utils/localFiles";

test("an address of a file is its path, on Windows, on a share and elsewhere", () => {
  expect(["file:///C:/a%20b/%E5%9B%BE.png", "file://nas/share/x.txt", "file:///home/a.txt", "file://localhost/home/100%.txt", "https://a.b/c"].map(pathOfUri)).toEqual(["C:\\a b\\图.png", "\\\\nas\\share\\x.txt", "/home/a.txt", "/home/100%.txt", null]);
});

test("a file that comes with its bytes is not read a second time from its address", async () => {
  const data = new Uint8Array([1, 2, 3]);
  const files = await pastedFiles({ files: [{ name: "a.png", mime: "image/png", data }], uris: ["file:///nowhere/a.png", "file:///nowhere/b.txt"], tooLarge: [{ name: "big.zip", size: 9e9, mime: "application/zip" }] } as unknown as Parameters<typeof pastedFiles>[0]);
  expect(files.map((file) => [file.name, file.size, file.status])).toEqual([["a.png", 3, files[0]!.status], ["big.zip", 9e9, "tooLarge"], ["b.txt", 0, files[2]!.status]]);
  expect((await droppedFiles({ uris: ["file:///nowhere/a"], files: [{ file: null, name: "a", type: "", size: 1, status: "tooLarge" }] })).map((file) => file.name)).toEqual(["a"]);
});

test("the place of an upload is found again after the text before it has changed", () => {
  const doc = (before: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: before }, { type: "hardBreak" }] }, { type: "paragraph", content: [{ type: "upload", attrs: { key: "1" } }, { type: "upload", attrs: { key: "2" } }] }] });
  expect([placeOf(doc("ab"), "1"), placeOf(doc("ab"), "2"), placeOf(doc("abcd"), "1"), placeOf(doc("ab"), "3")]).toEqual([6, 7, 8, null]);
});

test("a query finds people, projects and issues; the issue itself is left out and finished ones come last", () => {
  spaceEmployees.set([]);
  spaceProjects.set([{ id: "p", name: "登录改版" }, { id: "old", name: "登录旧版", archived_at: "2026-01-01" }] as unknown as Parameters<typeof spaceProjects.set>[0]);
  spaceIssues.set([
    { id: "1", identifier: "AB-1", title: "登录报错", status_category: "done" },
    { id: "2", identifier: "AB-2", title: "登录太慢", status_category: "todo" },
    { id: "3", identifier: "AB-3", title: "登录页", status_category: "todo" },
  ] as unknown as Parameters<typeof spaceIssues.set>[0]);
  expect(mentionOptions("登录", "3").map((option) => [option.kind, option.id])).toEqual([["project", "p"], ["issue", "2"], ["issue", "1"]]);
  expect(mentionOptions("").filter((option) => option.kind === "issue" || option.kind === "project")).toHaveLength(0);
});

const paragraph = (...content: Record<string, unknown>[]) => ({ type: "paragraph", content });
const document = (...content: Record<string, unknown>[]) => ({ type: "doc", content }) as unknown as Parameters<typeof flatText>[0];
const words = (text: string, mark?: string) => ({ type: "text", text, ...(mark ? { marks: [{ type: mark }] } : {}) });

test("the text of a document has a character for each of its places; code and links are no text", () => {
  const doc = document(paragraph(words("ab"), { type: "hardBreak" }, words("c")), { type: "codeBlock", content: [words("AB-1 x")] }, paragraph(words("AB-2 ", "code"), words("AB-3 z")));
  const flat = flatText(doc);
  expect([flat[1], flat[4], flat.indexOf("AB-3"), flat.includes("AB-1"), flat.includes("AB-2")]).toEqual(["a", "c", 20, false, false]);
});

test("the number of an issue counts once a sign is typed after it, or as it is pasted", () => {
  const typed = (before: string, now: string) => refsIn(flatText(document(paragraph(words(now)))), changedRange(flatText(document(paragraph(words(before)))), flatText(document(paragraph(words(now))))), "typed");
  expect(typed("see AB-1", "see AB-12")).toEqual([]);
  expect(typed("see AB-12", "see AB-12，")).toEqual([{ from: 5, number: "AB-12" }]);
  expect(typed("AB-12 a", "AB-12 ab")).toEqual([]);
  expect(typed("xAB-12", "xAB-12 ")).toEqual([]);
  const [before, now] = [document(paragraph(words("AB-1 old"))), document(paragraph(words("AB-1 old AB-2,")), paragraph(words("AB-3 and AB-4")))].map(flatText);
  expect(refsIn(now!, changedRange(before!, now!), "pasted").map((ref) => ref.number)).toEqual(["AB-2", "AB-3"]);
});

test("a number is found again after the text around it has changed, and not once it is another", () => {
  const flat = (text: string) => flatText(document(paragraph(words(text))));
  expect(movedTo(flat("AB-1 "), flat("AB-1 and more"), 1, "AB-1")).toBe(1);
  expect(movedTo(flat("AB-1 "), flat("so: AB-1 "), 1, "AB-1")).toBe(5);
  expect(movedTo(flat("AB-1 "), flat("AB-15 "), 1, "AB-1")).toBe(null);
  expect(movedTo(flat("AB-1 "), flat(""), 1, "AB-1")).toBe(null);
});

test("a long text goes along as a file", async () => {
  const file = pastedText("长文");
  expect([file.name, file.type, file.size, file.status, await file.file!.text()]).toEqual(["pasted-text.txt", "text/plain", 6, "read", "长文"]);
});
