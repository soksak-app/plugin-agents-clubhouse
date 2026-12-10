// The reading of the conversation of each member from the agents plugin (C206, C217, docs/spec/room.md#delivery,
// docs/spec/room.md#replies): a line that the room typed is taken when an item `user` of its session holds its text, or when the queue of
// the session holds it, and the turn that took it gives its reply at its item `turn`. The reader reads at each change of the row of the
// tab in agents.session.list. The mock serves agents.session.read and agents.session.meta in their declared shapes.
import { describe, expect, it } from "vitest";
import { createHarvester, lastOf, lineHash, replyOf, userHashes, type HarvestEvent, type Item } from "./harvest";

function mockAgents() {
  // `unread` is the state before the tracker of agents read the session file: read refuses, meta answers read false (agents A149).
  const state = { generation: 0, items: [] as Item[], queue: [] as string[], tools: {} as Record<string, { name: string; state: string }>, unread: false };
  let rows: unknown[] = [{ tab: "tab-1", state: "idle", last: null }];
  let sessions: unknown[] = [{ session: "s-1", shownBy: "tab-1", program: { state: "idle" } }];
  const rowListeners = new Set<(value: unknown) => void>();
  const sessionListeners = new Set<(value: unknown) => void>();
  const calls: { name: string; params: Record<string, unknown> }[] = [];
  const ports = {
    commands: {
      execute: async (name: string, params: Record<string, unknown>): Promise<unknown> => {
        calls.push({ name, params });
        if (name === "agents.session.read") {
          if (state.unread) throw new Error(`the session of tab ${params.tab} is not read yet`);
          const from = params.from as number;
          const items = state.items.slice(from, from + (params.count as number));
          return { tab: params.tab, generation: state.generation, total: state.items.length, from, next: from + items.length, items, tools: state.tools };
        }
        if (name === "agents.session.meta") return { tab: params.tab, read: !state.unread, queue: [...state.queue] };
        throw new Error(`unexpected command ${name}`);
      },
    },
    sessions: () => sessions,
    watchSessions: (listener: (value: unknown) => void) => (sessionListeners.add(listener), () => void sessionListeners.delete(listener)),
    rows: () => rows,
    watchRows: (listener: (value: unknown) => void) => (rowListeners.add(listener), () => void rowListeners.delete(listener)),
  };
  // A change of the row of the tab, as a new item or a new state of the session gives; null removes the row.
  const row = (next: Record<string, unknown> | null) => {
    rows = next === null ? [] : [{ tab: "tab-1", ...next }];
    for (const listener of [...rowListeners]) listener(rows);
  };
  const end = () => {
    sessions = [];
    for (const listener of [...sessionListeners]) listener(sessions);
  };
  return { state, ports, calls, row, end };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function start(restored = {}) {
  const agents = mockAgents();
  const harvester = createHarvester(agents.ports, restored);
  const events: HarvestEvent[] = [];
  harvester.on((event) => void events.push(event));
  return { agents, harvester, events };
}

describe("the receipt of a typed line (C206)", () => {
  it("counts a line as taken when an item user of the session holds its text, and reads again only when the row of its tab changes", async () => {
    const { agents, harvester, events } = start();
    harvester.sent("s-1", "[@clubhouse] turn | [@owner] BETA", 3);
    await flush();
    expect(events).toEqual([]);
    agents.state.items.push({ kind: "system", text: "notice" }, { kind: "user", text: "[@clubhouse]  turn | [@owner] BETA" });
    const reads = agents.calls.length;
    // A value of the list whose row of the tab is unchanged reads nothing.
    agents.row({ state: "idle", last: null });
    await flush();
    expect(agents.calls.length).toBe(reads);
    agents.row({ state: "working", last: "t1" });
    await flush();
    expect(events).toEqual([{ kind: "taken", session: "s-1", count: 3 }]);
    expect(harvester.awaiting("s-1")).toBe(true);
    // The open turn is read again from its first item user.
    expect(harvester.cursors()["s-1"]).toMatchObject({ generation: 0, from: 1 });
  });

  it("counts a line that claude holds in its queue while it works as taken", async () => {
    const { agents, harvester, events } = start();
    agents.state.queue.push("Also put the word GAMMA in that same reply.");
    harvester.sent("s-1", "Also put the word GAMMA in that same reply.", 5);
    await flush();
    await flush();
    expect(events).toEqual([{ kind: "taken", session: "s-1", count: 5 }]);
  });

  it("matches each line of a prompt that joins queued lines, with runs of white space read as one space", () => {
    expect(userHashes("first line\nsecond   line").has(lineHash("second line"))).toBe(true);
    expect(lineHash(" a  b ")).toBe(lineHash("a b"));
    expect(lineHash("a b")).not.toBe(lineHash("a c"));
  });
});

// C223 (docs/spec/room.md#delivery): a session that the tracker of agents has not read yet is no failure: the reader reads it again at
// the next value of agents.session.list, with no timer.
describe("a session not read yet (C223)", () => {
  it("reports no failure and reads again at the next change of the list", async () => {
    const { agents, harvester, events } = start();
    agents.state.unread = true;
    harvester.sent("s-1", "line", 1);
    await flush();
    await flush();
    expect(events).toEqual([]);
    agents.state.unread = false;
    agents.state.items.push({ kind: "user", text: "line" });
    agents.row({ state: "working", last: "a" });
    await flush();
    expect(events).toEqual([{ kind: "taken", session: "s-1", count: 1 }]);
  });

  it("still reports a read that fails for another reason", async () => {
    const { agents, harvester, events } = start();
    agents.ports.commands.execute = async () => {
      throw new Error("tab tab-1 runs no agent of a known kind");
    };
    harvester.sent("s-1", "line", 1);
    await flush();
    await flush();
    expect(events).toEqual([{ kind: "failed", session: "s-1", reason: "tab tab-1 runs no agent of a known kind" }]);
  });
});

describe("the reply of a turn (C217)", () => {
  it("gives the texts after the last tool, or the last text when none follows it", () => {
    expect(replyOf([{ kind: "text", text: "plan" }, { kind: "tool", id: "c1" }, { kind: "text", text: "done" }, { kind: "text", text: "@owner: ok" }])).toBe("done\n\n@owner: ok");
    expect(replyOf([{ kind: "text", text: "first" }, { kind: "text", text: "last" }, { kind: "tool", id: "c1" }])).toBe("last");
    expect(replyOf([{ kind: "tool", id: "c1" }])).toBeNull();
    // An interrupt after the last text ends the turn without a reply, because the tracker can take it back.
    expect(replyOf([{ kind: "text", text: "half" }, { kind: "system", subtype: "interrupt", text: null, data: { reason: "interrupted" } }])).toBeNull();
  });

  it("names the last tool and the interrupt or error of a turn without a reply", () => {
    const tools = { c1: { name: "Write", state: "denied" } };
    expect(lastOf([{ kind: "tool", id: "c1" }, { kind: "system", subtype: "interrupt", text: null, data: { reason: "interrupted", message: null } }], tools)).toBe("tool Write denied, system interrupt interrupted");
    expect(lastOf([{ kind: "system", subtype: "error", text: "model_not_found", data: { status: 404 } }], {})).toBe("system error model_not_found");
    expect(lastOf([], {})).toBe("no text");
  });

  it("gives one reply for the lines of one turn and ends their wait", async () => {
    const { agents, harvester, events } = start();
    harvester.sent("s-1", "BETA", 1);
    harvester.sent("s-1", "GAMMA", 2);
    agents.state.items.push({ kind: "user", text: "BETA" }, { kind: "user", text: "GAMMA" }, { kind: "text", text: "BETA GAMMA" });
    agents.row({ state: "idle", last: "a" });
    await flush();
    expect(events.filter((event) => event.kind === "reply")).toEqual([]);
    agents.state.items.push({ kind: "turn" });
    agents.row({ state: "idle", last: "b" });
    await flush();
    expect(events.filter((event) => event.kind !== "taken")).toEqual([{ kind: "reply", session: "s-1", text: "BETA GAMMA" }]);
    expect(harvester.awaiting("s-1")).toBe(false);
    expect(harvester.cursors()["s-1"]).toMatchObject({ from: 4, lines: [{ state: "replied" }, { state: "replied" }] });
  });

  it("answers a line without a reply when another generation gives its turn a text, and records a reply once", async () => {
    const { agents, harvester, events } = start();
    harvester.sent("s-1", "line", 1);
    agents.state.items.push({ kind: "user", text: "line" }, { kind: "system", subtype: "interrupt", text: null, data: { reason: "interrupted", message: null } }, { kind: "turn" });
    agents.row({ state: "idle", last: "a" });
    await flush();
    expect(events.at(-1)).toEqual({ kind: "no-reply", session: "s-1", last: "system interrupt interrupted" });
    expect(harvester.noReply("s-1")).toBe("system interrupt interrupted");
    // The records take the interrupt back: the turn opens again, then ends with its text.
    agents.state.generation = 1;
    agents.state.items = [{ kind: "user", text: "line" }];
    agents.row({ state: "idle", last: "b" });
    await flush();
    expect(harvester.awaiting("s-1")).toBe(true);
    agents.state.items.push({ kind: "text", text: "the answer" }, { kind: "turn" });
    agents.row({ state: "idle", last: "c" });
    await flush();
    agents.state.generation = 2;
    agents.row({ state: "idle", last: "d" });
    await flush();
    expect(events.filter((event) => event.kind === "reply")).toEqual([{ kind: "reply", session: "s-1", text: "the answer" }]);
    expect(harvester.noReply("s-1")).toBeNull();
  });

  it("matches the same text typed twice to its own line in order", async () => {
    const { agents, harvester, events } = start();
    harvester.sent("s-1", "same", 1);
    agents.state.items.push({ kind: "user", text: "same" }, { kind: "text", text: "one" }, { kind: "turn" });
    agents.row({ state: "idle", last: "a" });
    await flush();
    harvester.sent("s-1", "same", 2);
    agents.state.items.push({ kind: "user", text: "same" }, { kind: "text", text: "two" }, { kind: "turn" });
    agents.state.generation = 1;
    agents.row({ state: "idle", last: "b" });
    await flush();
    expect(events.filter((event) => event.kind === "reply").map((event) => (event as { text: string }).text)).toEqual(["one", "two"]);
  });

  // A member whose row never turns idle again ends its wait with a reason, so a crashed member does not hold the conversation open
  // until conversation.stop (review 5 §3, docs/spec/room.md#replies).
  const endsWith = async (ending: (agents: ReturnType<typeof mockAgents>) => void, reason: string) => {
    const { agents, harvester, events } = start();
    agents.row({ state: "idle", last: null });
    harvester.sent("s-1", "line", 1);
    ending(agents);
    await flush();
    expect(harvester.awaiting("s-1")).toBe(false);
    expect(harvester.waiting()).toEqual([]);
    expect(events.at(-1)).toEqual({ kind: "ended", session: "s-1", reason });
    // A turn end that arrives after the end answers nothing.
    agents.state.items.push({ kind: "user", text: "line" }, { kind: "text", text: "late" }, { kind: "turn" });
    agents.row({ state: "idle", last: "late" });
    await flush();
    expect(events.filter((event) => event.kind === "reply")).toEqual([]);
  };

  it("ends the waiting lines with the error when the row of the tab shows failed", async () => {
    await endsWith((agents) => agents.row({ state: "failed", last: null, error: "exit 1" }), "the program of tab tab-1 failed: exit 1");
  });

  it("ends the waiting lines when the row of the tab leaves agents.session.list after the room saw it", async () => {
    await endsWith((agents) => agents.row(null), "the agents plugin no longer follows tab tab-1");
  });

  it("ends the waiting lines when the session leaves core.sessions", async () => {
    await endsWith((agents) => agents.end(), "session s-1 ended");
  });

  // After a reload of the room page the room may never see the row of a member tab, such as while core gives the program of a reattached
  // owned session no pid (core F2003). The waiting line keeps waiting with no timer while the session lives, and ends when the session
  // leaves core.sessions or its row shows failed (C225, docs/spec/room.md#replies).
  it("keeps a restored line whose row it never saw waiting while the session lives, and ends it at the end of the session or a failed row", async () => {
    for (const ending of ["session", "failed"] as const) {
      const { agents, harvester, events } = start({ "s-1": { generation: 0, from: 0, lines: [{ hash: lineHash("line"), count: 1, state: "sent" }] } });
      agents.row(null);
      agents.row({ tab: "tab-2", state: "idle", last: "x" });
      await flush();
      expect(harvester.awaiting("s-1")).toBe(true);
      expect(events).toEqual([]);
      if (ending === "session") agents.end();
      else agents.row({ state: "failed", last: null, error: "exit 1" });
      await flush();
      expect(harvester.awaiting("s-1")).toBe(false);
      expect(events).toEqual([{ kind: "ended", session: "s-1", reason: { session: "session s-1 ended", failed: "the program of tab tab-1 failed: exit 1" }[ending] }]);
    }
  });

  it("drops the waiting lines without an event, so their turn end gives nothing", async () => {
    const { agents, harvester, events } = start();
    harvester.sent("s-1", "line", 1);
    harvester.drop("s-1");
    agents.state.items.push({ kind: "user", text: "line" }, { kind: "text", text: "late" }, { kind: "turn" });
    agents.row({ state: "idle", last: "a" });
    await flush();
    expect(events).toEqual([]);
    expect(harvester.waiting()).toEqual([]);
  });

  it("reads on from a restored cursor after a restart", async () => {
    const { agents, events } = start({ "s-1": { generation: 0, from: 1, lines: [{ hash: lineHash("line"), count: 2, state: "taken" }] } });
    agents.state.items.push({ kind: "user", text: "old" }, { kind: "user", text: "line" }, { kind: "text", text: "after" }, { kind: "turn" });
    agents.row({ state: "idle", last: "a" });
    await flush();
    expect(events).toEqual([{ kind: "reply", session: "s-1", text: "after" }]);
  });
});

describe("the writes of a read (C247)", () => {
  it("calls changed after a read only when the read changed a cursor, so a row change during a turn writes no tab state", async () => {
    const agents = mockAgents();
    let writes = 0;
    const harvester = createHarvester(agents.ports, {}, () => void (writes += 1));
    harvester.sent("s-1", "turn line", 2);
    await flush();
    agents.state.items.push({ kind: "user", text: "turn line" });
    agents.row({ state: "working", last: "t1" });
    await flush();
    expect(harvester.cursors()["s-1"].lines[0].state).toBe("taken");
    const afterTaken = writes;
    // The agent works: its row changes with each screen change, and no item of the turn changes a cursor.
    agents.state.items.push({ kind: "text", text: "thinking" }, { kind: "tool" });
    for (const last of ["t2", "t3", "t4"]) {
      agents.row({ state: "working", last });
      await flush();
    }
    expect(writes).toBe(afterTaken);
    agents.state.items.push({ kind: "text", text: "done" }, { kind: "turn" });
    agents.row({ state: "idle", last: "t5" });
    await flush();
    expect(harvester.cursors()["s-1"].lines[0].state).toBe("replied");
    expect(writes).toBeGreaterThan(afterTaken);
  });
});
