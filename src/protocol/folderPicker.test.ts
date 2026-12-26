/** `pickFolderFiles`: what the app gets of a folder the user picked, read from a real one. */
import { expect, test } from "nsh/test";
import { mkdir, unlink, writeFile } from "fs/promises";
import process from "process";
import { filesInFolder, namesTooLarge, pickFolderFiles, setFolderPickerForTesting, LARGEST_FILE, type FolderFs } from "../utils/folderPicker";

const text = new TextEncoder();

function createMemoryFolderFs(tree: Record<string, Uint8Array | "dir" | "symlink-dir">): FolderFs {
  const norm = (p: string) => p.replace(/\/+$/, "");
  return {
    async readdir(path) {
      const prefix = `${norm(path)}/`;
      const names = new Map<string, boolean>();
      for (const [k, v] of Object.entries(tree)) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (!rest) continue;
        const slash = rest.indexOf("/");
        if (slash >= 0) {
          names.set(rest.slice(0, slash), true);
        } else {
          names.set(rest, v === "dir");
        }
      }
      return [...names.entries()].map(([name, dir]) => ({ name, isDirectory: () => dir }));
    },
    async stat(path) {
      const v = tree[norm(path)];
      if (v instanceof Uint8Array) return { size: v.byteLength, isFile: () => true };
      return { size: 0, isFile: () => false };
    },
    async readFile(path) {
      const v = tree[norm(path)];
      if (v instanceof Uint8Array) return v;
      throw new Error(`ENOENT: ${path}`);
    },
  };
}

test("the files of a folder and below come with their paths from its name; .git and node_modules stay out", async () => {
  const canWriteDisk = Boolean(process.cacheDir);
  if (canWriteDisk) {
    const root = `${process.cacheDir}/chat-files/folder-picker-${Date.now()}/技能 甲`;
    const created = [
      `${root}/SKILL.md`,
      `${root}/sub/深/b.txt`,
      `${root}/.git/objects/pack`,
      `${root}/node_modules/x/index.js`,
    ];
    try {
      for (const folder of ["sub/深", ".git/objects", "node_modules/x", "empty"]) await mkdir(`${root}/${folder}`, { recursive: true });
      await writeFile(created[0]!, "# 一");
      await writeFile(created[1]!, "二");
      await writeFile(created[2]!, "x");
      await writeFile(created[3]!, "x");
      const files = await filesInFolder(`${root}/`);
      expect(files.map((file) => file.relativePath).sort()).toEqual(["技能 甲/SKILL.md", "技能 甲/sub/深/b.txt"]);
      expect(files.map((file) => file.name).sort()).toEqual(["SKILL.md", "b.txt"]);
      const skill = files.find((file) => file.name === "SKILL.md")!;
      expect(await skill.file!.text()).toBe("# 一");
      expect(new Uint8Array(await skill.file!.arrayBuffer())).toEqual(text.encode("# 一"));
      // Nobody gets a part of a folder.
      const failed = await filesInFolder(root, 1).catch((err: unknown) => err);
      expect(failed instanceof RangeError).toBe(true);
    } finally {
      for (const f of created) await unlink(f).catch(() => {});
    }
    return;
  }

  // Headless nsh test sandbox has `process.cacheDir === null` and restricts fs.write to `${cacheDir}/chat-files`.
  const root = "/mem/技能 甲";
  const memFs = createMemoryFolderFs({
    [`${root}/SKILL.md`]: text.encode("# 一"),
    [`${root}/sub/深/b.txt`]: text.encode("二"),
    [`${root}/.git/objects/pack`]: text.encode("x"),
    [`${root}/node_modules/x/index.js`]: text.encode("x"),
    [`${root}/empty`]: "dir",
    [`${root}/loop-link`]: "symlink-dir",
  });
  const files = await filesInFolder(`${root}/`, 100, memFs);
  expect(files.map((file) => file.relativePath).sort()).toEqual(["技能 甲/SKILL.md", "技能 甲/sub/深/b.txt"]);
  expect(files.map((file) => file.name).sort()).toEqual(["SKILL.md", "b.txt"]);
  const skill = files.find((file) => file.name === "SKILL.md")!;
  expect(await skill.file!.text()).toBe("# 一");
  expect(new Uint8Array(await skill.file!.arrayBuffer())).toEqual(text.encode("# 一"));
  const failed = await filesInFolder(root, 1, memFs).catch((err: unknown) => err);
  expect(failed instanceof RangeError).toBe(true);
});

test("a file too large to be read is named", async () => {
  setFolderPickerForTesting([{ relativePath: "a/big.bin", data: { byteLength: LARGEST_FILE + 1 } as Uint8Array }, { relativePath: "a/b.txt", data: text.encode("b") }]);
  try {
    const files = await pickFolderFiles();
    expect(files.map((file) => [file.name, file.status, file.file === null])).toEqual([["big.bin", "tooLarge", true], ["b.txt", "read", false]]);
    expect(namesTooLarge(files)).toBe("big.bin");
  } finally {
    setFolderPickerForTesting(null);
  }
});

test("folders of built things stay behind by name, or in a repository only if git ignores them", async () => {
  const built = new Set(["build", "dist"]);
  const files = { "SKILL.md": "#", "build/a": "x", "pkg/dist/b": "x", "pkg/build/c": "x" };
  const pack = async (more: Record<string, string>): Promise<[kept: string[], skipped: string[]]> => {
    const memFs = createMemoryFolderFs(Object.fromEntries(Object.entries({ ...files, ...more }).map(([path, body]) => [`/mem/s/${path}`, text.encode(body)])));
    const rules = { leaveOut: new Set<string>(), built, skipped: [] as string[] };
    const kept = await filesInFolder("/mem/s", 100, memFs, rules);
    return [kept.map((file) => file.relativePath.slice(2)).filter((path) => path in files).sort(), rules.skipped.filter((path) => path !== ".git").sort()];
  };
  expect(await pack({})).toEqual([["SKILL.md"], ["build", "pkg/build", "pkg/dist"]]);
  // Without a repository a .gitignore says nothing.
  expect(await pack({ ".gitignore": "dist/" })).toEqual([["SKILL.md"], ["build", "pkg/build", "pkg/dist"]]);
  expect(await pack({ ".git/HEAD": "x" })).toEqual([["SKILL.md", "build/a", "pkg/build/c", "pkg/dist/b"], []]);
  expect(await pack({ ".git/HEAD": "x", ".gitignore": "/build\n" })).toEqual([["SKILL.md", "pkg/build/c", "pkg/dist/b"], ["build"]]);
  // The deeper file has the last word, and what the repository keeps to itself counts as well.
  expect(await pack({ ".git/info/exclude": "dist", ".gitignore": "build", "pkg/.gitignore": "!build" })).toEqual([["SKILL.md", "pkg/build/c"], ["build", "pkg/dist"]]);
});
