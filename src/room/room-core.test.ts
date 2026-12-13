// C206 rev 8 (docs/spec/room.md#isolation, #restart): the room of a spec surface runs its member sessions only through the commands of
// agents (agents A201, A202): agents.session.start opens a member, agents.session.send and agents.session.sendnow type its lines, and
// the room calls no core.session command itself. It finds its members by the session ids that it stored in project data, whatever the
// owner of core.sessions names, also after a restart. The ports answer in the declared shapes of core and of agents 9bad57e.
import { describe, expect, it } from "vitest";
import { createRoom, type RoomCorePorts } from "./room-core";
import { memoryTabFile } from "./record-store";
import type { Collections } from "./collections";

const P = "soksak-plugin-agents-clubhouse";
const ACCOUNT_FOLDER = "/c/accounts/agents";
const DEFINITIONS = { lead: { name: "Lead", account: "claude-main", plugin: "terminal", role: "lead", cwd: "/work/app" } };
const AGENT_DATA: Record<string, unknown> = {
  definitions: DEFINITIONS,
  accounts: [{ id: "claude-main", kind: "claude" }],
  "account-folder": ACCOUNT_FOLDER,
  groups: { makers: { name: "Makers", members: ["lead"], leader: "lead" } },
};

// Project data in memory, shared by the rooms of one test so a second room reads the relation of the first.
function projectData(): Collections & { docs: Map<string, Record<string, unknown>> } {
  const docs = new Map<string, Record<string, unknown>>();
  return {
    docs,
    define: async () => {},
    put: async (_collection, doc, options) => {
      const id = options?.id ?? String(docs.size);
      docs.set(id, doc);
      return id;
    },
    get: async (_collection, id) => (docs.get(id) as never) ?? null,
    query: async () => [],
  };
}

// The program replies of the first start: a folder outside git, a memory folder, a login and a clean check.
const programs = async (program: string, args: string[]) => {
  const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "", truncated: { stdout: false, stderr: false } });
  if (program === "member-worktree") return ok({ worktree: null });
  if (program === "member-root") return ok({ root: null });
  if (program === "member-memory") return ok({ memory: `${args[1]}/.memory`, indexLines: 1 });
  if (program === "member-check") return ok({ folder: null, cli: null });
  if (program === "claude-status") return ok({ loggedIn: true, configDirectory: `${ACCOUNT_FOLDER}/claude-main` });
  return ok({});
};

interface Core {
  calls: { name: string; params: Record<string, unknown> }[];
  reports: string[];
  states: unknown[];
  ports: RoomCorePorts;
  emit(name: string, value: unknown): void;
  // Publishes core.sessions with the sessions that agents started, each owned by the agents service and shown by a tab.
  list(sessions: { session: string; state: "idle" | "working" | "blocked" }[]): void;
  // Appends items to the session of a tab, a change of its row in agents.session.list.
  add(session: string, ...items: Record<string, unknown>[]): void;
  settled(): Promise<void>;
}

// The tab state of a room assigned to the group makers that opened `sessions` (docs/spec/room.md#restart).
const tabState = (sessions: string[] = []) => ({
  group: "makers", conversation: [], sessions, protocolSessions: [], addressed: {}, delivered: {}, sent: {}, worktrees: {}, conversations: {},
});

function core(data: Collections, state: unknown = tabState(), grid: unknown = { cards: [{ id: "room-card", tabs: [{ tab: "room-1" }] }], groups: [] }): Core {
  const calls: Core["calls"] = [];
  const reports: string[] = [];
  const states: unknown[] = [];
  const nativeListeners = new Map<string, Set<(value: unknown) => void>>();
  const watchers = new Map<string, Set<(value: unknown) => void>>();
  let started = 0;
  let listed: { session: string; state: "idle" | "working" | "blocked" }[] = [];
  const pending = new Set<Promise<unknown>>();
  // The items of each tab, as agents.session.read serves them, and a counter that changes the row of a tab at each new item.
  const items = new Map<string, Record<string, unknown>[]>();
  const ports: RoomCorePorts = {
    surface: "room-1",
    projectRoot: "/work/app",
    pluginName: "clubhouse",
    settings: { acceptAll: "ask" },
    execute: async (name, params) => {
      calls.push({ name, params: params as Record<string, unknown> });
      if (name === "agents.session.start") {
        // Agents opens the session through core, so core.sessions lists it, owned by the agents service, before start answers.
        const session = `s-${(started += 1)}`;
        listed.push({ session, state: "idle" });
        publishList();
        return { session };
      }
      if (name === "agents.session.send" || name === "agents.session.sendnow" || name === "agents.session.end") return null;
      if (name === "core.group.choices") return null;
      if (name === "core.layout.plan") return { feasible: true, plane: { width: 1400, height: 800 }, minimum: { width: 200, height: 100 }, cards: [{ frame: { x: 0, y: 0, width: 698, height: 800 } }, { frame: { x: 702, y: 0, width: 698, height: 800 } }] };
      if (name === "core.layout.apply") {
        for (const listener of [...(watchers.get("core.grid") ?? [])]) listener({ cards: [{ id: "room-card", parent: "group-1", tabs: [{ tab: "room-1" }] }], groups: [{ id: "group-1", group: { name: "Makers" } }] });
        return { group: "group-1", cards: [{ card: "room-card", tabs: [{ tab: "room-1" }] }, { card: "work-card", tabs: [{ tab: "tab-s-1", params: { session: "s-1", title: "Lead" } }] }] };
      }
      if (name === "agents.session.read") {
        const { tab, from, count } = params as { tab: string; from: number; count: number };
        const all = items.get(tab) ?? [];
        const page = all.slice(from, from + count);
        return { tab, generation: 0, total: all.length, from, next: from + page.length, items: page, tools: {} };
      }
      if (name === "agents.session.meta") return { read: true, queue: [], wait: null };
      if (name.startsWith("core.session.")) throw new Error(`the room called ${name}`);
      return null;
    },
    run: (program, args) => programs(program, args),
    agentData: async (key) => AGENT_DATA[key] ?? null,
    onAgentData: async () => () => {},
    collections: data,
    onNative: async (name, listener) => {
      const set = nativeListeners.get(name) ?? new Set();
      set.add(listener);
      nativeListeners.set(name, set);
      return () => void set.delete(listener);
    },
    watch: async (name, listener) => {
      const set = watchers.get(name) ?? new Set();
      set.add(listener);
      watchers.set(name, set);
      if (name === "core.grid") listener(grid);
      if (name === "core.roles") listener({ seq: 1, roles: [] });
      if (name === "core.plugin-categories") listener({ terminal: [{ id: "terminal" }] });
      return () => void set.delete(listener);
    },
    recordFile: memoryTabFile(),
    onSettings: async () => () => {},
    readState: async () => state,
    writeState: async (state) => { states.push(state); },
    title: async () => {},
    keep: async () => {},
    scroll: async () => {},
    report: (where, text) => void reports.push(`${where}: ${text}`),
    clear: () => {},
    changed: () => {},
    now: () => 1,
    after: () => () => {},
    uuid: () => "6f1c2b9e-1d2a-4c3b-9e8f-1a2b3c4d5e6f",
  };
  function publish(name: string, value: unknown) {
    for (const listener of [...(watchers.get(name) ?? [])]) listener(value);
  }
  function publishList() {
    publish("core.sessions", listed.map(({ session, state: program }) => ({
        session,
        plugin: "terminal",
        owner: "agents-service",
        shownBy: `tab-${session}`,
        program: { state: program },
        input: { steer: "\r" },
      })));
  }
  function publishRows() {
    publish("agents.session.list", listed.map(({ session, state: program }) => ({ tab: `tab-${session}`, kind: "claude", session, state: program === "working" ? "working" : "idle", last: String(items.get(`tab-${session}`)?.length ?? 0) })));
  }
  return {
    calls,
    reports,
    states,
    ports,
    emit: (name, value) => {
      for (const listener of [...(nativeListeners.get(name) ?? [])]) listener(value);
    },
    add: (session, ...added) => {
      const tab = `tab-${session}`;
      items.set(tab, [...(items.get(tab) ?? []), ...added]);
      publishRows();
    },
    list: (sessions) => {
      listed = [...sessions];
      publishList();
    },
    settled: async () => {
      for (let round = 0; round < 50; round += 1) await new Promise((resolve) => setImmediate(resolve));
      await Promise.all([...pending]);
    },
  };
}

// Review 5 §2.5: without the turn token, "claims end with the turn" needs the turn end that the room reads from the session; the claims
// of a member end when it has no waiting line (docs/spec/room.md#work-reports, docs/spec/room.md#replies).
describe("the claims of a member through its key (C221, C272)", () => {
  it("names the member of a claim by its key and releases the claim at the item turn of its turn", async () => {
    const data = projectData();
    const c = core(data);
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    void room.commands[`${P}.message.send`]({ text: "build it" });
    await c.settled();
    const sends = c.calls.filter((call) => call.name === "agents.session.send").map((call) => String(call.params.text));
    const key = /your member key is (\S+);/.exec(sends.find((text) => text.includes("your member key is")) ?? "")?.[1];
    expect(key).toBeDefined();
    const turn = sends.at(-1)!;
    expect(turn).toContain("[@owner] build it");
    c.add("s-1", { kind: "user", text: turn });
    await c.settled();
    expect(await room.commands[`${P}.claim`]({ key, paths: ["src/a.ts"] })).toEqual({ member: "lead", paths: ["src/a.ts"] });
    await expect(room.commands[`${P}.claim`]({ key: "no-key", paths: ["src/b.ts"] })).rejects.toThrow("key no-key is not a member key of this room");
    c.add("s-1", { kind: "text", text: "built" }, { kind: "turn" });
    await c.settled();
    await expect(room.commands[`${P}.release`]({ key, paths: ["src/a.ts"] })).rejects.toThrow("path src/a.ts is not claimed by lead");
    room.dispose();
  });
});

// C273 (room design v19, Main.dc.html `.rv-head`): the head carries the stop button, drawn disabled while no message is relayed and
// enabled while the room relays one (docs/spec/room.md#commands, conversation.stop).
describe("the stop button of the head (C273)", () => {
  it("is disabled before a relay, enabled while the relay runs and disabled again after the conversation settled", async () => {
    const data = projectData();
    const c = core(data);
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    const header = () => room.view().state.header as unknown as Record<string, unknown>;
    expect(header()).toMatchObject({ stopDisabled: true, stopLabel: "Stop the conversation" });
    void room.commands[`${P}.message.send`]({ text: "build it" });
    await c.settled();
    expect(header()).toMatchObject({ stopDisabled: false });
    const turn = c.calls.filter((call) => call.name === "agents.session.send").map((call) => String(call.params.text)).at(-1)!;
    c.add("s-1", { kind: "user", text: turn });
    c.add("s-1", { kind: "text", text: "built" }, { kind: "turn" });
    await c.settled();
    expect(header()).toMatchObject({ stopDisabled: true });
    room.dispose();
  });
});

// C273: the lines of an empty conversation show one muted centered line, so the area is not 700 points of nothing (gap L2); the line
// leaves at the first row.
describe("the empty text of the lines (C273)", () => {
  it("shows the empty text while the conversation has no row and drops it at the first owner line", async () => {
    const data = projectData();
    const c = core(data);
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    const lines = () => (room.view().state as unknown as Record<string, unknown>).lines;
    expect(lines()).toEqual({ empty: true, emptyText: "No messages yet. Write below to start the conversation." });
    void room.commands[`${P}.message.send`]({ text: "build it" });
    await c.settled();
    expect(lines()).toMatchObject({ empty: false });
    room.dispose();
  });
});

// C207: the receipt and the times that the room sends in its conversation rows, which core draws as the received Chip, the line time and
// the turn time of ui/room.json (C198, C199, C267, docs/spec/room.md#conversation-view, docs/spec/room.md#timing). It guards C204 and C205
// through the real room: the receipt appears only when the agent took the line, not when agents accepted the send.
describe("the receipts and times of the conversation rows (C207)", () => {
  it("marks the owner line received by the leader only after its item user, and gives each row its time and the reply its turn time", async () => {
    const data = projectData();
    const c = core(data);
    let clock = 1_000;
    c.ports.now = () => clock;
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    void room.commands[`${P}.message.send`]({ text: "build it" });
    await c.settled();
    const rows = () => room.view().lists.conversation.map((row) => row.value as Record<string, unknown>);
    const owner = () => rows().find((row) => row.text === "build it")!;
    expect(owner()).toMatchObject({ kind: "bubble", owner: true, at: 1_000, reads: [] });
    const turn = c.calls.filter((call) => call.name === "agents.session.send").map((call) => String(call.params.text)).at(-1)!;
    clock = 2_000;
    c.add("s-1", { kind: "user", text: turn });
    await c.settled();
    expect(owner()).toMatchObject({ reads: [{ text: "read · Lead" }] });
    clock = 13_400;
    c.add("s-1", { kind: "text", text: "built" }, { kind: "turn" });
    await c.settled();
    const reply = rows().find((row) => row.kind === "bubble" && row.owner === false)!;
    // The turn time runs from the accepted send of the turn line (1000) to the reading of the reply (13400).
    expect(reply).toMatchObject({ who: "Lead", at: 13_400, reads: [], elapsed: "12.4 s" });
    expect(rows().at(-1)).toMatchObject({ kind: "system", text: "the conversation settled", at: 13_400 });
    room.dispose();
  });
});

describe("member sessions through agents (C206 rev 8)", () => {
  it("persists the selected arrangement mode for the room tab", async () => {
    const grid = { cards: [{ id: "room-card", parent: "group-1", tabs: [{ tab: "room-1" }] }], groups: [{ id: "group-1", group: { name: "Makers" } }] };
    const c = core(projectData(), tabState(), grid);
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    const result = await room.commands[`${P}.arrangement.set`]({ mode: "spread" });
    expect(result).toEqual({ mode: "spread", state: "idle" });
    expect(c.states.at(-1)).toMatchObject({ arrangement: "spread" });
    expect(c.calls.some((call) => call.name === "core.layout.plan")).toBe(false);
    room.dispose();
  });

  it("starts a member with agents.session.start in its folder and types its lines with agents.session.send, never core.session", async () => {
    const data = projectData();
    const c = core(data);
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    const sent = room.commands[`${P}.message.send`]({ text: "hello" });
    await c.settled();
    const start = c.calls.find((call) => call.name === "agents.session.start");
    expect(start?.params).toMatchObject({ group: "makers", definition: "lead", project: "/work/app", directory: "/work/app", isolation: true, acceptAll: false });
    await sent;
    expect(c.reports).toEqual([]);
    expect(c.calls.filter((call) => call.name === "agents.session.send").length).toBeGreaterThan(0);
    expect(c.calls.filter((call) => call.name.startsWith("core.session.")).map((call) => call.name)).toEqual([]);
    room.dispose();
  });

  it("reattaches to the stored session that core.sessions lists under the agents owner after a restart, and starts none", async () => {
    const data = projectData();
    await data.put("room_member_sessions", { surface: "room-1", agentId: "lead", sessionId: "s-kept", cwd: "/work/app", savedAt: 1 }, { id: "room-1/lead" });
    const c = core(data, tabState(["s-kept"]));
    const room = await createRoom(c.ports, "en");
    c.list([{ session: "s-kept", state: "idle" }]);
    await c.settled();
    expect(c.calls.filter((call) => call.name === "agents.session.start")).toEqual([]);
    expect(room.statuses[`${P}.members`]!.read()).toMatchObject({ members: [{ id: "lead", state: "idle" }] });
    room.dispose();
  });
});

// C213 (docs/spec/room.md#restart): when the service reads the room absent, the room ends what it holds: the waits of its lines and
// relay, and each member session that it opened, through agents.session.end of the agents service that owns them. A second end ends
// nothing again.
describe("the end of an absent room (C213)", () => {
  it("ends each member session that the room opened through agents once", async () => {
    const data = projectData();
    const c = core(data);
    const keeps: boolean[] = [];
    c.ports.keep = async (on) => void keeps.push(on);
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    void room.commands[`${P}.message.send`]({ text: "hello" });
    await c.settled();
    expect(keeps.at(-1)).toBe(true);
    await room.end();
    await room.end();
    expect(c.calls.filter((call) => call.name === "agents.session.end").map((call) => call.params)).toEqual([{ session: "s-1" }]);
    expect(c.reports).toEqual([]);
    room.dispose();
  });

  // Core refuses every call for a surface that it holds no more (core docs/spec/plugin-ui.md#elements-and-statuses-of-a-spec-surface),
  // and the keep of a tab ends with its surface (core docs/spec/plugins.md#memory-saver), so the end of a room calls none (C279).
  it("makes no call for the surface that is gone, also while a relay runs", async () => {
    const data = projectData();
    const c = core(data);
    let gone = false;
    const refused: string[] = [];
    const held = <A extends unknown[], R>(name: string, call: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
      if (!gone) return call(...args);
      refused.push(name);
      throw new Error("ui room-1: not a mounted spec surface of clubhouse");
    };
    for (const name of ["keep", "writeState", "title", "scroll"] as const) Object.assign(c.ports, { [name]: held(name, c.ports[name] as (...args: unknown[]) => Promise<void>) });
    const file = c.ports.recordFile as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    c.ports.recordFile = Object.fromEntries(Object.entries(file).map(([name, call]) => [name, held(`recordFile.${name}`, call)])) as never;
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    void room.commands[`${P}.message.send`]({ text: "hello" });
    await c.settled();
    gone = true;
    room.dispose();
    await room.end();
    await c.settled();
    expect(c.calls.filter((call) => call.name === "agents.session.end").map((call) => call.params)).toEqual([{ session: "s-1" }]);
    expect(refused).toEqual([]);
    expect(c.reports).toEqual([]);
  });

  it("reads the agents data and the settings no more once it is disposed (C279)", async () => {
    const c = core(projectData());
    const live = { data: 0, settings: 0 };
    c.ports.onAgentData = async () => ((live.data += 1), () => void (live.data -= 1));
    c.ports.onSettings = async () => ((live.settings += 1), () => void (live.settings -= 1));
    const room = await createRoom(c.ports, "en");
    await c.settled();
    expect(live).toEqual({ data: 1, settings: 1 });
    room.dispose();
    expect(live).toEqual({ data: 0, settings: 0 });
  });

  it("ends a session that the room reattached after a restart, and no session that core.sessions does not list", async () => {
    const data = projectData();
    await data.put("room_member_sessions", { surface: "room-1", agentId: "lead", sessionId: "s-kept", cwd: "/work/app", savedAt: 1 }, { id: "room-1/lead" });
    const c = core(data, tabState(["s-kept", "s-gone"]));
    const room = await createRoom(c.ports, "en");
    c.list([{ session: "s-kept", state: "idle" }]);
    await c.settled();
    room.dispose();
    await room.end();
    expect(c.calls.filter((call) => call.name === "agents.session.end").map((call) => call.params)).toEqual([{ session: "s-kept" }]);
  });
});

// C229 (docs/spec/room.md#header, #timing): the working Badge carries the whole minutes since the conversation started, `<n> working ·
// <m> min`. No event announces a passing minute, so the room arms one timer to the next change of the label, as the host clock of an
// ElapsedText does, and draws again when it fires; the timer ends when no member works and when the view ends. No interval polls.
describe("the minutes of the working Badge (C229)", () => {
  it("draws the minutes again at the next change of the label through one timer, which ends with the work and with the view", async () => {
    const data = projectData();
    const c = core(data);
    let clock = 60_000;
    c.ports.now = () => clock;
    let changes = 0;
    c.ports.changed = () => void (changes += 1);
    const armed: { ms: number; run: () => void; cancelled: boolean }[] = [];
    Object.assign(c.ports, {
      after: (ms: number, run: () => void) => {
        // A timer that fired is gone, as one that was cancelled.
        const timer = { ms, run: () => ((timer.cancelled = true), run()), cancelled: false };
        armed.push(timer);
        return () => void (timer.cancelled = true);
      },
    });
    const live = () => armed.filter((timer) => !timer.cancelled);
    const working = () => room.view().state.header.summary.map((badge) => badge.text);
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    void room.commands[`${P}.message.send`]({ text: "build it" });
    await c.settled();
    expect(working()).toEqual(["1 working · 0 min"]);
    expect(live().map((timer) => timer.ms)).toEqual([60_000]);
    // A draw before the change keeps the one timer.
    clock = 90_000;
    expect(working()).toEqual(["1 working · 0 min"]);
    expect(live()).toHaveLength(1);
    clock = 120_000;
    const before = changes;
    live()[0]!.run();
    expect(changes).toBe(before + 1);
    expect(working()).toEqual(["1 working · 1 min"]);
    expect(live().map((timer) => timer.ms)).toEqual([60_000]);
    // The reply ends the work: the Badge goes and so does the timer.
    const turn = c.calls.filter((call) => call.name === "agents.session.send").map((call) => String(call.params.text)).at(-1)!;
    c.add("s-1", { kind: "user", text: turn }, { kind: "text", text: "built" }, { kind: "turn" });
    await c.settled();
    expect(working()).toEqual([]);
    expect(live()).toEqual([]);
    void room.commands[`${P}.message.send`]({ text: "again" });
    await c.settled();
    expect(working()).toEqual(["1 working · 0 min"]);
    expect(live()).toHaveLength(1);
    room.dispose();
    expect(live()).toEqual([]);
  });
});

// C228 (docs/spec/room.md#mood): the mood of the owner is the setting mood of the room, not a choice of the composer; message.send puts
// its emoji before the text, a change of the setting applies to the next message, and a mood of the params wins over it.
describe("the mood of the owner as a room setting (C228)", () => {
  it("puts the emoji of the setting mood before the owner line, follows a change of the setting and draws no mood in the composer", async () => {
    const data = projectData();
    const c = core(data);
    c.ports.settings = { acceptAll: "ask", mood: "glad" };
    let settingsListener: ((values: Record<string, unknown>) => void) | null = null;
    c.ports.onSettings = async (listener) => ((settingsListener = listener), () => {});
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    const owners = () => room.view().lists.conversation.map((row) => row.value as Record<string, unknown>).filter((row) => row.owner === true).map((row) => row.text);
    void room.commands[`${P}.message.send`]({ text: "build it" });
    await c.settled();
    expect(owners()).toEqual(["\u{1F60A} build it"]);
    settingsListener!({ acceptAll: "ask", mood: "none", reports: true });
    void room.commands[`${P}.message.send`]({ text: "plain" });
    await c.settled();
    void room.commands[`${P}.message.send`]({ text: "worried", mood: "worried" });
    await c.settled();
    expect(owners()).toEqual(["\u{1F60A} build it", "plain", "\u{1F61F} worried"]);
    // The composer of the tree holds the input, the stop and the send button, and no mood choice.
    const { ROOM_SPEC } = await import("./room-spec");
    expect(JSON.stringify(ROOM_SPEC)).not.toMatch(/mood/u);
    expect(JSON.stringify(room.view().state)).not.toMatch(/mood/u);
    room.dispose();
  });
});

// C240, C241, C243 (docs/spec/room.md#work-reports, #sections): through the real room, a report of a turn is one report bubble with its
// progress, which the setting reports hides while the member section keeps the progress; a reply that asks the owner with `@owner?:`
// carries `awaits your answer` until the next owner line.
describe("the report bubble, its setting and the question to the owner in the room (C240, C241, C243)", () => {
  it("draws the report with its bar, hides it by the setting, and marks a question to the owner until the owner answers", async () => {
    const data = projectData();
    const c = core(data);
    let settingsListener: ((values: Record<string, unknown>) => void) | null = null;
    c.ports.onSettings = async (listener) => ((settingsListener = listener), () => {});
    const room = await createRoom(c.ports, "en");
    c.list([]);
    await c.settled();
    void room.commands[`${P}.message.send`]({ text: "build it" });
    await c.settled();
    const sends = () => c.calls.filter((call) => call.name === "agents.session.send").map((call) => String(call.params.text));
    const key = /your member key is (\S+);/.exec(sends().find((text) => text.includes("your member key is")) ?? "")?.[1];
    c.add("s-1", { kind: "user", text: sends().at(-1)! });
    await c.settled();
    await room.commands[`${P}.report`]({ key, text: "parsed, next build", done: 1, total: 4 });
    await room.commands[`${P}.report`]({ key, text: "built, next test", done: 2, total: 4 });
    await c.settled();
    const rows = () => room.view().lists.conversation.map((row) => row.value as Record<string, unknown>);
    const reports = () => rows().filter((row) => row.kind === "report");
    expect(reports()).toHaveLength(1);
    expect(reports()[0]).toMatchObject({ who: "Lead", role: "progress report", progress: "2/4", fraction: 0.5, open: true });
    expect(reports()[0]!.blocks).toEqual([{ block: "paragraph", runs: [{ text: "@owner", mention: true }, { text: " built, next test" }] }]);
    // The member section does not read the setting: its rows stay as they were (docs/spec/room.md#work-reports).
    const membersBefore = JSON.stringify(room.statuses[`${P}.members`]!.read());
    settingsListener!({ acceptAll: "ask", mood: "none", reports: false });
    await c.settled();
    expect(reports()).toEqual([]);
    expect(JSON.stringify(room.statuses[`${P}.members`]!.read())).toBe(membersBefore);
    settingsListener!({ acceptAll: "ask", mood: "none", reports: true });
    c.add("s-1", { kind: "text", text: "@owner?: which release date?" }, { kind: "turn" });
    await c.settled();
    expect(reports()).toHaveLength(1);
    const asking = () => rows().find((row) => row.kind === "bubble" && row.owner === false)!;
    expect(asking()).toMatchObject({ awaits: "awaits your answer" });
    expect(rows().at(-1)).toMatchObject({ kind: "system", text: "the conversation waits for the owner to answer @Lead" });
    void room.commands[`${P}.message.send`]({ text: "next friday" });
    await c.settled();
    expect(asking()).toMatchObject({ awaits: null });
    room.dispose();
  });
});
