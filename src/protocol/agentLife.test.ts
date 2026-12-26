/** How the agents of Solo are run beside what is said to them: goals, resuming, another engine, reviews, skills learned. §62. */
import { expect, test } from "nsh/test";
import { agentPrompt } from "../agent/agentPrompt";
import { CLAUDE_TOOL_GUARDS } from "../agent/claudeEnvironment";
import { memoryScope } from "../agent/serverMemory";
import { compareSkill, readProposal } from "../agent/skillProposal";
import { messagesBySession, sendSoloMessage, sessions, setSessionGoal } from "../state/appStore";
import { spokenText } from "../state/app/agentText";
import "../state/app/afterTurn";
import { isClosedTask, isListedSession, listedSessions, sidebarPinnedStyle } from "../state/app/coreSignals";
import { startForDraft } from "../state/app/draftAgents";
import { continueTasks, findInterrupted, forgetInterruption, interruptedTasks, isInterrupted, leaveInterrupted } from "../state/app/interruptedTasks";
import { guessNextPrompt, nextPromptOf } from "../state/app/nextPrompt";
import { fillSummaries } from "../state/app/pinnedSummaries";
import { wakeGoal } from "../state/app/goals";
import { applySkill, reviewSkill, startLearning } from "../state/app/learning";
import { learnRuns } from "../state/learnStore";
import { startReview } from "../state/app/reviews";
import { APP_COMMAND_NAMES } from "../components/new-chat/appCommands";
import { dropEchoedTitles, linkIssueIdentifiers, spaceOfPrefix } from "../state/issueRefs";
import { wait, withClaudeNode, type FakeAgent } from "./fixtures/claudeNode";
import { waitUntil } from "./fixtures/waitUntil";

const task = (id: string) => sessions().find((session) => session.id === id)!;
const shown = (id: string) => (messagesBySession()[id] ?? []).map((message) => message.systemCard?.cardType ?? `${message.role}: ${message.content}`);
const verdict = (status: string, reason = "r") => `\n\`\`\`json\n{"goal_status":"${status}","reason":"${reason}"}\n\`\`\``;
const reply = async (agent: FakeAgent, text: string): Promise<void> => {
  agent.say(text);
  agent.finish();
  await wait(250);
};

test("an agent is told how this app works, a reviewer only what it needs", () => {
  const all = agentPrompt({ engine: "claude-code", memoryIndex: "# Memory Index\n- one" });
  expect(["cindy-ui", "You are Beatrice.", "# Memory Index"].every((part) => all.includes(part))).toBe(true);
  expect(agentPrompt({ engine: "codex", memoryIndex: null, readOnly: true }).includes("cindy-ui")).toBe(false);
  // The server refuses to start an agent with any other.
  expect(CLAUDE_TOOL_GUARDS.every((guard) => JSON.stringify(guard).includes("__") || JSON.stringify(guard).includes("AskUserQuestion"))).toBe(true);
  expect(memoryScope("awb://proj")).toBe("ssh:awb:awb://proj");
});

test("what is added to a message is not shown as part of it", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    await sendSoloMessage("hello");
    await waitUntil(() => agents.length >= 1 && agents[0]!.heard.length >= 1, { label: "agent received hello" });
    expect(agents[0]!.heard[0]!.startsWith("hello\n\n[UI language]")).toBe(true);
    expect(spokenText(agents[0]!.heard[0]!)).toBe("hello");
    expect(shown(lead.id)[0]).toBe("user: hello");
  });
});

test("a goal goes on by itself until the agent says it is met", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    setSessionGoal(lead.id, "Make the tests pass");
    await waitUntil(() => agents.length >= 1 && agents[0]!.heard.length >= 1, { label: "goal turn 1 started" });
    const [agent] = agents;
    expect(agent!.heard.length).toBe(1);
    expect(spokenText(agent!.heard[0]!)).toBe("Make the tests pass");
    await reply(agent!, `Looking.${verdict("continue", "two left")}`);
    await waitUntil(() => agent!.heard.length >= 2, { label: "goal auto-continued" });
    expect(agent!.heard.length).toBe(2);
    expect(agent!.heard[1]!.includes("two left")).toBe(true);
    expect(task(lead.id).goal).toMatchObject({ status: "active", turnsUsed: 1 });
    await reply(agent!, `Done.${verdict("complete")}`);
    await waitUntil(() => (task(lead.id).goal ?? null) === null && shown(lead.id).at(-1) === "goal-complete", { label: "goal completed" });
    expect(agent!.heard.length).toBe(2);
    expect(task(lead.id).goal ?? null).toBe(null);
    const rows = shown(lead.id);
    expect(rows.filter((row) => row.startsWith("user:"))).toEqual(["user: Make the tests pass"]);
    expect(rows.at(-1)).toBe("goal-complete");
  });
});

test("a goal that needs the user stops; a task that is opened goes on with its own", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    setSessionGoal(lead.id, "Ship");
    await waitUntil(() => agents.length >= 1 && agents[0]!.heard.length >= 1, { label: "goal started" });
    await reply(agents[0]!, `Which one?${verdict("blocked", "needs a key")}`);
    await waitUntil(() => task(lead.id).goal?.status === "blocked", { label: "goal marked blocked" });
    expect(agents[0]!.heard.length).toBe(1);
    expect(task(lead.id).goal).toMatchObject({ status: "blocked", lastReason: "needs a key" });
    wakeGoal(lead.id);
    await wait(250);
    expect(agents[0]!.heard.length).toBe(1);
    sessions.set(sessions().map((session) => ({ ...session, goal: { ...session.goal!, status: "active" } })));
    wakeGoal(lead.id);
    await waitUntil(() => agents[0]!.heard.length >= 2, { label: "woken active goal sent next prompt" });
    expect(agents[0]!.heard.length).toBe(2);
  });
});

test("another model tells nobody anything, another engine is told what was said", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    await sendSoloMessage("the word is lemon");
    await waitUntil(() => agents.length >= 1 && agents[0]!.heard.length >= 1, { label: "initial prompt heard" });
    await reply(agents[0]!, "Noted: lemon.");
    // As after `/model` for one of the other engine and back: what ran it last is known.
    sessions.set(sessions().map((session) => ({ ...session, ranWith: { engine: "codex", model: "gpt-a" } })));
    await sendSoloMessage("which word?");
    await waitUntil(() => (agents.at(-1)?.heard.at(-1) ?? "").includes("which word?"), { label: "switched-engine prompt heard" });
    const heard = agents.at(-1)!.heard.at(-1)!;
    expect(["the word is lemon", "Noted: lemon.", "which word?"].every((part) => heard.includes(part))).toBe(true);
    expect(spokenText(heard)).toBe("which word?");
    expect(shown(lead.id).includes("agent-switch")).toBe(true);
    expect(task(lead.id).ranWith?.engine).toBe("claude-code");
  });
});

test("a review reads in a task of its own that no list shows, and what it finds goes to the agent", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    await sendSoloMessage("write a parser");
    await waitUntil(() => agents.length >= 1 && agents[0]!.heard.length >= 1, { label: "lead heard parser prompt" });
    await reply(agents[0]!, "Written.");
    await startReview(task(lead.id), "", []);
    await waitUntil(
      () => agents.length >= 2 && agents[1]!.heard.length >= 1 && sessions().some((s) => s.purpose?.kind === "review"),
      { label: "reviewer agent started" },
    );
    const reviewer = sessions().find((session) => session.purpose?.kind === "review")!;
    expect(isListedSession(reviewer)).toBe(false);
    expect(listedSessions().length).toBe(1);
    expect(agents.length).toBe(2);
    expect(agents[1]!.heard[0]!.includes("write a parser")).toBe(true);
    await reply(agents[1]!, "The parser forgets commas.\n<review-findings count=\"1\"/>");
    await waitUntil(() => agents[0]!.heard.length >= 2, { label: "review findings forwarded to lead" });
    const card = messagesBySession()[lead.id]!.find((message) => message.systemCard?.cardType === "review")!.systemCard!;
    expect(card.data).toMatchObject({ status: "completed", reviewerSessionId: reviewer.id });
    expect(String(card.data?.result).includes("review-findings")).toBe(false);
    expect(agents[0]!.heard.length).toBe(2);
    expect(agents[0]!.heard[1]!.includes("forgets commas")).toBe(true);
    expect(spokenText(agents[0]!.heard[1]!)).toBe("");
    // Nobody can go on talking to it.
    await sendSoloMessage("and now?", { sessionId: reviewer.id });
    expect(agents[1]!.heard.length).toBe(1);
  });
});

test("a skill is taken only if it is one and says what it changes", () => {
  const file = (path: string, text: string) => ({ path, bytes: new TextEncoder().encode(text) });
  const main = "---\nname: fix-build\ndescription: >\n  How to fix\n  the build\n---\nRun it.";
  expect(readProposal([])).toEqual({ reason: "the agent produced no skill directory" });
  expect("reason" in readProposal([file("a/SKILL.md", "no head")])).toBe(true);
  expect("reason" in readProposal([file("a/SKILL.md", main), file("b/SKILL.md", main)])).toBe(true);
  const proposal = readProposal([file("fix/SKILL.md", main), file("fix/run.sh", "make"), file("fix/.env", "KEY=1"), file("fix/node_modules/x.js", "")]);
  if ("reason" in proposal) throw new Error(proposal.reason);
  expect([proposal.name, proposal.files.map((entry) => entry.path)]).toEqual(["fix-build", ["SKILL.md", "run.sh"]]);
  const changes = compareSkill(new Map([["SKILL.md", main], ["old.sh", "x"]]), proposal);
  expect(changes.map((change) => [change.path, change.kind])).toEqual([["old.sh", "removed"], ["run.sh", "added"]]);
});

test("the palette offers the commands of the app", () => {
  for (const command of ["review", "learn", "workflows", "jump-session", "cmd", "side"]) expect((APP_COMMAND_NAMES as readonly string[]).includes(command)).toBe(true);
});

test("an issue named in Solo belongs to the only space with its prefix", () => {
  const all = [{ id: "s1", issue_prefix: "ABC" }, { id: "s2", issue_prefix: "DUP" }, { id: "s3", issue_prefix: "DUP" }];
  expect([spaceOfPrefix(all, "ABC"), spaceOfPrefix(all, "DUP"), spaceOfPrefix(all, "X")]).toEqual(["s1", null, null]);
});

test("a title is not said twice", () => {
  const titled = (text: string) => dropEchoedTitles(linkIssueIdentifiers(text, () => "u1"), () => "修按钮");
  const link = "[ABC-12](mention://issue/u1)";
  expect(titled("| ABC-12：修按钮 | 紧急 |")).toBe(`| ${link} | 紧急 |`);
  expect(titled("另见 ABC-12 修按钮。")).toBe(`另见 ${link}。`);
  expect(titled("修按钮（ABC-12）好了")).toBe(`${link}好了`);
  expect(titled("ABC-12 **修按钮** 好了")).toBe(`${link} 好了`);
  expect(titled("ABC-12 修按钮和表单")).toBe(`${link} 修按钮和表单`);
});

test("a task named in a message is told to the agent as quoted data", async () => {
  await withClaudeNode(async ({ agents, lead }) => {
    const old = { ...lead, id: "old-1", title: "Login" };
    sessions.set([...sessions(), old]);
    const said = (id: string, role: "user" | "assistant", content: string) => ({ id, sessionId: old.id, role, content, createdAt: 1 });
    messagesBySession.set({ ...messagesBySession(), [old.id]: [said("m1", "user", "why does it time out"), said("m2", "assistant", "The token was too old.")] });
    await sendSoloMessage("go on with [Login](beatrice://session/old-1), not [this](beatrice://session/gone)");
    await waitUntil(() => agents.length >= 1 && agents[0]!.heard.length >= 1, { label: "quoted reference heard" });
    const heard = agents[0]!.heard[0]!;
    const payload = /json_utf16_length=(\d+)\n(\{.*\})\nEND_SESSION/.exec(heard)!;
    expect(Number(payload[1])).toBe(payload[2]!.length);
    const { references } = JSON.parse(payload[2]!) as { references: Array<{ title: string; messages: Array<{ content: string }> }> };
    expect(references.map((entry) => [entry.title, entry.messages.map((message) => message.content)])).toEqual([["Login", ["why does it time out", "The token was too old."]]]);
    expect(spokenText(heard)).toBe("go on with [Login](beatrice://session/old-1), not [this](beatrice://session/gone)");
  });
});

test("after a turn the next message is guessed once somebody looks, and a pinned card gets a summary", async () => {
  await withClaudeNode(async ({ agents, rpc, lead }) => {
    const asked = () => rpc.filter((call) => call.method === "model_oneshot").length;
    await sendSoloMessage("write a parser");
    await waitUntil(() => agents.length >= 1 && agents[0]!.heard.length >= 1, { label: "parser prompt heard" });
    await reply(agents[0]!, "Written.");
    const before = asked();
    expect(nextPromptOf(lead.id)).toBe("");
    await guessNextPrompt(lead.id);
    expect(asked()).toBe(before + 1);
    expect(nextPromptOf(lead.id)).toBe("Add tests.");
    await guessNextPrompt(lead.id);
    expect(asked()).toBe(before + 1);
    await sendSoloMessage("thanks");
    expect(nextPromptOf(lead.id)).toBe("");
    await reply(agents[0]!, "Welcome.");

    sessions.set(sessions().map((session) => ({ ...session, pinned: true })));
    sidebarPinnedStyle.set("card");
    await fillSummaries();
    expect(task(lead.id).summary).toBe("Add tests.");
    sidebarPinnedStyle.set("list");
    await sendSoloMessage("more");
    await waitUntil(() => agents[0]!.heard.length >= 3, { label: "follow-up prompt heard" });
    await reply(agents[0]!, "Done.");
    expect(task(lead.id).summary ?? null).toBe(null);
    sidebarPinnedStyle.set("text");
  });
});

test("a skill is learned in a project of its own, looked at, installed, and the project goes", async () => {
  await withClaudeNode(async ({ agents, rpc, lead }) => {
    await sendSoloMessage("how do I fix the build");
    await waitUntil(() => agents.length >= 1 && agents[0]!.heard.length >= 1, { label: "build prompt heard" });
    await reply(agents[0]!, "Run make clean first.");
    const answer = globalThis.fetch;
    const main = "---\nname: fix-build\ndescription: How to fix the build\n---\nRun make clean.";
    const put: string[] = [];
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const body = typeof init?.body === "string" && init.body.startsWith("{") ? (JSON.parse(init.body) as { id: number; method?: string }) : null;
      if (body?.method === "fs_tree") {
        rpc.push({ method: "fs_tree", params: {} });
        const result = { items: [{ type: "dir", name: "fix-build", relPath: "fix-build" }, { type: "file", name: "SKILL.md", relPath: "fix-build/SKILL.md" }] };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (body) return answer(url as string, init);
      put.push(`${init?.method ?? "GET"}`);
      return new Response(init?.method && init.method !== "GET" ? "{}" : main, { status: 200 });
    }) as typeof fetch;
    try {
      await startLearning(task(lead.id), "");
      await waitUntil(() => learnRuns().length >= 1 && agents.length >= 2 && agents[1]!.heard.length >= 1, {
        label: "learn agent started",
      });
      const run = learnRuns()[0]!;
      expect(run.status).toBe("distilling");
      const learner = task(run.sessionId!);
      expect(learner.purpose).toEqual({ kind: "learn", sourceSessionId: lead.id });
      expect(agents[1]!.heard[0]!.includes("Run make clean first.")).toBe(true);
      expect(shown(learner.id)[0]).toBe("user: /learn (distill current conversation)");
      await reply(agents[1]!, "Written.");
      await waitUntil(() => learnRuns()[0]?.status === "awaiting-review", { label: "learn awaiting review" });
      expect(learnRuns()[0]).toMatchObject({ status: "awaiting-review", skillName: "fix-build" });
      expect(shown(lead.id).at(-1)).toBe("learn");
      const review = await reviewSkill(run.id);
      expect(review.changes).toEqual([{ path: "SKILL.md", kind: "added", before: "", after: main }]);
      expect(await applySkill(run.id, review)).toBe("fix-build");
      await waitUntil(() => learnRuns()[0]?.status === "applied", { label: "skill applied" });
      expect(learnRuns()[0]!.status).toBe("applied");
      expect(rpc.some((call) => call.method === "skill_install" || call.method === "skill_install_package")).toBe(true);
      expect(rpc.some((call) => call.method === "workspace_delete")).toBe(true);
      expect(isClosedTask(task(learner.id))).toBe(true);
    } finally {
      globalThis.fetch = answer;
    }
  });
});

test("only turns that had not ended when the app closed can go on, several at once", async () => {
  await withClaudeNode(async ({ agents, rpc, lead }) => {
    await sendSoloMessage("one");
    await waitUntil(() => typeof task(lead.id).openTurnAt === "number", { label: "openTurnAt set" });
    expect(typeof task(lead.id).openTurnAt).toBe("number");
    // One that runs now is not cut off.
    expect(isInterrupted(task(lead.id))).toBe(false);
    await reply(agents[0]!, "Done.");
    expect(task(lead.id).openTurnAt ?? null).toBe(null);

    const cut = (id: string, more = {}) => ({ ...lead, id, title: id, serverSessionId: `srv-${id}`, resumeId: `r-${id}`, openTurnAt: 1_000, ...more });
    sessions.set([task(lead.id), cut("x"), cut("y"), cut("ended", { openTurnAt: null }), cut("old", { archived: true }), cut("refused")]);
    messagesBySession.set({ ...messagesBySession(), x: [{ id: "x1", sessionId: "x", role: "user", content: "go", createdAt: 1_000 }, { id: "x2", sessionId: "x", role: "assistant", content: "", createdAt: 2_000, toolCalls: [{ id: "t", name: "Bash", summary: "make", output: "" }] }] });
    await findInterrupted();
    expect(rpc.filter((call) => call.method === "session_interrupted_resume_candidates").map((call) => call.params.session_ids)).toEqual([["srv-x", "srv-y", "srv-refused"]]);
    expect(interruptedTasks().map((found) => [found.sessionId, found.interruptedAt, found.lastCall?.name ?? null])).toEqual([["x", 2_000, "Bash"], ["y", 1_000, null]]);

    const both = interruptedTasks();
    forgetInterruption("y");
    expect(await continueTasks(both)).toBe(0);
    leaveInterrupted();
    await waitUntil(() => agents.length >= 2 && agents[1]!.heard.length >= 1, { label: "interrupted task resumed" });
    expect(agents.length).toBe(2);
    expect(agents[1]!.heard[0]!.includes("the app exited mid-run")).toBe(true);
    expect(shown("x").filter((row) => row.startsWith("user:"))).toEqual(["user: go"]);
    expect(task("x").openTurnAt! > 1_000).toBe(true);
  });
});

test("an agent starts while the first message is written, and answers it; one nobody writes to is ended", async () => {
  await withClaudeNode(async ({ agents, rpc, lead }) => {
    const created = () => rpc.filter((call) => call.method === "session_create").length;
    const draft = { ...lead, id: "draft-1", ephemeralDraft: true };
    sessions.set([lead, draft]);
    messagesBySession.set({ ...messagesBySession(), [draft.id]: [] });
    const leave = startForDraft(draft.id);
    await waitUntil(() => agents.length >= 1 && created() >= 1, { label: "draft-1 prewarm started" });
    expect([agents.length, created(), agents[0]!.heard.length]).toEqual([1, 1, 0]);
    await sendSoloMessage("hello", { sessionId: draft.id });
    await waitUntil(() => agents[0]!.heard.length >= 1, { label: "draft-1 heard hello" });
    leave();
    await wait();
    expect([agents.length, created(), agents[0]!.closed]).toEqual([1, 1, false]);
    expect(spokenText(agents[0]!.heard[0]!)).toBe("hello");
    expect(task(draft.id).serverSessionId).toBe("srv-1");
    expect(task(draft.id).resumeId ?? "").toBe(`sdk-srv-1`);

    // Another model chosen meanwhile: the first message starts its own, and not in the conversation nobody began.
    const other = { ...draft, id: "draft-2" };
    sessions.set([...sessions(), other]);
    messagesBySession.set({ ...messagesBySession(), [other.id]: [] });
    startForDraft(other.id);
    await waitUntil(() => agents.length >= 2 && created() >= 2, { label: "draft-2 prewarm started" });
    sessions.set(sessions().map((session) => (session.id === other.id ? { ...session, model: "claude-b" } : session)));
    await sendSoloMessage("hi", { sessionId: other.id });
    await waitUntil(() => agents.length >= 3 && agents[1]!.closed && agents[2]!.heard.length >= 1, {
      label: "draft-2 switched model and started fresh agent",
    });
    expect(agents.length).toBe(3);
    expect(agents[1]!.closed).toBe(true);
    expect(spokenText(agents[2]!.heard[0]!)).toBe("hi");
    expect(JSON.stringify(agents[2]!.start).includes("sdk-srv-2")).toBe(false);

    const unread = { ...draft, id: "draft-3" };
    sessions.set([...sessions(), unread]);
    messagesBySession.set({ ...messagesBySession(), [unread.id]: [] });
    const go = startForDraft(unread.id);
    await waitUntil(() => agents.length >= 4, { label: "draft-3 prewarm started" });
    go();
    await waitUntil(() => agents[3]!.closed, { label: "draft-3 agent closed after leaving" });
    expect([agents.length, agents[3]!.closed]).toEqual([4, true]);
  });
});
