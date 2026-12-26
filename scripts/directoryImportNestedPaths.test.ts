/**
 * [INPUT]:  Synthetic nested directory entries (`acc-review`: `hello.txt`, `sub/nested.txt`,
 *           `中文目录/说明.txt`, `a/config.json`, `b/config.json`) and formal directory-import API
 *           `importDirectoryIntoNewWorkspace` with intercepted process `fetch`.
 * [OUTPUT]: Direct D-03 directory-import path probe equivalent to `probes/batch13ImportPaths.test.ts`
 *           calling the dedicated folder-import API (preserving ordinary attachment rules untouched).
 * [POS]:    Headless directory-import wire probe (`scripts/batch13DirectoryImportPaths.test.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md.
 */
import { expect, test } from "nsh/test";
import { importDirectoryIntoNewWorkspace } from "../src/transport/nodeM3/workspaceFsApi";

test("D-03 正式目录入口：importDirectoryIntoNewWorkspace 保留根目录与多级子目录路径", async () => {
  const base = "http://127.0.0.1:48213";
  const creds = {
    controlPlaneUrl: base,
    userId: "u-review",
    username: "review",
    displayName: "Review",
    nodeId: "test-node",
    nodeUrl: base,
    nodeAccessToken: "synthetic",
    nodeExpiresAt: Date.now() + 3_600_000,
  };
  const original = globalThis.fetch;
  const calls: Array<{ workspace: string | null; path: string | null; body: string }> = [];
  try {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = new URL(input instanceof Request ? input.url : String(input));
      if (u.pathname !== "/fs/upload") throw new Error("意外请求 " + u.pathname);
      const raw = init?.body instanceof Uint8Array ? init.body : new Uint8Array();
      calls.push({
        workspace: u.searchParams.get("workspace"),
        path: u.searchParams.get("path"),
        body: new TextDecoder().decode(raw),
      });
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const files = [
      { relPath: "hello.txt", body: "MARK-HELLO-ROOT" },
      { relPath: "sub/nested.txt", body: "MARK-SUB-NESTED" },
      { relPath: "中文目录/说明.txt", body: "MARK-ZH-NOTE" },
      { relPath: "a/config.json", body: '{"dir":"a"}' },
      { relPath: "b/config.json", body: '{"dir":"b"}' },
    ];
    const result = await importDirectoryIntoNewWorkspace(
      creds,
      "acc-review",
      files.map((f) => ({ relPath: f.relPath, bytes: new TextEncoder().encode(f.body) })),
      async () => {},
    );
    console.log(
      "D03_DIR=" +
        JSON.stringify({
          paths: files.map((f) => f.relPath),
          calls: calls.map((c) => ({ workspace: c.workspace, path: c.path })),
          result: {
            workspace: result.workspace,
            uploadedCount: result.uploadedCount,
            failedCount: result.failedEntries.length,
          },
        }),
    );
    expect(calls.length).toBe(files.length);
    expect(calls.map((c) => c.workspace)).toEqual(files.map(() => "acc-review"));
    expect(calls.map((c) => c.path)).toEqual(files.map((f) => f.relPath));
    expect(calls.map((c) => c.body)).toEqual(files.map((f) => f.body));
    expect(result.uploadedCount).toBe(5);
    expect(result.failedEntries.length).toBe(0);
  } finally {
    globalThis.fetch = original;
  }
});
