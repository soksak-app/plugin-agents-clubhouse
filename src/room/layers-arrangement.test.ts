// C211 (docs/spec/room.md#layers): 레이어로 of the room design v19 (board `Room — 레이어로`, Layers.dc.html, notes 1 and 2). Every member
// terminal becomes a layer of core F1980, created closed, and the group holds only the room card; a press of a member row shows its layer.
// Core holds the layer commands on the branch feat/layers-F1979 and the owned group of one card in work (core-group), so the host here is a
// double of those specs: the group apply answers the cards with their tabs, and core.layer.place marks a tab as a layer.
import { describe, expect, it } from "vitest";
import { arrangeLayers, showMemberTab } from "./layers-arrangement";
import type { GroupMember } from "./group-arrangement";

const members = (count: number): GroupMember[] =>
  Array.from({ length: count }, (_, at) => ({ plugin: "terminal", session: `s${at + 1}`, title: `m${at + 1}` }));

function host(options: { refuse?: string[] } = {}) {
  const calls: { name: string; params: any }[] = [];
  // The tabs of each content card and the layers with their home card, as core.grid of the one model of core F1980 holds them.
  const cards = new Map<string, string[]>();
  const layers: { tab: string; shown: boolean; home: string }[] = [];
  const holder = (tab: string) => [...cards.entries()].find(([, tabs]) => tabs.includes(tab))?.[0];
  const execute = async (name: string, params: any) => {
    calls.push({ name, params });
    if (name === "core.layout.plan") return { feasible: true, reason: null, plane: { width: 1400, height: 640 }, minimum: { width: 127, height: 96 }, cards: [{ frame: { x: 0, y: 0, width: 694, height: 640 } }, { frame: { x: 706, y: 0, width: 694, height: 640 } }] };
    if (name === "core.layout.apply") {
      const tree = params.tree;
      const work = tree.children[1].tabs.map((entry: any) => ({ tab: `tab-${entry.params.session}`, params: entry.params }));
      cards.set("room-card", ["tab-room"]);
      cards.set("work-card", work.map((entry: { tab: string }) => entry.tab));
      return { tree, cards: [{ card: "room-card", tabs: [{ tab: "tab-room" }] }, { card: "work-card", tabs: work }], kept: [], closed: [], group: "group-1" };
    }
    if (name === "core.layout.move") {
      // A move joins the target as its last tab, and a card that the move leaves without tabs closes (core docs/spec/cli.md).
      if (!cards.has(params.card)) throw new Error(`card ${params.card} is not a card of the active space`);
      const from = holder(params.tab)!;
      cards.set(from, cards.get(from)!.filter((tab) => tab !== params.tab));
      if (cards.get(from)!.length === 0) cards.delete(from);
      cards.get(params.card)!.push(params.tab);
      return { card: params.card, tab: params.tab };
    }
    if (name === "core.layer.place") {
      if (options.refuse?.includes(params.tab)) throw new Error("plugin terminal does not declare the presentation layer");
      layers.push({ tab: params.tab, shown: params.shown !== false, home: holder(params.tab)! });
      return { tab: params.tab, frame: { x: 80, y: 80, width: 640, height: 420 } };
    }
    throw new Error(`unknown command ${name}`);
  };
  return { commands: { execute }, calls, layers, cards };
}

// The decision of the coordinator (2026-12-09): 레이어로 moves each member tab into the room card and makes it a layer there, so its home is
// the room card, the work card closes with its last tab, and the group shows the room card alone (note 1); the layers belong to the room.
describe("arrangeLayers (C211)", () => {
  it("moves each member tab into the room card and places it there as a closed layer in the order of the group, so the work card closes", async () => {
    const h = host();
    const result = await arrangeLayers(h, { roomTab: "tab-room", roomCard: "card-1", group: "group-1", members: members(3) });
    expect(result).toEqual({ state: "layers", group: "group-1", layers: ["tab-s1", "tab-s2", "tab-s3"], kept: [] });
    expect(h.calls.filter((call) => call.name !== "core.layout.plan").map((call) => `${call.name} ${JSON.stringify(call.params.tab ?? call.params.group)}`)).toEqual([
      'core.layout.apply "group-1"',
      'core.layout.move "tab-s1"', 'core.layer.place "tab-s1"',
      'core.layout.move "tab-s2"', 'core.layer.place "tab-s2"',
      'core.layout.move "tab-s3"', 'core.layer.place "tab-s3"',
    ]);
    expect(h.calls.filter((call) => call.name === "core.layout.move").every((call) => call.params.card === "room-card")).toBe(true);
    expect(h.layers).toEqual(["tab-s1", "tab-s2", "tab-s3"].map((tab) => ({ tab, shown: false, home: "room-card" })));
    expect([...h.cards.keys()]).toEqual(["room-card"]);
  });

  it("moves a member whose plugin declares no layer back to the work card, reports it, and keeps the work card", async () => {
    const h = host({ refuse: ["tab-s2"] });
    const reports: string[] = [];
    const result = await arrangeLayers(h, { roomTab: "tab-room", roomCard: "card-1", group: "group-1", members: members(3), report: (text) => reports.push(text) });
    expect(result).toEqual({ state: "layers", group: "group-1", layers: ["tab-s1", "tab-s3"], kept: ["tab-s2"] });
    expect(reports).toEqual(["member m2: plugin terminal does not declare the presentation layer"]);
    expect(h.cards.get("work-card")).toEqual(["tab-s2"]);
    expect(h.calls.filter((call) => call.name === "core.layout.apply")).toHaveLength(1);
  });

  it("moves a refused last member beside the room card, because the work card closed with its last tab", async () => {
    const h = host({ refuse: ["tab-s2"] });
    await arrangeLayers(h, { roomTab: "tab-room", roomCard: "card-1", group: "group-1", members: members(2), report: () => {} });
    const moves = h.calls.filter((call) => call.name === "core.layout.move").map((call) => call.params);
    expect(moves.slice(-2)).toEqual([{ tab: "tab-s2", card: "work-card" }, { tab: "tab-s2", card: "room-card", side: "right" }]);
  });
});

describe("showMemberTab (C211)", () => {
  it("shows the layer of a member whose tab core.grid marks as a layer, and selects the tab of any other member", async () => {
    const calls: { name: string; params: any }[] = [];
    const port = { commands: { execute: async (name: string, params: any) => (calls.push({ name, params }), { tab: params.tab, shown: true }) } };
    // core.grid of core F1980 lists a layer among the tabs of its home card with `layer` true; a core before it names no `layer`.
    const grid = { cards: [{ id: "work-card", tabs: [{ tab: "tab-s1", active: false, layer: true }, { tab: "tab-s2", active: true, layer: false }, { tab: "tab-s3", active: false }] }], groups: [] };
    await showMemberTab(port, grid, "tab-s1");
    await showMemberTab(port, grid, "tab-s2");
    await showMemberTab(port, grid, "tab-s3");
    expect(calls).toEqual([
      { name: "core.layer.show", params: { tab: "tab-s1" } },
      { name: "core.layout.select", params: { tab: "tab-s2" } },
      { name: "core.layout.select", params: { tab: "tab-s3" } },
    ]);
  });
});
