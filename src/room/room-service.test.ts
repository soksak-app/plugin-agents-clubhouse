// The service of the room spec surfaces (src/room/room-service.ts, C263, C264): it registers every declared command, subscribes with
// ui.on, answers a mount with ui.state of the room of the surface and registers the statuses on that surface, runs a command in the room
// of its caller, sends a change as ui.patch, or as ui.state when core does not take the patch, and serves a watch of a surface status.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Room, StatusSource } from "./room-core";
import { createRoom } from "./room-core";
import { memoryTabFile } from "./record-store";
import { createRoomService, type CommandContext, type ServicePorts } from "./room-service";
import { ROOM_SPEC } from "./room-spec";
import type { RoomUiView } from "./room-ui";

const manifest = JSON.parse(readFileSync(new URL("../../plugin.json", import.meta.url), "utf8")) as {
  exposes: { commands: { name: string }[]; status: { name: string }[] };
};
const declared = {
  commands: manifest.exposes.commands.map((one) => one.name),
  statuses: manifest.exposes.status.map((one) => one.name),
};
const P = "soksak-plugin-agents-clubhouse";

const viewWith = (texts: string[]): RoomUiView => ({
  state: {
    header: { title: "", summary: [], resumable: false, resumeLabel: "", transport: "", transportShown: false, group: "", groups: [], stopLabel: "", stopDisabled: true },
    composer: { hint: "", disabled: false, busy: false, stopEnabled: false, sendLabel: "", stopLabel: "" },
    lines: { empty: true, emptyText: "" },
    follow: { unseen: 0, label: "" },
    mention: { open: false },
    lang: "en",
  },
  lists: {
    conversation: texts.map((text, index) => ({ key: String(index), value: { kind: "bubble", text } })),
    waiting: [],
    questions: [],
    mentions: [],
  },
});

function fakeRoom(surface: string, ran: [string, string, unknown][]) {
  const texts: string[] = [];
  let changed = () => {};
  const listeners = new Set<(value: unknown) => void>();
  const room: Room = {
    commands: Object.fromEntries(declared.commands.map((name) => [name, async (params: unknown) => {
      ran.push([surface, name, params]);
      if (name === `${P}.message.send`) {
        texts.push((params as { text: string }).text);
        for (const listener of listeners) listener({ entries: texts.length });
        changed();
      }
      return { surface };
    }])),
    statuses: Object.fromEntries(declared.statuses.map((name) => [name, {
      read: () => ({ entries: texts.length }),
      subscribe: (listener: (value: unknown) => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    }])),
    view: () => viewWith(texts),
    scrolled: (scrolled) => void ran.push([surface, "scrolled", scrolled]),
    end: async () => {},
    dispose: () => {},
  };
  return { room, setChanged: (next: () => void) => (changed = next) };
}

function ports(patchOutcome = "applied") {
  const calls: [string, any][] = [];
  const ran: [string, string, unknown][] = [];
  const commands = new Map<string, (params: unknown, context: CommandContext) => Promise<unknown>>();
  const listeners = new Map<string, (data: Record<string, unknown>) => void>();
  const statuses: [string, string, unknown][] = [];
  const sources = new Map<string, StatusSource>();
  const port: ServicePorts = {
    request: async (name, params) => {
      calls.push([name, params]);
      if (name === "ui.patch") return { outcome: patchOutcome, current: 1 };
      return null;
    },
    on: (event, listener) => void listeners.set(event, listener),
    report: (where, text) => {
      throw new Error(`${where}: ${text}`);
    },
    command: async (name, run) => void commands.set(name, run),
    status: async (name, surface, source) => {
      statuses.push([name, surface, source.read()]);
      sources.set(`${surface} ${name}`, source);
    },
    room: async (surface, _start, changed) => {
      const made = fakeRoom(surface, ran);
      made.setChanged(changed);
      return made.room;
    },
    section: () => {
      throw new Error("no member section is mounted");
    },
    watch: async () => () => {},
  };
  return { port, calls, ran, commands, listeners, statuses, sources };
}

async function started(patchOutcome?: string) {
  const p = ports(patchOutcome);
  const service = createRoomService(p.port, declared);
  await service.start();
  const mount = async (surface: string) => {
    p.listeners.get("ui.mounted")!({ surface, ui: "room", start: {}, revision: 0 });
    await service.settled();
  };
  return { ...p, service, mount };
}

describe("the room service", () => {
  it("registers every declared command, subscribes with ui.on, answers a mount with ui.state and registers the statuses on the surface", async () => {
    const { calls, commands, statuses, service, mount } = await started();
    expect([...commands.keys()].sort()).toEqual([...declared.commands].sort());
    expect(calls[0]).toEqual(["ui.on", {}]);
    await mount("tab-1");
    expect(calls[1]).toMatchObject(["ui.state", { surface: "tab-1", revision: 1, lists: { conversation: { length: 0, from: 0 } } }]);
    expect(statuses).toEqual(declared.statuses.map((name) => [name, "tab-1", { entries: 0 }]));
    expect(service.surfaces()).toEqual(["tab-1"]);
  });

  it("runs a command in the room of its caller and patches the change as one inserted row", async () => {
    const { calls, ran, commands, service, mount } = await started();
    await mount("tab-1");
    await mount("tab-2");
    const send = commands.get(`${P}.message.send`)!;
    await expect(send({ text: "build it" }, { caller: { kind: "surface", surface: "tab-2" } })).resolves.toEqual({ surface: "tab-2" });
    await service.settled();
    expect(ran).toEqual([["tab-2", `${P}.message.send`, { text: "build it" }]]);
    const patch = calls.find(([name]) => name === "ui.patch")![1];
    expect(patch).toMatchObject({ surface: "tab-2", base: 1, revision: 2, ops: [{ op: "rows.insert", list: "conversation", at: 0 }] });
  });

  it("runs a command without a surface in the one room, and refuses it while two rooms are mounted", async () => {
    const { commands, mount } = await started();
    await mount("tab-1");
    const check = commands.get(`${P}.room.check`)!;
    await expect(check({}, { caller: { kind: "agent" } })).resolves.toEqual({ surface: "tab-1" });
    await mount("tab-2");
    await expect(check({}, { caller: { kind: "agent" } })).rejects.toThrow(`command ${P}.room.check names no room: 2 rooms are mounted`);
    await expect(check({}, { caller: { kind: "surface", surface: "tab-9" } })).rejects.toThrow("ui tab-9: not a mounted room");
  });

  it("sends the whole state when core does not take the patch", async () => {
    const { calls, commands, service, mount } = await started("need-state");
    await mount("tab-1");
    await commands.get(`${P}.message.send`)!({ text: "x" }, { caller: { kind: "surface", surface: "tab-1" } });
    await service.settled();
    expect(calls.at(-1)).toMatchObject(["ui.state", { surface: "tab-1", revision: 2 }]);
  });

  it("gives the view of a list that core reports with ui.scrolled to the room of its surface", async () => {
    const { ran, listeners, mount } = await started();
    await mount("tab-1");
    await mount("tab-2");
    const view = { surface: "tab-2", list: "conversation", first: 2, visible: 10, length: 15, atEnd: false };
    listeners.get("ui.scrolled")!(view);
    listeners.get("ui.scrolled")!({ ...view, surface: "tab-9" });
    expect(ran).toEqual([["tab-2", "scrolled", { list: "conversation", first: 2, visible: 10, length: 15, atEnd: false }]]);
  });
});

describe("the status watches of a surface (C265)", () => {
  // A room built again for a mounted surface takes over the watches of the room it replaces: each watch follows the new room and
  // gets its value at once; an unmount ends them, so no watch stays on a disposed room.
  it("moves the watches of a surface to the room built again for it, and ends them at the unmount", async () => {
    const { commands, listeners, sources, service, mount } = await started();
    await mount("tab-1");
    const name = declared.statuses[0];
    const seen: unknown[] = [];
    sources.get(`tab-1 ${name}`)!.subscribe((value) => seen.push(value));
    const send = (text: string) => commands.get(`${P}.message.send`)!({ text }, { caller: { kind: "surface", surface: "tab-1" } });
    await send("one");
    expect(seen).toEqual([{ entries: 1 }]);
    await mount("tab-1");
    expect(seen).toEqual([{ entries: 1 }, { entries: 0 }]);
    await send("two");
    expect(seen).toEqual([{ entries: 1 }, { entries: 0 }, { entries: 1 }]);
    listeners.get("ui.unmounted")!({ surface: "tab-1" });
    await service.settled();
    await mount("tab-1");
    await send("three");
    expect(seen).toEqual([{ entries: 1 }, { entries: 0 }, { entries: 1 }]);
  });
});

// Every command that a node of the tree runs is declared, and a room has a handler for every declared command (C264).
function treeCommands(node: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(node)) for (const one of node) treeCommands(one, out);
  else if (node !== null && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "command" && typeof value === "string") out.add(value);
      else treeCommands(value, out);
    }
  }
  return out;
}

describe("the commands of the room (C264)", () => {
  it("names in the tree only declared commands", () => {
    expect([...treeCommands(ROOM_SPEC, new Set())].filter((name) => !declared.commands.includes(name))).toEqual([]);
  });

  it("gives a room a handler and a status for every declaration", async () => {
    const reports: string[] = [];
    const scrolls: [string, string][] = [];
    const room = await createRoom(
      {
        surface: "tab-1",
        projectRoot: "/work",
        pluginName: "clubhouse",
        settings: { acceptAll: "ask" },
        execute: async () => null,
        run: async () => ({ code: 0, stdout: "", stderr: "", truncated: { stdout: false, stderr: false } }),
        agentData: async (key) => (key === "groups" ? {} : key === "definitions" ? {} : null),
        onAgentData: async () => () => {},
        collections: { define: async () => {}, put: async () => "", get: async () => null, query: async () => [] },
        watch: async () => () => {},
        onNative: async () => () => {},
        recordFile: memoryTabFile(),
        onSettings: async () => () => {},
        readState: async () => null,
        writeState: async () => {},
        title: async () => {},
        keep: async () => {},
        scroll: async (list, to) => void scrolls.push([list, to]),
        report: (where, text) => void reports.push(`${where}: ${text}`),
        clear: () => {},
        changed: () => {},
        now: () => 0,
        after: () => () => {},
        uuid: () => "u",
      },
      "en",
    );
    expect(Object.keys(room.commands).sort()).toEqual([...declared.commands].sort());
    expect(Object.keys(room.statuses).sort()).toEqual([...declared.statuses].sort());
    // The mood is a setting of the room (C228), and a page of the record reads from its tab file (C252).
    await expect(room.commands[`${P}.conversation.read`]({})).resolves.toEqual({ surface: "tab-1", total: 0, from: 0, next: null, entries: [] });
    expect(room.statuses[`${P}.members`]!.read()).toEqual({ members: [] });
    // The line times draw in the language of the room (ElapsedText form time, C199).
    expect(room.view().state.lang).toBe("en");
    await expect(room.commands[`${P}.mention.insert`]({ name: "Ann", text: "hi @a", caret: 5 })).resolves.toEqual({ text: "hi @Ann ", caret: 8 });
    // The follow mode comes from the view of the conversation that core reports (core plugin-ui.md#messages, ui.scrolled).
    room.scrolled({ list: "conversation", first: 0, visible: 5, length: 9, atEnd: false });
    expect(room.view().state.follow.unseen).toBe(4);
    await room.commands[`${P}.conversation.scroll.bottom`]({});
    expect(scrolls).toEqual([["conversation", "end"]]);
    room.dispose();
  });
});

// C205 (docs/spec/room.md#member-section): the member section of the room card is the spec surface members, which the service serves
// beside the rooms: a mount of the ui members builds its section and sends its view, a change is a ui.patch, and a press on a row of the
// section runs member.show in the room that the section follows.
describe("the member section surface (C205)", () => {
  it("serves a mounted section, patches its changes and runs a press of its rows in the room that it follows", async () => {
    const p = ports();
    let followed: string | null = "tab-1";
    let head = "Members";
    let changed = () => {};
    const disposed: string[] = [];
    p.port.section = (surface, start, change) => {
      changed = change;
      expect(start).toEqual({ section: { id: `${P}.members`, sidebar: "card-1:right" } });
      return {
        view: () => ({ state: { head, empty: true, emptyText: "No members" }, lists: { members: [] } }),
        followed: () => followed,
        dispose: () => void disposed.push(surface),
      };
    };
    const service = createRoomService(p.port, declared);
    await service.start();
    p.listeners.get("ui.mounted")!({ surface: "tab-1", ui: "room", start: {}, revision: 0 });
    p.listeners.get("ui.mounted")!({ surface: "section-1", ui: "members", start: { section: { id: `${P}.members`, sidebar: "card-1:right" } }, revision: 0 });
    await service.settled();
    expect(service.surfaces().sort()).toEqual(["section-1", "tab-1"]);
    expect(p.calls.find(([name, params]) => name === "ui.state" && params.surface === "section-1")![1]).toMatchObject({ revision: 1, state: { head: "Members" }, lists: { members: { length: 0 } } });
    // The section registers no status of the room.
    expect(p.statuses.filter(([, surface]) => surface === "section-1")).toEqual([]);
    head = "Members 2";
    changed();
    await service.settled();
    expect(p.calls.at(-1)).toEqual(["ui.patch", { surface: "section-1", base: 1, revision: 2, ops: [{ op: "replace", path: "/head", value: "Members 2" }] }]);
    const show = p.commands.get(`${P}.member.show`)!;
    await expect(show({ member: "lead" }, { caller: { kind: "surface", surface: "section-1" }, ui: { surface: "section-1", revision: 2 } })).resolves.toEqual({ surface: "tab-1" });
    expect(p.ran).toEqual([["tab-1", `${P}.member.show`, { member: "lead" }]]);
    followed = null;
    await expect(show({ member: "lead" }, { caller: { kind: "surface", surface: "section-1" } })).rejects.toThrow("ui section-1: the member section follows no mounted room");
    p.listeners.get("ui.unmounted")!({ surface: "section-1" });
    expect(disposed).toEqual(["section-1"]);
    expect(service.surfaces()).toEqual(["tab-1"]);
  });
});

// C213 (docs/spec/room.md#restart): a room is present while its tab is in the live grid of the window or in the saved layout of a
// project (src/room/presence.ts). The service reads it at each change of core.grid and core.projects and ends the resources of a room
// once, at its change from present to absent; unknown status data ends nothing, and a later present reopens nothing.
describe("the presence of a room (C213)", () => {
  const savedWith = (tab: string) => [{ root: "/work", spaces: [{ layout: { state: { root: { card: "c", data: { tabs: [{ id: tab }] } } }, layers: [] } }] }];
  const gridWith = (...tabs: string[]) => ({ cards: [{ id: "c", tabs: tabs.map((tab) => ({ tab })) }] });

  async function presence() {
    const p = ports();
    const watchers = new Map<string, Set<(value: unknown) => void>>();
    const ends: string[] = [];
    p.port.watch = async (name, listener) => {
      const set = watchers.get(name) ?? new Set();
      set.add(listener);
      watchers.set(name, set);
      return () => void set.delete(listener);
    };
    p.port.room = async (surface, _start, changed) => {
      const made = fakeRoom(surface, p.ran);
      made.setChanged(changed);
      return { ...made.room, end: async () => void ends.push(surface) };
    };
    const service = createRoomService(p.port, declared);
    await service.start();
    const emit = async (name: string, value: unknown) => {
      for (const listener of [...(watchers.get(name) ?? [])]) listener(value);
      await service.settled();
    };
    const mount = async (surface: string) => {
      p.listeners.get("ui.mounted")!({ surface, ui: "room", start: {}, revision: 0 });
      await service.settled();
    };
    return { ...p, service, watchers, ends, emit, mount };
  }

  it("watches core.grid and core.projects", async () => {
    const { watchers } = await presence();
    expect([...watchers.keys()].sort()).toEqual(["core.grid", "core.projects"]);
  });

  it("ends the resources of a room once when it becomes absent", async () => {
    const { ends, emit, mount } = await presence();
    await mount("tab-1");
    await emit("core.projects", savedWith("tab-1"));
    await emit("core.grid", gridWith("tab-1"));
    expect(ends).toEqual([]);
    await emit("core.grid", gridWith());
    expect(ends).toEqual([]);
    await emit("core.projects", savedWith("other"));
    expect(ends).toEqual(["tab-1"]);
    await emit("core.grid", { cards: [] });
    await emit("core.projects", savedWith("other"));
    expect(ends).toEqual(["tab-1"]);
  });

  it("ends nothing on unknown status data", async () => {
    const { ends, emit, mount } = await presence();
    await mount("tab-1");
    await emit("core.grid", gridWith("tab-1"));
    await emit("core.projects", savedWith("other"));
    await emit("core.grid", { cards: "broken" });
    await emit("core.grid", {});
    await emit("core.projects", [{ root: "/work", spaces: [] }]);
    await emit("core.projects", null);
    expect(ends).toEqual([]);
  });

  it("ends nothing while the room is present, in the grid or only in a saved layout", async () => {
    const { ends, emit, mount } = await presence();
    await mount("tab-1");
    await emit("core.projects", savedWith("tab-1"));
    await emit("core.grid", gridWith("tab-1"));
    await emit("core.grid", gridWith());
    await emit("core.grid", { cards: [], layers: [{ tab: "tab-1" }] });
    expect(ends).toEqual([]);
  });

  it("ends nothing when the status data flaps from unknown to present", async () => {
    const { ends, emit, mount } = await presence();
    await mount("tab-1");
    await emit("core.projects", savedWith("other"));
    for (let round = 0; round < 3; round += 1) {
      await emit("core.grid", { cards: "broken" });
      await emit("core.grid", gridWith("tab-1"));
    }
    expect(ends).toEqual([]);
  });

  it("ends nothing for a room that it never read present, so a grid older than the mount closes nothing", async () => {
    const { ends, emit, mount } = await presence();
    await emit("core.grid", gridWith());
    await emit("core.projects", savedWith("other"));
    await mount("tab-1");
    await emit("core.projects", savedWith("other"));
    expect(ends).toEqual([]);
  });

  it("ends a room whose tab closed after its unmount, and a room built again later starts fresh", async () => {
    const { ends, emit, mount, listeners, service } = await presence();
    await mount("tab-1");
    await emit("core.projects", savedWith("other"));
    await emit("core.grid", gridWith("tab-1"));
    listeners.get("ui.unmounted")!({ surface: "tab-1" });
    await service.settled();
    await emit("core.grid", gridWith());
    expect(ends).toEqual(["tab-1"]);
    await emit("core.grid", gridWith("tab-1"));
    expect(ends).toEqual(["tab-1"]);
    await mount("tab-1");
    await emit("core.grid", gridWith("tab-1"));
    await emit("core.grid", gridWith());
    expect(ends).toEqual(["tab-1", "tab-1"]);
  });

  it("does not end the room of another surface", async () => {
    const { ends, emit, mount } = await presence();
    await mount("tab-1");
    await mount("tab-2");
    await emit("core.projects", savedWith("other"));
    await emit("core.grid", gridWith("tab-1", "tab-2"));
    await emit("core.grid", gridWith("tab-2"));
    expect(ends).toEqual(["tab-1"]);
  });
});
