// The room protocol (docs/spec/room.md#room-protocol): one line per session, submitted when the session first reports idle, whose turn
// ends before any relayed message; a failure is reported and refuses the member.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { agentLine, createProtocolInjector, decisionLine, keyLine, memoryLine, roomProtocolLine, worktreeLine } from "./protocol";
import type { RelayPorts } from "./room-relay";
import { createConversationStatus } from "./conversation-status";

type State = "idle" | "working" | "blocked";

function fakeCore(initial: Record<string, State | null>) {
  let states = { ...initial };
  const listeners = new Set<(value: unknown) => void>();
  const submitted: { session: string; text: string }[] = [];
  const value = () => Object.entries(states).map(([session, state]) => ({ session, program: state === null ? null : { state } }));
  const set = (session: string, state: State) => {
    states = { ...states, [session]: state };
    for (const listener of [...listeners]) listener(value());
  };
  // The conversation status of the room is the tracker of the awaited members (docs/spec/room.md#conversation-status).
  const status = createConversationStatus([], value, () => []);
  const ports: Omit<RelayPorts, "answers" | "lines" | "persisted" | "open"> = {
    waiting: status.waiting,
    commands: {
      execute: async (name, params) => {
        if (name !== "core.session.send") throw new Error(`unexpected command ${name}`);
        submitted.push({ session: params.session as string, text: params.text as string });
        set(params.session as string, "working");
        queueMicrotask(() => set(params.session as string, "idle"));
        return {};
      },
    },
    surface: "room-1",
    sessions: value,
    watchSessions: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  // Ends the session: core.sessions no longer lists it.
  const end = (session: string) => {
    const { [session]: _ended, ...rest } = states;
    states = rest;
    for (const listener of [...listeners]) listener(value());
  };
  return { ports, submitted, set, end, status };
}

const claude = { id: "reviewer", name: "Claude", session: "s-1" };

describe("roomProtocolLine", () => {
  it("is one line with the speaker labels, the mention rule, the turn rule and the other members", () => {
    const line = roomProtocolLine("Claude", "room-1");
    expect(line).not.toMatch(/[\r\n]/);
    for (const part of ["[@owner]", "[@<member>]", "[@clubhouse]", "@<name>", "@Claude", "Members: sok status", "quoted data"]) {
      expect(line).toContain(part);
    }
  });

  it("states that a mention passes the next turn to the mentioned member (docs/spec/room.md#conversation)", () => {
    expect(roomProtocolLine("Claude", "room-1")).toContain("A mention @<name> gives that member the next turn; mention only to get an answer.");
  });

  it("states that the turn line holds every unseen record line and that only the answer ends the turn (docs/spec/room.md#conversation-first)", () => {
    const line = roomProtocolLine("Claude", "room-1");
    expect(line).toContain("A line ending [@clubhouse] turn <token> is your turn; it holds every record line you have not seen, and only your answer ends it, one answer per token.");
    expect(line).not.toContain("record.ack");
    expect(line).not.toContain("답하지 말고");
  });

  it("states the answer command with the room surface and the turn token, the shell form first (docs/spec/room.md#answer)", () => {
    const line = roomProtocolLine("Claude", "room-1");
    const shell = line.indexOf("sok soksak-plugin-agents-clubhouse.answer --surface room-1 --turn <token> --status <continue|settled> --index '<sentence>' --text '<text>', each ' in it as '\\''");
    const mcp = line.indexOf('MCP command_run {name: soksak-plugin-agents-clubhouse.answer, surface: room-1, params: {turn, status, index, text}}');
    expect(shell).toBeGreaterThan(0);
    expect(mcp).toBeGreaterThan(shell);
    expect(line).toContain("This protocol line takes no answer.");
  });

  it("states the rule of the index sentence (docs/spec/room.md#index-sentence)", () => {
    expect(roomProtocolLine("Claude", "room-1")).toContain("`--index` is one short sentence that states the main point of your answer, such as its conclusion or the fact it gives; it never restates the question or describes the act of answering.");
    expect(roomProtocolLine("Claude", "room-1", false)).toContain("--index '<sentence>'");
  });

  // C126: a member ran the one-line heredoc form and its shell refused it, so the form is one that every shell runs as given.
  it("gives an answer form without a heredoc, which a shell runs on one line (C126)", () => {
    const line = roomProtocolLine("Claude", "room-1");
    expect(line).not.toContain("<<");
    expect(line).not.toContain("$(");
  });

  it("keeps a text with quotes, a dollar sign and line breaks unchanged in sh, bash and zsh when written by the rule of the form", () => {
    const text = "@owner: it's done.\nCost: $5 and `x`; \"quoted\" \\ end";
    const quoted = `'${text.replaceAll("'", "'\\''")}'`;
    for (const shell of ["/bin/sh", "/bin/bash", "/bin/zsh"]) {
      expect(execFileSync(shell, ["-c", `printf %s ${quoted}`], { encoding: "utf8" })).toBe(text);
    }
  });
});

// C110 (docs/spec/room.md#agent-line): a program without --agent learns its agent from a room line.
describe("agentLine", () => {
  it("names the agent and the member and tells the member to read the agent file and its folder", () => {
    expect(agentLine("Codex-1", { agent: "developer", file: "/roles/dev/developer.md" })).toBe(
      "[@clubhouse] agent: you are developer, called @Codex-1. Read the agent file /roles/dev/developer.md and its folder /roles/dev, and follow them as your instructions from now on; this line takes no answer.",
    );
  });
});

// C148 (docs/spec/room.md#worktrees): the worktree line states the merge order to a member with a worktree after its protocol line.
describe("worktreeLine", () => {
  const tree = { root: "/work/game", worktree: "/home/p/soksak/worktrees/game-1a2b3c4d/tab-1/w1", branch: "clubhouse/tab-1/w1", integration: "main" };

  it("states the worktree, the branch and the merge order with the main checkout and the integration branch", () => {
    expect(worktreeLine(tree)).toBe(
      "[@clubhouse] worktree: you work in /home/p/soksak/worktrees/game-1a2b3c4d/tab-1/w1 on clubhouse/tab-1/w1. Merge main into it there, where conflicts are solved; test; run git -C /work/game merge --ff-only clubhouse/tab-1/w1, and when git refuses, merge main again and retry; name the commit in your answer; merge the newest main before new work. This line takes no answer.",
    );
  });

  it("is submitted after the protocol line to a member with a worktree, and no line names a worktree without one", async () => {
    const core = fakeCore({ "s-1": "idle" });
    const injector = createProtocolInjector(core.ports, () => {});
    expect(await injector.ensure({ ...claude, worktree: tree })).toEqual({ ok: true });
    expect(core.submitted.map((one) => one.text)).toEqual([roomProtocolLine("Claude", "room-1"), worktreeLine(tree), decisionLine(null)]);
    const plain = fakeCore({ "s-1": "idle" });
    await createProtocolInjector(plain.ports, () => {}).ensure(claude);
    for (const one of plain.submitted) expect(one.text).not.toContain("worktree");
  });
});

// C143-3 (docs/spec/room.md#memory): the memory line names the memory of the project and how a member keeps it.
describe("memoryLine", () => {
  it("states the memory folder, its index and log, the claim of a page and the commit of the memory", () => {
    expect(memoryLine("/work/game/.memory")).toBe(
      "[@clubhouse] memory: the memory of this project is /work/game/.memory, tracked by git. Read /work/game/.memory/index.md first and only the pages and logs that you need. When you learn or decide something that outlives this conversation, write it in a page there and keep one line per page in index.md; at more than 200 lines, move pages into topic folders, each with its own index.md, and keep one line per folder. Append ## <time> @<name>: <summary> to log/<YYYY-MM>.md of the month, the time in ISO 8601 with offset. Claim a page before you change it and release it only after your commit is merged; commit the memory with your work. This line takes no answer.",
    );
  });

  it("is submitted after the protocol line and the worktree line", async () => {
    const core = fakeCore({ "s-1": "idle" });
    const tree = { root: "/work/game", worktree: "/w", branch: "clubhouse/tab-1/w1", integration: "main" };
    await createProtocolInjector(core.ports, () => {}).ensure({ ...claude, worktree: tree, memory: "/work/game/.memory" });
    expect(core.submitted.map((one) => one.text)).toEqual([roomProtocolLine("Claude", "room-1"), worktreeLine(tree), memoryLine("/work/game/.memory"), decisionLine(null)]);
  });
});

// C215, C216 (docs/spec/room.md#decisions): the decision line tells every member that the room decides by discussion, asks the owner
// only what only the owner can answer, and offers a choice only of real plans that depend on what only the owner can weigh.
describe("decisionLine", () => {
  const COMMON =
    "[@clubhouse] decisions: the room decides by discussion: give your reasons, answer each objection and converge on one plan. Ask @owner only what only the owner can answer: their intent, a fact the room cannot find, or approval of an act that cannot be undone or that the owner reserved, such as a release or a deletion. Ask it as one plain question with your recommendation and its reason. Offer a choice only when each option is a real plan the room would carry out and the pick depends on what only the owner can weigh, such as time against completeness; state the cost of each and recommend one. Never add an option you would not recommend, never mix good and bad options, and never ask what the owner's instructions already answer or what the room can decide.";

  it("tells the leader to decide when the discussion does not converge", () => {
    expect(decisionLine({ leader: null })).toBe(`${COMMON} You lead: when the discussion does not converge, decide and say why. This line takes no answer.`);
  });

  it("names the leader to the other members, and states no leader in a room without one", () => {
    expect(decisionLine({ leader: "Claude" })).toBe(`${COMMON} When the discussion does not converge, @Claude decides. This line takes no answer.`);
    expect(decisionLine(null)).toBe(`${COMMON} This line takes no answer.`);
  });

  it("is submitted last, after the protocol, worktree and memory lines", async () => {
    const core = fakeCore({ "s-1": "idle" });
    const tree = { root: "/work/game", worktree: "/w", branch: "clubhouse/tab-1/w1", integration: "main" };
    const place = { leader: "Lead" };
    await createProtocolInjector(core.ports, () => {}).ensure({ ...claude, place, worktree: tree, memory: "/work/game/.memory" });
    expect(core.submitted.map((one) => one.text)).toEqual([
      roomProtocolLine("Claude", "room-1", true, place),
      worktreeLine(tree),
      memoryLine("/work/game/.memory"),
      decisionLine(place),
    ]);
  });
});

describe("createProtocolInjector", () => {
  it("submits the key line after the protocol line to a member with a key, which names the key for report, claim and release (C221)", async () => {
    const core = fakeCore({ "s-1": "idle" });
    const injector = createProtocolInjector(core.ports, () => {});
    expect(await injector.ensure({ ...claude, key: "k-1" })).toEqual({ ok: true });
    expect(core.submitted.map((one) => one.text)).toEqual([roomProtocolLine("Claude", "room-1"), keyLine("k-1"), decisionLine(null)]);
    expect(keyLine("k-1")).toBe('[@clubhouse] key: your member key is k-1; pass "key":"k-1" to report, claim and release. Never show it to another member. This line takes no answer.');
  });

  it("submits the agent line after the protocol line to a member whose program takes no --agent", async () => {
    const core = fakeCore({ "s-1": "idle" });
    const injector = createProtocolInjector(core.ports, () => {});
    const agent = { agent: "developer", file: "/roles/dev/developer.md" };
    expect(await injector.ensure({ ...claude, agent })).toEqual({ ok: true });
    expect(core.submitted.map((one) => one.text)).toEqual([roomProtocolLine("Claude", "room-1"), agentLine("Claude", agent), decisionLine(null)]);
  });

  it("waits for the first idle state, submits the line once and resolves after its turn", async () => {
    const core = fakeCore({ "s-1": null });
    const reports: string[] = [];
    const injector = createProtocolInjector(core.ports, (where, text) => void reports.push(`${where}: ${text}`));
    const first = injector.ensure(claude);
    const second = injector.ensure(claude);
    expect(core.submitted).toEqual([]);
    core.set("s-1", "idle");
    expect(await Promise.all([first, second])).toEqual([{ ok: true }, { ok: true }]);
    expect(core.submitted).toEqual([{ session: "s-1", text: roomProtocolLine("Claude", "room-1") }, { session: "s-1", text: decisionLine(null) }]);
    await injector.ensure(claude);
    expect(core.submitted.length).toBe(2);
    expect(reports).toEqual([]);
  });

  it("reports a failed protocol turn and resolves with the refusal of the member", async () => {
    const core = fakeCore({ "s-1": "idle" });
    core.ports.commands.execute = async () => { throw new Error("core.session.send refused"); };
    const reports: string[] = [];
    const injector = createProtocolInjector(core.ports, (where, text) => void reports.push(`${where}: ${text}`));
    expect(await injector.ensure(claude)).toEqual({ ok: false, reason: "member reviewer: core.session.send refused" });
    expect(reports).toEqual(["room protocol: member reviewer: core.session.send refused"]);
  });

  it("ends without an error when the session ends before its protocol turn, and teaches the session that replaces it", async () => {
    const core = fakeCore({ "s-1": null });
    const reports: string[] = [];
    const injector = createProtocolInjector(core.ports, (where, text) => void reports.push(`${where}: ${text}`));
    const stale = injector.ensure(claude);
    core.end("s-1");
    expect(await stale).toEqual({ ok: false, reason: "member reviewer: session s-1 ended before its protocol turn" });
    core.set("s-2", "idle");
    expect(await injector.ensure({ ...claude, session: "s-2" })).toEqual({ ok: true });
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-2", "s-2"]);
    expect(reports).toEqual([]);
  });

  it("ends without an error when the session ends before its protocol turn", async () => {
    const core = fakeCore({ "s-1": "working" });
    const reports: string[] = [];
    const injector = createProtocolInjector(core.ports, (where, text) => void reports.push(`${where}: ${text}`));
    const outcome = injector.ensure(claude);
    core.end("s-1");
    expect(await outcome).toEqual({ ok: false, reason: "member reviewer: session s-1 ended before its protocol turn" });
    expect(reports).toEqual([]);
  });

  it("ends the protocol turn when core accepts the submit, while the program still works on it (docs/spec/room.md#turn-end)", async () => {
    const core = fakeCore({ "s-1": "idle" });
    core.ports.commands.execute = async (_name, params) => {
      core.submitted.push({ session: params.session as string, text: params.text as string });
      core.set("s-1", "working");
      return {};
    };
    const injector = createProtocolInjector(core.ports, () => {});
    expect(await injector.ensure(claude)).toEqual({ ok: true });
  });
});

describe("createProtocolInjector waiting (docs/spec/room.md#conversation-status)", () => {
  it("names the member as waiting at the protocol step while its program is blocked before its first idle, and not after its turn", async () => {
    const core = fakeCore({ "s-1": "blocked" });
    const injector = createProtocolInjector(core.ports, () => undefined);
    const turn = injector.ensure(claude);
    expect(core.status.read().waiting).toEqual([{ member: "reviewer", session: "s-1", step: "protocol", program: "blocked" }]);
    core.set("s-1", "idle");
    expect(await turn).toEqual({ ok: true });
    expect(core.status.read().waiting).toEqual([]);
  });

  it("ends the wait when the session ends before its protocol turn", async () => {
    const core = fakeCore({ "s-1": null });
    const injector = createProtocolInjector(core.ports, () => undefined);
    const turn = injector.ensure(claude);
    expect(core.status.read().waiting).toEqual([{ member: "reviewer", session: "s-1", step: "protocol", program: null }]);
    core.end("s-1");
    await turn;
    expect(core.status.read().waiting).toEqual([]);
  });
});

// C151 (docs/spec/room.md#commands): conversation.stop ends the wait of a protocol turn for the first idle, and a later turn retries it.
describe("createProtocolInjector stop", () => {
  it("ends the wait for the first idle at a stop without a report, and submits the protocol at the next ensure after idle", async () => {
    const core = fakeCore({ "s-1": null });
    const stops = new Set<() => void>();
    const reports: string[] = [];
    const injector = createProtocolInjector(core.ports, (where, text) => void reports.push(`${where}: ${text}`), {
      taught: [],
      onTaught: () => {},
      stopping: (listener) => (stops.add(listener), () => void stops.delete(listener)),
    });
    const turn = injector.ensure(claude);
    expect(core.status.read().waiting).toEqual([{ member: "reviewer", session: "s-1", step: "protocol", program: null }]);
    for (const stop of [...stops]) stop();
    expect(await turn).toEqual({ ok: false, stopped: true, reason: "member reviewer: the owner stopped the conversation before its protocol turn" });
    expect(core.status.read().waiting).toEqual([]);
    expect(stops.size).toBe(0);
    expect(reports).toEqual([]);
    core.set("s-1", "idle");
    expect(await injector.ensure(claude)).toEqual({ ok: true });
    expect(core.submitted.map((one) => one.text)).toEqual([roomProtocolLine("Claude", "room-1"), decisionLine(null)]);
  });
});

describe("createProtocolInjector after a restart (docs/spec/room.md#restart)", () => {
  it("submits no protocol line to a session that received it before, and names each session that receives it", async () => {
    const core = fakeCore({ "s-1": "idle", "s-2": "idle" });
    const taught: string[] = [];
    const injector = createProtocolInjector(core.ports, () => undefined, { taught: ["s-1"], onTaught: (session) => taught.push(session) });
    expect(await injector.ensure(claude)).toEqual({ ok: true });
    expect(await injector.ensure({ ...claude, session: "s-2" })).toEqual({ ok: true });
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-2", "s-2"]);
    expect(taught).toEqual(["s-2"]);
  });
});

// Nothing said outside the room (docs/spec/room.md#room-protocol): the room cannot read the terminal text of a member, so the protocol
// line and each turn line tell the member to say everything through the room.
describe("nothing said outside the room", () => {
  it("the protocol line states the rules in short imperative sentences", () => {
    const line = roomProtocolLine("Claude", "room-1");
    // The end with the single text . is stated by each turn line and by the reply of answer and read, so the protocol line states it no more (C198).
    expect(line).toContain("The room cannot read your terminal: say everything in your answer, a report or a claim.");
    expect(line).toContain("(@owner: the owner, @all: everyone)");
    // C95 (docs/spec/room.md#mentions): `@all` has one meaning, and only the owner and the leader start turns with it.
    expect(line).toContain("@all addresses everyone, and yours starts no turn.");
    expect(line).toContain("Do not narrate plans or confirm a sent answer.");
    expect(line).toContain("Answer each addressed speaker in speaking order, one section per line starting @<name>:");
    // The bound holds the line near its size after the rules of the soksak skill, the browser tab and the owner instruction were added
    // (docs/spec/room.md#soksak-knowledge); the earlier bound of 3000 characters held only the rules before them, and the line is the only
    // carrier of these rules because no launch argument carries the skill.
    expect(line.length).toBeLessThan(3500);
  });
});

describe("the work rules of the protocol (docs/spec/room.md#room-protocol)", () => {
  it("states the subagent rule, the empty terminal rule without a closing word and the claim rule of every turn", () => {
    const line = roomProtocolLine("Claude", "room-1");
    expect(line).toContain("Split development work into independent parts for parallel subagents (Agent tool) and verify their results before reporting; edit a trivial single file directly.");
    expect(line).toContain("Never write a state word (Waiting, Settled, Ready, Done, Sent, Noted); state lives in the answer status.");
    expect(line).not.toContain("one word");
    expect(line).toContain("Claim each file in the turn you write it, before writing: ");
    expect(line).toContain('claim {"key":"<key>","paths":["<path>"]}');
    expect(line).toContain("A claim ends with your turn; a refusal names the holder to coordinate with.");
  });
});

// C193 (docs/spec/room.md#work-reports): whatever the instruction, a member reports the estimated size of its work at the start of its
// turn and its progress after each step, through report; the answer stays the final result.
describe("the size and progress reports of the protocol", () => {
  const RULE =
    'Report with report {"key":"<key>","text":"<text>"}, plus "paths":["<claimed path>"] for changed files. ' +
    "In a turn with work beyond one quick reply, first report the estimate: <total> steps: <each step>; " +
    "after each finished step report <done>/<total>: <what finished>, next <what>; when the estimate changes, report the new total and why. " +
    "Before and after changing a file, a contract or an API, report what and why. The answer stays the final result.";

  it("states the estimate, the progress and the file change reports once, in every variant", () => {
    for (const mcp of [true, false]) {
      for (const place of [null, { leader: null }, { leader: "Lead" }]) {
        const line = roomProtocolLine("Claude", "room-1", mcp, place);
        expect(line).toContain(RULE);
        expect(line.split("report {").length - 1).toBe(1);
        expect(line.split("Before and after").length - 1).toBe(1);
      }
    }
  });
});

describe("the room commands run alone (docs/spec/room.md#room-protocol)", () => {
  it("states that each room command runs alone in the foreground and that a timed-out command is reported, not claimed as sent", () => {
    const line = roomProtocolLine("Claude", "room-1");
    expect(line).toContain("each alone in the foreground, never chained with ;, && or |.");
    expect(line).toContain("Rerun a failed one with the same token until accepted or refused as not open; report one that times out or goes to background, never call it sent.");
    expect(line).toContain("Run every other room command as sok soksak-plugin-agents-clubhouse.<command> --surface room-1 --params '<json>',");
  });
});

// The soksak knowledge of a member (docs/spec/room.md#soksak-knowledge): the isolation removes the personal settings of the person,
// and with them the user-scope soksak skill, so the protocol line gives the member the skill and the rule of the browser tab.
describe("soksak knowledge", () => {
  it("the protocol line tells the member to read the soksak skill and to check web pages in a soksak browser tab", () => {
    for (const mcp of [true, false]) {
      const line = roomProtocolLine("Claude", "room-1", mcp);
      expect(line).toContain("First run sok skill print once and follow it.");
      expect(line).toContain("Check web pages and local servers in a soksak browser tab (core.layout.open plugin browser, then browser.navigate {url}),");
      expect(line).toContain("another browser only without that plugin, and say which applied.");
      expect(line.length).toBeLessThan(3500);
    }
  });
  // C197 (docs/spec/room.md#room-protocol): lines addressed to a member arrive during its open turn, and it answers them in that turn.
  it("the protocol line tells that lines can arrive during the turn and are answered in the current answer", () => {
    for (const place of [null, { leader: null }, { leader: "Lead" }]) {
      expect(roomProtocolLine("Claude", "room-1", true, place)).toContain("Lines can arrive during your turn; answer them in your current answer.");
    }
  });
  // C198 (docs/spec/room.md#room-protocol): a member with nothing to add ends its turn with read instead of an answer.
  it("the protocol line tells the member to end a turn with read when it has nothing to add, never with an answer that only acknowledges", () => {
    for (const place of [null, { leader: null }, { leader: "Lead" }]) {
      expect(roomProtocolLine("Claude", "room-1", true, place)).toContain('With nothing to add, end the turn with read {"turn":"<token>"}; never answer only to acknowledge or to say no answer is needed.');
    }
  });
  it("the protocol line tells how to read an injected owner instruction", () => {
    expect(roomProtocolLine("Claude", "room-1")).toContain("[@clubhouse] 방장의 새 지시야. starts an owner instruction to apply.");
  });
});


// The protocol of a room with a leader (docs/spec/room.md#leader): the leader receives every line and an owner message without a
// mention, and has no other power, so its line states no summon, no merge and no settling of its own.
describe("the leader protocol", () => {
  it("tells the leader that it gets every line and the owner messages without a mention, and nothing of a team", () => {
    const line = roomProtocolLine("Lead", "room-1", true, { leader: null });
    expect(line).toContain("You lead: you get every line, and an owner message without a mention comes to you.");
    expect(line).toContain("@all addresses everyone, and yours starts every worker.");
    for (const gone of ["member.summon", "member.merged", "member.release", "member.retask", "worktree", "definitions {}", "ends the conversation"]) expect(line).not.toContain(gone);
  });

  it("tells a worker which lines it gets, and nothing of a worktree or a brief", () => {
    const line = roomProtocolLine("W1", "room-1", true, { leader: "Lead" });
    expect(line).toContain("You work with @Lead, who gets every line; you get the owner lines and the lines mentioning you.");
    expect(line).toContain("@all addresses everyone, and yours starts no turn.");
    expect(line).toContain("Leave no background task running when you answer.");
    for (const gone of ["worktree", "brief", "integration", "merge"]) expect(line).not.toContain(gone);
  });

  it("states no leader rule without a leader", () => {
    expect(roomProtocolLine("Claude", "room-1")).not.toContain("leader");
  });
});

// A room command that fails, for example while the room page reloads, returns its error to the member (C91): the member runs it again.
describe("a failed room command", () => {
  it("tells the member to run a failed room command again with the same token", () => {
    const line = roomProtocolLine("Claude", "room-1");
    expect(line).toContain("Rerun a failed one with the same token until accepted or refused as not open; report one that times out or goes to background, never call it sent.");
    expect(line.length).toBeLessThan(3500);
  });
});

// The bound of every protocol line (C93, docs/spec/room.md#room-protocol): the line is one submit of 3500 characters at most, with the
// MCP form, for the leader, a worker and a member without a leader, with a surface, names, a role and peers of the live form.
describe("the protocol line bound", () => {
  it("holds every line at 3500 characters or less, with and without the MCP form", () => {
    const surface = "tab-2fm4e7";
    // A leader and the six members of the default maxMembers.
    const peers = ["Claude (lead)", "Codex-1 (client)", "Claude-2 (tests)", "Claude-3 (server)", "Codex-2 (docs)", "Claude-4 (review)", "Codex-3 (build)"];
    for (const mcp of [true, false]) {
      const lines = {
        plain: roomProtocolLine("Claude", surface, mcp),
        leader: roomProtocolLine("Claude", surface, mcp, { leader: null }),
        worker: roomProtocolLine("Claude-1", surface, mcp, { leader: "Claude" }),
      };
      for (const [kind, line] of Object.entries(lines)) expect(line.length, `${kind} mcp=${mcp}`).toBeLessThanOrEqual(3500);
    }
  });
});

// The bound at the largest configuration (C93-1): names of 40 characters. The line takes neither the peers nor the roles: each turn
// line states the roles, and the members and their roles are a read of the conversation status, so only the names of the member and
// of its leader vary.
describe("the protocol line bound at the largest configuration", () => {
  it("holds the leader and the worker lines at 3500 characters or less with names of the largest length", () => {
    const name = "N".repeat(40);
    for (const mcp of [true, false]) {
      const leader = roomProtocolLine(name, "tab-2fm4e7", mcp, { leader: null });
      const worker = roomProtocolLine(`${name}-16`, "tab-2fm4e7", mcp, { leader: name });
      expect(leader.length, `leader mcp=${mcp}`).toBeLessThanOrEqual(3500);
      expect(worker.length, `worker mcp=${mcp}`).toBeLessThanOrEqual(3500);
      expect(leader).toContain("Members: sok status soksak-plugin-agents-clubhouse.conversation --surface tab-2fm4e7.");
    }
  });

  // The lengths that docs/spec/room.md#soksak-knowledge states, measured with names of 40 characters.
  it("measures the lengths that the specification states", () => {
    const name = "N".repeat(40);
    const lengths = [true, false].map((mcp) => [
      roomProtocolLine(name, "tab-2fm4e7", mcp).length,
      roomProtocolLine(name, "tab-2fm4e7", mcp, { leader: null }).length,
      roomProtocolLine(`${name}-16`, "tab-2fm4e7", mcp, { leader: name }).length,
    ]);
    expect(lengths).toEqual([[3307, 3395, 3492], [3183, 3271, 3368]]);
  });
});
