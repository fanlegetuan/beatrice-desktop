/** A Lead and its workers, both through the real runtime: only the node is a stand-in. */
import { expect, test } from "nsh/test";
import { registerDesktopTools } from "../desktop-tools";
import { ensureDesktopToolsHostRegistered } from "../state/desktopToolsHost";
ensureDesktopToolsHostRegistered();
import { readOrcaMessage, formatOrcaMessage } from "../state/orcaMessages";
import { leadAwaitsReports } from "../state/orcaTurns";
import { orcaWorkers, resetOrcaState } from "../state/orcaStore";
import { messagesBySession, sendSoloMessage } from "../state/appStore";
import { queuedMessagesBySession } from "../state/soloInteractionStore";
import { withClaudeNode, wait, type FakeAgent } from "./fixtures/claudeNode";
import { waitUntil } from "./fixtures/waitUntil";
import { spokenText } from "../state/app/agentText";

const ORCA = "beatrice_orca";
const BRIDGE = "orca_worker_bridge";

async function startLead(agents: FakeAgent[]): Promise<FakeAgent> {
  resetOrcaState();
  registerDesktopTools();
  await sendSoloMessage("split this up");
  return agents[0]!;
}

test("the messages between Lead and worker are recognised again", () => {
  for (const message of [
    { from: "lead" as const, body: "do\n\n---\nthis", workerId: "w1" },
    { from: "worker" as const, body: "done\nreally", workerId: "w1", role: "dev, ops" },
    { from: "worker" as const, body: "plain" },
  ]) {
    expect(readOrcaMessage(formatOrcaMessage(message))).toEqual(message);
  }
  expect(readOrcaMessage("[From Orca] hello")).toBe(null);
});

test("a Lead starts a team, its worker works and reports by itself or by hand", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    const boss = await startLead(agents);
    expect((await boss.tools(ORCA)).length).toBe(21);
    expect(((boss.start.systemPrompt as { append?: string }).append ?? "").includes("You are the lead agent")).toBe(false);
    expect((await boss.call(ORCA, "create_worker", { role: "developer", label: "dev" })).errorCode).toBe("NOT_FOUND");
    expect((await boss.call(ORCA, "end_team")).errorCode).toBe("NOT_ENABLED");
    expect((await boss.call(ORCA, "start_team")).reused).toBe(false);
    expect((await boss.call(ORCA, "start_team")).errorCode).toBe("ALREADY_ENABLED");

    const made = await boss.call(ORCA, "create_worker", { role: "developer", label: "dev", initial_task: "build it" });
    expect([made.ok, made.dispatched, made.agent]).toEqual([true, true, "claude-code"]);
    expect((await boss.call(ORCA, "create_worker", { role: "x", label: "DEV" })).errorCode).toBe("DUPLICATE_LABEL");
    const worker = agents[1]!;
    const id = String(made.worker_id);
    expect(worker.heard[0]).toBe(formatOrcaMessage({ from: "lead", body: "build it", workerId: id }));
    expect(((worker.start.systemPrompt as { append?: string }).append ?? "").includes(`worker_id=${id}`)).toBe(true);
    expect((await worker.tools(BRIDGE)).length).toBe(8);
    expect((await worker.tools(ORCA)).length).toBe(0);
    expect(leadAwaitsReports(lead.id)).toBe(true);

    // The Lead is still busy: the report waits, and may still be changed by who wrote it.
    worker.say("looking");
    worker.say("built it");
    worker.finish();
    await waitUntil(() => !leadAwaitsReports(lead.id) && (queuedMessagesBySession()[lead.id]?.length ?? 0) === 1, {
      label: "worker report queued for busy lead",
    });
    expect(leadAwaitsReports(lead.id)).toBe(false);
    const waiting = await boss.call(ORCA, "get_worker_queue_status");
    expect([waiting.queued_count, (waiting.queue as Array<{ source: string }>)[0]!.source]).toEqual([1, "worker"]);
    expect(((await worker.call(BRIDGE, "get_lead_queue_status", { worker_id: id })).messages as unknown[]).length).toBe(1);
    expect((await worker.call(BRIDGE, "lead_status", { worker_id: "somebody" })).ok).toBe(false);
    expect((await worker.call(BRIDGE, "cancel_queued_report", { worker_id: id, queued_message_id: queuedMessagesBySession()[lead.id]![0]!.id })).ok).toBe(false);

    // Now it is the Lead's turn, with an agent that knows it is one.
    boss.finish();
    await waitUntil(() => agents.length >= 3 && (agents.at(-1)?.heard.length ?? 0) >= 1, {
      label: "lead restarted with queued worker report",
    });
    const again = agents.at(-1)!;
    expect(again === boss).toBe(false);
    expect(((again.start.systemPrompt as { append?: string }).append ?? "").includes("You are the lead agent")).toBe(true);
    const report = readOrcaMessage(again.heard[0]!)!;
    expect([report.workerId, report.role]).toEqual([id, "developer"]);
    expect(report.body).toContain("built it");
    again.finish();
    await waitUntil(() => !(messagesBySession()[lead.id] ?? []).some((m) => m.streaming), {
      label: "lead report turn finished",
    });

    // Told by hand, it is not told again.
    const session = String(made.worker_session_id);
    expect((await again.call(ORCA, "send_to_worker", { target_session_id: session, message: "test it" })).wake_kind).toBe("already-active");
    expect((await worker.call(BRIDGE, "send_to_lead", { worker_id: id, message: "all green" })).ok).toBe(true);
    await waitUntil(() => again.heard.length >= 2, {
      label: "manual report delivered to lead",
    });
    worker.finish();
    await wait(30);
    expect(again.heard.length).toBe(2);
    expect(readOrcaMessage(spokenText(again.heard[1]!))!.body).toBe("all green");
    expect((messagesBySession()[lead.id] ?? []).filter((message) => message.role === "user").length).toBe(3);
    const history = await worker.call(BRIDGE, "read_lead_history", { worker_id: id, limit: 1 });
    expect((history.messages as unknown[]).length).toBe(1);
    expect(typeof history.next_cursor).toBe("string");
  });
});

test("a busy worker's queue: order, corrections, an interruption, an error", async () => {
  await withClaudeNode(async ({ agents }) => {
    const boss = await startLead(agents);
    await boss.call(ORCA, "start_team");
    const made = await boss.call(ORCA, "create_worker", { role: "dev", label: "w", initial_task: "one" });
    const [worker_id, target_session_id] = [String(made.worker_id), String(made.worker_session_id)];
    const worker = agents[1]!;
    const send = (message: string, delivery?: string) => boss.call(ORCA, "send_to_worker", { target_session_id, message, ...(delivery ? { delivery } : {}) });
    const [two, three, four] = [await send("two"), await send("three"), await send("four")];
    expect([two.wake_kind, (three.earlier_queued_messages as unknown[]).length]).toEqual(["queued", 1]);
    const queue = async () => ((await boss.call(ORCA, "get_worker_queue_status", { worker_id })).queue as Array<{ content: string }>).map((item) => item.content);
    expect((await boss.call(ORCA, "move_queued_message", { worker_id, queued_message_id: four.queued_message_id, position: 0 })).position).toBe(0);
    expect(await queue()).toEqual(["four", "two", "three"]);
    expect((await boss.call(ORCA, "merge_queued_messages", { worker_id, queued_message_ids: [four.queued_message_id, three.queued_message_id], message: "x" })).errorCode).toBe("QUEUE_CHANGED");
    await boss.call(ORCA, "merge_queued_messages", { worker_id, queued_message_ids: [two.queued_message_id, three.queued_message_id], message: "two and three" });
    await boss.call(ORCA, "update_queued_message", { worker_id, queued_message_id: four.queued_message_id, message: "4" });
    expect(await queue()).toEqual(["4", "two and three"]);
    expect((await send("hint", "steer")).steered).toBe(true);
    expect(worker.heard.at(-1)).toContain("hint");

    const stopped = await boss.call(ORCA, "interrupt_worker", { target_session_id, message: "drop that" });
    await waitUntil(() => worker.interrupted === 1 && Boolean(worker.heard.at(-1)?.includes("drop that")), {
      label: "worker interrupted and received replacement message",
    });
    expect([stopped.stop_outcome, worker.interrupted]).toEqual(["requested", 1]);
    expect(worker.heard.at(-1)).toContain("drop that");
    expect(await queue()).toEqual(["4", "two and three"]);

    const heard = worker.heard.length;
    worker.finish(); // of the turn that was stopped
    worker.fail("out of memory");
    await waitUntil(async () => (await boss.call(ORCA, "read_worker", { worker_id })).status === "error", {
      label: "worker transitioned to error status",
    });
    const status = await boss.call(ORCA, "read_worker", { worker_id });
    expect(status.status).toBe("error");
    expect(JSON.stringify(status.turnError)).toContain("out of memory");
    expect(worker.heard.length).toBe(heard);
    expect((await boss.call(ORCA, "get_worker_queue_status", { worker_id })).queue_paused).toBe(true);
    // The next order starts with what waited longest.
    expect((await send("five")).wake_kind).toBe("queued");
    await waitUntil(() => Boolean(worker.heard.at(-1)?.includes("4")), {
      label: "oldest queued message drained after recovery",
    });
    expect(worker.heard.at(-1)).toContain("4");
    expect(await queue()).toEqual(["two and three", "five"]);
    expect((await boss.call(ORCA, "idle_worker", { worker_id })).errorCode).toBe("BUSY");
    await boss.call(ORCA, "archive_worker", { worker_id });
    expect(worker.closed).toBe(true);
    expect((await send("six")).errorCode).toBe("NOT_FOUND");
  });
});

test("several workers at once, with worktrees and within the limit", async () => {
  await withClaudeNode(async ({ agents, rpc }) => {
    const boss = await startLead(agents);
    await boss.call(ORCA, "start_team");
    const one = (label: string, more = {}) => ({ role: "dev", label, ...more });
    expect((await boss.call(ORCA, "create_workers", { workers: [one("a")] })).errorCode).toBe("INVALID_ARGS");
    const first = await boss.call(ORCA, "create_workers", { workers: [one("a", { new_worktree: { name: "side" } }), one("b", { model: "nope" }), one("c", { model: "gpt-a", effort: "low" })] });
    expect([first.success_count, first.failure_count, first.skipped_count]).toEqual([2, 1, 0]);
    expect(rpc.find((call) => call.method === "worktree_create")!.params).toEqual({ workspace: "proj", name: "side", source_branch: "HEAD" });
    expect((first.results as Array<{ agent: string }>)[2]!.agent).toBe("codex");
    const many = await boss.call(ORCA, "create_workers", { workers: Array.from({ length: 8 }, (_, index) => one(`m${index}`)) });
    expect([many.success_count, many.failure_count, many.skipped_count, many.stop_reason]).toEqual([6, 1, 1, "WORKER_LIMIT_HARD_EXCEEDED"]);
    expect((await boss.call(ORCA, "get_workspace_info")).worker_count).toBe(8);
    await boss.call(ORCA, "end_team");
    expect(orcaWorkers().every((worker) => worker.archived)).toBe(true);
    expect(rpc.some((call) => call.method === "worktree_remove")).toBe(false);
  });
});
