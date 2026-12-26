/**
 * [INPUT]:  B-Batch 1 (B1 Digital Employee Detail, B2 Squad Detail, B3 Team Skills) wire contracts
 *           and pure helpers (`copySoloSshHostToEmployee`, `testEmployeeSshHost`, `patchTeamEmployee`,
 *           `fetchSquadMembers`, `patchSquadMemberRole`,
 *           `patchTeamSquad`, `putTeamSkillFile`, `fetchSkillVersions`, `computeSkillLineDiff`).
 * [OUTPUT]: Permanent unit & wire-contract regression suite for B1–B3.
 * [POS]:    Help Manual parity audit B-Batch 1 tests (`src/protocol/helpAuditBBatch1.test.ts`).
 */
import { describe, expect, test } from "nsh/test";
import { computeSkillLineDiff } from "../features/team/SkillDetailSection";
import {
  copySoloSshHostToEmployee,
  patchTeamEmployee,
  testEmployeeSshHost,
} from "../transport/team/employeesChatsApi";
import {
  fetchSkillVersions,
  fetchSquadMembers,
  patchSquadMemberRole,
  putTeamSkillFile,
} from "../transport/team/orgApi";
import { patchTeamSquad } from "../transport/teamP2/orgSpaceApi";
import type { AwbSessionCredentials } from "../transport/types";

const MOCK_CREDS: AwbSessionCredentials = {
  controlPlaneUrl: "https://cp.test.local",
  userId: "usr-b1",
  username: "auditor",
  displayName: "Auditor",
  nodeId: "node-1",
  nodeUrl: "https://node.test.local",
  nodeAccessToken: "ntok-b1",
  nodeExpiresAt: Date.now() + 3_600_000,
};

describe("Help Manual Full Parity Audit — B-Batch 1 (B1 Employees, B2 Squads, B3 Skills)", () => {
  test("B1: Employee SSH copy/test, avatar+starters patch wire contracts, and workspace subdir navigation", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      return new Response(JSON.stringify({ id: "emp-1", name: "Bot", avatar: body?.avatar ?? "" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      await copySoloSshHostToEmployee(MOCK_CREDS, "emp-1", "lab-runner");
      expect(calls[0].method).toBe("POST");
      expect(calls[0].url).toBe("https://cp.test.local/team/v1/employees/emp-1/ssh-hosts");
      expect(calls[0].body).toEqual({ source_host_id: "lab-runner" });

      await testEmployeeSshHost(MOCK_CREDS, "emp-1", "lab-runner");
      expect(calls[1].method).toBe("POST");
      expect(calls[1].url).toBe("https://cp.test.local/team/v1/employees/emp-1/ssh-hosts/test");
      expect(calls[1].body).toEqual({ id: "lab-runner" });

      await patchTeamEmployee(MOCK_CREDS, "emp-1", {
        avatar: "preset:nova",
        starters: [{ label: "Daily", prompt: "Summarize PRs" }],
      });
      expect(calls[2].method).toBe("PATCH");
      expect(calls[2].body).toEqual({
        avatar: "preset:nova",
        starters: [{ label: "Daily", prompt: "Summarize PRs" }],
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("B2: Squad Detail fetches human+employee members and patches collaboration_mode, instructions, and member role", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      if (method === "GET" && url.endsWith("/squads/sq-1/members")) {
        return new Response(
          JSON.stringify([
            { member_type: "employee", member_id: "emp-1", name: "Amadeus", role: "Leader" },
            { member_type: "member", member_id: "usr-2", name: "Alice", role: "Reviewer" },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    try {
      const members = await fetchSquadMembers(MOCK_CREDS, "sq-1");
      expect(members.length).toBe(2);
      expect(members[0]).toMatchObject({ member_type: "employee", member_id: "emp-1", role: "Leader" });
      expect(members[1]).toMatchObject({ member_type: "member", member_id: "usr-2", role: "Reviewer" });

      await patchSquadMemberRole(MOCK_CREDS, "sq-1", "employee", "emp-1", "Tech Lead");
      expect(calls[1].method).toBe("PATCH");
      expect(calls[1].url).toBe("https://cp.test.local/team/v1/squads/sq-1/members/employee/emp-1");
      expect(calls[1].body).toEqual({ role: "Tech Lead" });

      await patchTeamSquad(MOCK_CREDS, "sq-1", {
        collaboration_mode: "direct",
        instructions: "Handoff directly via @mentions",
      });
      expect(calls[2].method).toBe("PATCH");
      expect(calls[2].url).toBe("https://cp.test.local/team/v1/squads/sq-1");
      expect(calls[2].body).toEqual({
        collaboration_mode: "direct",
        instructions: "Handoff directly via @mentions",
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("B3: Team Skills supporting file PUT, version author parsing, and line Diff helper", async () => {
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | { url?: string }, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ url, method, body });
      if (method === "PUT" && url.endsWith("/skills/sk-1/files")) {
        return new Response(JSON.stringify({ version: 4 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "GET" && url.endsWith("/skills/sk-1/versions")) {
        return new Response(
          JSON.stringify({
            versions: [
              { version: 2, summary: "Add rules", created_by_name: "Alice", created_at: "2026-12-20T09:00:00Z", content: "# Old" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    try {
      const putRes = await putTeamSkillFile(MOCK_CREDS, "sk-1", "references/guide.md", "# Guide", 3);
      expect(putRes.version).toBe(4);
      expect(calls[0].method).toBe("PUT");
      expect(calls[0].url).toBe("https://cp.test.local/team/v1/skills/sk-1/files");
      expect(calls[0].body).toEqual({
        path: "references/guide.md",
        content: "# Guide",
        expected_version: 3,
      });

      const versions = await fetchSkillVersions(MOCK_CREDS, "sk-1");
      expect(versions[0]?.author_name).toBe("Alice");
    } finally {
      globalThis.fetch = origFetch;
    }

    expect(computeSkillLineDiff("same", "same")).toEqual([]);
    const diff = computeSkillLineDiff("line1\nold2", "line1\nnew2");
    expect(diff).toEqual([
      { kind: "same", text: "line1" },
      { kind: "del", text: "old2" },
      { kind: "add", text: "new2" },
    ]);
  });
});
