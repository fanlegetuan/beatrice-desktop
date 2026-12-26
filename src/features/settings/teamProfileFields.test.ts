import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { connectionMode, credentials } from "../../state/appStore";
import { scopedStorageKey } from "../../state/persistence";
import {
  loadTeamProfileState,
  resetTeamProfileState,
  saveTeamProfilePatch,
  teamProfileDescription,
  teamProfileTimezone,
} from "./TeamProfileFieldsSection";

test("TeamProfileFieldsSection: persists Demo bio/timezone under account scope & sends PATCH /team/v1/me in Real mode", async () => {
  const prevMode = connectionMode();
  const prevCreds = credentials();
  const origFetch = globalThis.fetch;

  try {
    // 1. Demo mode cold-restart persistence under account scope
    resetTeamProfileState();
    connectionMode.set("demo");
    credentials.set({
      controlPlaneUrl: "http://127.0.0.1:8000",
      userId: "usr-profile-test-a",
      username: "profile-a",
      displayName: "Profile A",
      nodeId: "node-1",
      nodeUrl: "http://127.0.0.1:8001",
      nodeAccessToken: "tok",
      nodeExpiresAt: Date.now() + 60_000,
    });
    expect(await saveTeamProfilePatch({ profile_description: "Rust + Direct2D engineer", timezone: "Asia/Tokyo" })).toBe(true);
    expect(teamProfileDescription()).toBe("Rust + Direct2D engineer");
    expect(teamProfileTimezone()).toBe("Asia/Tokyo");

    // Simulate cold restart & rehydrate
    resetTeamProfileState();
    expect(teamProfileDescription()).toBe("");
    await loadTeamProfileState("demo", credentials());
    expect(teamProfileDescription()).toBe("Rust + Direct2D engineer");
    expect(teamProfileTimezone()).toBe("Asia/Tokyo");

    // 2. Real mode wire contract verification: PATCH /team/v1/me
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response(
        JSON.stringify({ id: "usr-profile-test-a", profile_description: "Updated bio", timezone: "UTC" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    connectionMode.set("real");
    expect(await saveTeamProfilePatch({ profile_description: "Updated bio", timezone: "UTC" })).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].url).toBe("http://127.0.0.1:8000/team/v1/me");
    expect(calls[0].body).toEqual({ profile_description: "Updated bio", timezone: "UTC" });

    // Cleanup demo key
    const k = scopedStorageKey("team.me.profile.v1", "usr-profile-test-a");
    if (k) await Storage.removeItem(k);
  } finally {
    globalThis.fetch = origFetch;
    connectionMode.set(prevMode);
    credentials.set(prevCreds);
    resetTeamProfileState();
  }
});
