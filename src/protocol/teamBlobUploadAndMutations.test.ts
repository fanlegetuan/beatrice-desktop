/**
 * Batch 3 contract & behavior tests covering Team interactive parity:
 *   1. Space blob upload (`POST /team/v1/spaces/:id/blobs`) & `attachment_ids` wiring across
 *      Create Issue, Quick-Create, Patch Issue, Comments, and Team Chat.
 *   2. Issue subscribe/unsubscribe (`GET /subscribers`, `POST /subscribe`, `POST /unsubscribe`)
 *      and Project subscription (`GET/PUT /projects/:id/subscription`).
 *   3. Project properties (`PATCH /team/v1/projects/:id` with `visibility: "workspace" | "private"`,
 *      `assignProjectWorkflow` `POST /projects/:id/workflow`) & attaching existing issues (`project_id`).
 *   4. Project Cloud Files binary download routing (`files`/`git`/`ssh`), `uploadProjectResourceFileContent`,
 *      `addProjectResourceAction` return value, and `saveBytesLocally` desktop download bridge.
 *   5. Chat run cancel (`POST /team/v1/runs/:id/cancel`) and Pinned / CommandPalette navigation signals.
 */
import { describe, expect, test } from "nsh/test";
import {
  buildIssuePatchWireBody,
  cancelIssueRun,
  createSpaceIssue,
  patchTeamIssue,
  postTeamCommentRich,
} from "../transport/team/issuesApi";
import { sendTeamChatMessage } from "../transport/team/employeesChatsApi";
import {
  assignProjectWorkflow,
  fetchProjectResourceFileBytes,
  patchTeamProject,
  uploadProjectResourceFileContent,
} from "../transport/teamP2/employeesProjectsApi";
import {
  fetchIssueSubscribers,
  quickCreateSpaceIssue,
  subscribeTeamIssue,
  unsubscribeTeamIssue,
  uploadTeamSpaceBlob,
} from "../transport/teamP2/issuesInboxApi";
import {
  addProjectResourceAction,
  requestedSavedViewId,
  resetTeamP1State,
} from "../state/teamP1Store";
import {
  manageGoalAndProjectP2Action,
  projectSubscribedById,
} from "../state/teamP2Store";
import { selectedSquadId } from "../state/teamSpaceSettingsStore";
import type { AwbSessionCredentials } from "../transport/types";
import {
  saveBytesLocally,
  setDesktopDownloadBridgeForTesting,
} from "../utils/desktopDownload";

const CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.local.invalid",
  nodeId: "node-1",
  nodeUrl: "https://node.local.invalid",
  nodeAccessToken: "tok-batch3",
  nodeExpiresAt: Math.floor(Date.now() / 1000) + 3600,
  userId: "user-1",
  username: "alice",
  displayName: "Alice",
};

interface RecordedCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

async function withMockFetch(
  responder: (call: RecordedCall) => Response,
  fn: (calls: RecordedCall[]) => Promise<void>,
): Promise<void> {
  const prevFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  globalThis.fetch = (async (input: string | URL | { url: string }, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    if (init?.headers) {
      const h = new Headers(init.headers);
      h.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
    }
    const call: RecordedCall = { method, url, headers, body: init?.body };
    calls.push(call);
    return responder(call);
  }) as typeof fetch;
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = prevFetch;
  }
}

describe("Batch 3 Team interactive & attachment wire contracts", () => {
  test("uploads space blob with X-Filename + binary bytes and forwards attachment_ids across all 5 Team mutations", async () => {
    const sampleBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
    await withMockFetch(
      (call) => {
        if (call.url.endsWith("/team/v1/spaces/sp-1/blobs")) {
          return new Response(
            JSON.stringify({
              result: {
                id: "blob-99",
                filename: "架构设计.pdf",
                content_type: "application/pdf",
                size_bytes: sampleBytes.byteLength,
              },
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        if (call.url.endsWith("/issues/quick-create")) {
          return new Response(
            JSON.stringify({ issue: { id: "iss-qc-1", identifier: "DEMO-9", title: "Quick" }, run_id: "run-qc-1" }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ id: "iss-1", identifier: "DEMO-1", title: "Created" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
      async (calls) => {
        const blob = await uploadTeamSpaceBlob(CREDS, "sp-1", {
          filename: "架构设计.pdf",
          contentType: "application/pdf",
          bytes: sampleBytes,
        });
        expect(blob.id).toBe("blob-99");
        expect(calls[0].method).toBe("POST");
        expect(calls[0].url).toBe("https://cp.local.invalid/team/v1/spaces/sp-1/blobs");
        expect(calls[0].headers["x-filename"]).toBe(encodeURIComponent("架构设计.pdf"));
        expect(calls[0].headers["content-type"]).toBe("application/pdf");
        expect(calls[0].body instanceof Uint8Array).toBe(true);

        await createSpaceIssue(CREDS, "sp-1", {
          title: "With attachment",
          attachment_ids: ["blob-99"],
        });
        const createBody = JSON.parse(String(calls[1].body));
        expect(createBody.attachment_ids).toEqual(["blob-99"]);

        const qc = await quickCreateSpaceIssue(CREDS, "sp-1", {
          employee_id: "emp-1",
          prompt: "Draft release plan",
          project_id: "proj-1",
          priority: "high",
          due_date: "2026-12-31",
          attachment_ids: ["blob-99"],
        });
        expect(qc.run_id).toBe("run-qc-1");
        const qcBody = JSON.parse(String(calls[2].body));
        expect(qcBody).toEqual({
          employee_id: "emp-1",
          prompt: "Draft release plan",
          project_id: "proj-1",
          priority: "high",
          due_date: "2026-12-31",
          attachment_ids: ["blob-99"],
        });

        expect(buildIssuePatchWireBody({ attachment_ids: ["blob-99"] })).toEqual({
          attachment_ids: ["blob-99"],
        });

        await postTeamCommentRich(CREDS, "iss-1", {
          content: "",
          attachment_ids: ["blob-99"],
        });
        expect(JSON.parse(String(calls[3].body)).attachment_ids).toEqual(["blob-99"]);

        await sendTeamChatMessage(CREDS, "chat-1", "", undefined, {
          attachmentIds: ["blob-99"],
        });
        expect(JSON.parse(String(calls[4].body)).attachment_ids).toEqual(["blob-99"]);
      },
    );
  });

  test("wires issue subscribers and project subscription endpoints cleanly", async () => {
    await withMockFetch(
      (call) => {
        if (call.url.endsWith("/issues/iss-2/subscribers")) {
          return new Response(
            JSON.stringify({ subscribers: [{ user_id: "user-1", display_name: "Alice" }] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (call.url.endsWith("/projects/proj-2/subscription")) {
          const subscribed = call.method === "GET" ? true : JSON.parse(String(call.body)).subscribed;
          return new Response(JSON.stringify({ subscribed }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
      async (calls) => {
        const subs = await fetchIssueSubscribers(CREDS, "iss-2");
        expect(subs.map((s) => s.user_id)).toEqual(["user-1"]);

        await unsubscribeTeamIssue(CREDS, "iss-2");
        await subscribeTeamIssue(CREDS, "iss-2");
        expect(calls[1].method).toBe("POST");
        expect(calls[1].url).toBe("https://cp.local.invalid/team/v1/issues/iss-2/unsubscribe");
        expect(calls[2].method).toBe("POST");
        expect(calls[2].url).toBe("https://cp.local.invalid/team/v1/issues/iss-2/subscribe");

        projectSubscribedById.set({});
        await manageGoalAndProjectP2Action("real", CREDS, {
          kind: "project-subscription-get",
          projectId: "proj-2",
        });
        expect(projectSubscribedById()["proj-2"]).toBe(true);

        await manageGoalAndProjectP2Action("real", CREDS, {
          kind: "project-subscription-set",
          projectId: "proj-2",
          subscribed: false,
        });
        expect(projectSubscribedById()["proj-2"]).toBe(false);
        expect(calls[4].method).toBe("PUT");
        expect(JSON.parse(String(calls[4].body))).toEqual({ subscribed: false });
      },
    );
  });

  test("wires project properties patch, workflow assign, and attaching existing issue to project", async () => {
    await withMockFetch(
      () =>
        new Response(JSON.stringify({ ok: true, updated_issues: 3 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      async (calls) => {
        await patchTeamProject(CREDS, "proj-1", {
          status: "in_progress",
          priority: "high",
          lead_type: "employee",
          lead_id: "emp-9",
          start_date: "2026-12-01",
          due_date: "2026-12-31",
          visibility: "private",
        });
        expect(calls[0].method).toBe("PATCH");
        expect(calls[0].url).toBe("https://cp.local.invalid/team/v1/projects/proj-1");
        expect(JSON.parse(String(calls[0].body))).toEqual({
          status: "in_progress",
          priority: "high",
          lead_type: "employee",
          lead_id: "emp-9",
          start_date: "2026-12-01",
          due_date: "2026-12-31",
          visibility: "private",
        });

        const wfRes = await assignProjectWorkflow(CREDS, "proj-1", { workflow_id: "wf-2" });
        expect(wfRes.updated_issues).toBe(3);
        expect(calls[1].method).toBe("POST");
        expect(calls[1].url).toBe("https://cp.local.invalid/team/v1/projects/proj-1/workflow");
        expect(JSON.parse(String(calls[1].body))).toEqual({ workflow_id: "wf-2" });

        await patchTeamIssue(CREDS, "iss-existing", { project_id: "proj-1" });
        expect(calls[2].method).toBe("PATCH");
        expect(calls[2].url).toBe("https://cp.local.invalid/team/v1/issues/iss-existing");
        expect(JSON.parse(String(calls[2].body))).toEqual({ project_id: "proj-1" });
      },
    );
  });

  test("downloads binary project resource bytes across shared/git/ssh, uploads files, and saves via desktop bridge", async () => {
    const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    await withMockFetch(
      (call) => {
        if (call.method === "GET") {
          return new Response(payload, {
            status: 200,
            headers: { "Content-Type": "image/png" },
          });
        }
        return new Response(JSON.stringify({ id: "res-created-1", project_id: "proj-1", kind: "awb", ref: { source: "shared" }, label: "Docs", position: 0 }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      },
      async (calls) => {
        const shared = await fetchProjectResourceFileBytes(CREDS, "res-1", { path: "docs/a.png", kind: "shared" });
        expect(Array.from(shared.bytes)).toEqual(Array.from(payload));
        expect(shared.contentType).toBe("image/png");
        expect(calls[0].url).toBe("https://cp.local.invalid/team/v1/project-resources/res-1/files/content?path=docs%2Fa.png");

        await fetchProjectResourceFileBytes(CREDS, "res-2", { path: "README.md", kind: "git" });
        expect(calls[1].url).toBe("https://cp.local.invalid/team/v1/project-resources/res-2/git/content?path=README.md");

        await fetchProjectResourceFileBytes(CREDS, "res-3", { path: "app.log", kind: "ssh" });
        expect(calls[2].url).toBe("https://cp.local.invalid/team/v1/project-resources/res-3/ssh/content?path=app.log");

        await uploadProjectResourceFileContent(CREDS, "res-1", "specs/design.md", new TextEncoder().encode("# Spec"));
        expect(calls[3].method).toBe("PUT");
        expect(calls[3].url).toBe("https://cp.local.invalid/team/v1/project-resources/res-1/files/content?path=specs%2Fdesign.md");
        expect(calls[3].headers["content-type"]).toBe("application/octet-stream");

        resetTeamP1State();
        const created = await addProjectResourceAction("real", CREDS, "proj-1", {
          kind: "awb",
          ref: { source: "shared" },
          label: "Docs",
        });
        expect(created.id).toBe("res-created-1");
      },
    );

    const savedCaptures: Array<{ filename: string; bytes: number[]; contentType?: string }> = [];
    setDesktopDownloadBridgeForTesting((filename, bytes, contentType) => {
      savedCaptures.push({ filename, bytes: Array.from(bytes), contentType });
      return { path: `/tmp/Downloads/${filename}`, method: "native" };
    });
    try {
      const saved = await saveBytesLocally("../evil/diagram.png", payload, "image/png");
      expect(saved).toEqual({ path: "/tmp/Downloads/diagram.png", method: "native" });
      expect(savedCaptures).toEqual([
        { filename: "diagram.png", bytes: Array.from(payload), contentType: "image/png" },
      ]);
    } finally {
      setDesktopDownloadBridgeForTesting(null);
    }
  });

  test("cancels active Team chat run and supports exact entity navigation signals", async () => {
    await withMockFetch(
      () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }),
      async (calls) => {
        await cancelIssueRun(CREDS, "run-chat-42");
        expect(calls[0].method).toBe("POST");
        expect(calls[0].url).toBe("https://cp.local.invalid/team/v1/runs/run-chat-42/cancel");
      },
    );

    requestedSavedViewId.set("view-urgent-1");
    expect(requestedSavedViewId()).toBe("view-urgent-1");
    resetTeamP1State();
    expect(requestedSavedViewId()).toBeNull();

    selectedSquadId.set("sq-backend");
    expect(selectedSquadId()).toBe("sq-backend");
    selectedSquadId.set(null);
  });
});
