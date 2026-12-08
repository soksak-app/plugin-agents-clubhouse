// The reading of the conversation of each member from the agents plugin (C206, docs/spec/room.md#delivery): a line that the room typed
// is taken when an item `user` of its session holds its text, or when the queue of the session holds it; the reader reads at each change
// of the row of the tab in agents.session.list. The mock serves agents.session.read and agents.session.meta in their declared shapes.
import { describe, expect, it } from "vitest";
import { createHarvester, lineHash, userHashes } from "./harvest";

type Item = { kind: string; text?: string };

function mockAgents() {
  const state = { generation: 0, items: [] as Item[], queue: [] as string[] };
  let rows: unknown[] = [{ tab: "tab-1", state: "idle", last: null }];
  const listeners = new Set<(value: unknown) => void>();
  const calls: { name: string; params: Record<string, unknown> }[] = [];
  const ports = {
    commands: {
      execute: async (name: string, params: Record<string, unknown>) => {
        calls.push({ name, params });
        if (name === "agents.session.read") {
          const from = params.from as number;
          const items = state.items.slice(from, from + (params.count as number));
          return { tab: params.tab, generation: state.generation, total: state.items.length, from, next: from + items.length, items, tools: {} };
        }
        if (name === "agents.session.meta") return { tab: params.tab, queue: [...state.queue] };
        throw new Error(`unexpected command ${name}`);
      },
    },
    sessions: () => [{ session: "s-1", shownBy: "tab-1", program: { state: "idle" } }],
    rows: () => rows,
    watchRows: (listener: (value: unknown) => void) => (listeners.add(listener), () => void listeners.delete(listener)),
  };
  // A change of the row of the tab, as a new item or a new state of the session gives.
  const row = (next: Record<string, unknown>) => {
    rows = [{ tab: "tab-1", ...next }];
    for (const listener of [...listeners]) listener(rows);
  };
  return { state, ports, calls, row };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("the receipt of a typed line (C206)", () => {
  it("counts a line as taken when an item user of the session holds its text, and reads again only when the row of its tab changes", async () => {
    const agents = mockAgents();
    const taken: [string, number][] = [];
    const harvester = createHarvester(agents.ports, { taken: (session, count) => taken.push([session, count]), changed: () => {}, failed: (_s, reason) => { throw new Error(reason); } });
    harvester.sent("s-1", "[@clubhouse] turn | [@owner] BETA", 3);
    await flush();
    expect(taken).toEqual([]);
    agents.state.items.push({ kind: "system", text: "notice" }, { kind: "user", text: "[@clubhouse]  turn | [@owner] BETA" });
    const reads = agents.calls.length;
    // A value of the list whose row of the tab is unchanged reads nothing.
    agents.row({ state: "idle", last: null });
    await flush();
    expect(agents.calls.length).toBe(reads);
    agents.row({ state: "working", last: "t1" });
    await flush();
    expect(taken).toEqual([["s-1", 3]]);
    expect(harvester.cursors()).toEqual({ "s-1": { generation: 0, from: 2, lines: [] } });
  });

  it("counts a line that claude holds in its queue while it works as taken", async () => {
    const agents = mockAgents();
    const taken: number[] = [];
    const harvester = createHarvester(agents.ports, { taken: (_session, count) => taken.push(count), changed: () => {}, failed: () => {} });
    agents.state.queue.push("Also put the word GAMMA in that same reply.");
    harvester.sent("s-1", "Also put the word GAMMA in that same reply.", 5);
    await flush();
    expect(taken).toEqual([5]);
  });

  it("reads the items again from 0 when their generation changes", async () => {
    const agents = mockAgents();
    const taken: number[] = [];
    const harvester = createHarvester(agents.ports, { taken: (_session, count) => taken.push(count), changed: () => {}, failed: () => {} }, {
      "s-1": { generation: 0, from: 4, lines: [{ hash: lineHash("line"), count: 1, state: "sent" }] },
    });
    agents.state.generation = 1;
    agents.state.items.push({ kind: "user", text: "line" }, { kind: "turn" });
    agents.row({ state: "idle", last: "t2" });
    await flush();
    expect(taken).toEqual([1]);
    expect(harvester.cursors()["s-1"]).toMatchObject({ generation: 1, from: 2 });
  });

  it("matches each line of a prompt that joins queued lines, with runs of white space read as one space", () => {
    expect(userHashes("first line\nsecond   line").has(lineHash("second line"))).toBe(true);
    expect(lineHash(" a  b ")).toBe(lineHash("a b"));
    expect(lineHash("a b")).not.toBe(lineHash("a c"));
  });
});
