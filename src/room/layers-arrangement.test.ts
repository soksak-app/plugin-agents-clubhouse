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
  // The tabs of each content card and the layers with their home card, or null for a layer without a home, as core.grid of the one model
  // of core F1980 holds them (core F1980-10: a layer outlives the close of its home card and joins the layers without a home).
  const cards = new Map<string, string[]>([["room-card", ["tab-room"]]]);
  const layers: { tab: string; shown: boolean; home: string | null }[] = [];
  const holder = (tab: string) => [...cards.entries()].find(([, tabs]) => tabs.includes(tab))?.[0];
  let opened = 0;
  const execute = async (name: string, params: any) => {
    calls.push({ name, params });
    if (name === "core.layout.open") {
      if (params.presentation !== "layer" || "card" in params) throw new Error(`unexpected open ${JSON.stringify(params)}`);
      if (options.refuse?.includes(params.params.session)) throw new Error("plugin terminal does not declare the presentation layer");
      opened += 1;
      const tab = `tab-${params.params.session}`;
      layers.push({ tab, shown: params.shown !== false, home: null });
      return { card: null, tab };
    }
    if (name === "core.layer.place") {
      if (options.refuse?.includes(params.tab)) throw new Error("plugin terminal does not declare the presentation layer");
      layers.push({ tab: params.tab, shown: params.shown !== false, home: holder(params.tab)! });
      return { tab: params.tab, frame: { x: 80, y: 80, width: 640, height: 420 } };
    }
      if (name === "core.layout.apply") {
        if (params.owner === "not-a-tab") throw new Error("owner not-a-tab is not a tab");
        if (params.owner !== "tab-room" && params.owner !== "room-tab-a") throw new Error(`owner ${String(params.owner)} is not a tab`);
      if (params.owner !== "tab-room") throw new Error(`owner ${String(params.owner)} is not a tab`);
      // The apply keeps the cards of the tree and closes the others; each layer of a closed card stays, without a home (F1980-10).
      const tree = params.tree;
      const work: { tab: string; params: unknown }[] = tree.children?.[1]?.tabs.map((entry: any) => ({ tab: `tab-${entry.params.session}`, params: entry.params })) ?? [];
      for (const card of [...cards.keys()]) if (card !== "room-card") cards.delete(card);
      for (const layer of layers) if (layer.home !== null && layer.home !== "room-card") layer.home = null;
      if (work.length > 0) cards.set("work-card", work.map((entry) => entry.tab));
      return { tree, cards: [{ card: "room-card", tabs: [{ tab: "tab-room" }] }, ...(work.length > 0 ? [{ card: "work-card", tabs: work }] : [])], kept: [], closed: [], group: "group-1" };
    }
    if (name === "core.card.sidebar.show") return { card: params.card, side: params.side, shown: params.shown };
    throw new Error(`unknown command ${name}`);
  };
  return { commands: { execute }, calls, layers, cards, opened: () => opened };
}

const emptyGrid = { cards: [{ id: "room-card", tabs: [{ tab: "tab-room" }] }], groups: [], layers: [] };

// Core F1980-10 (feat/layers-F1979, plugins.md#layers): core.layout.open {plugin, params, presentation: "layer", shown: false} opens a
// member directly as a closed layer without a home, so no member tab passes through the room card and the room view is never covered;
// the group then holds the room card alone (note 1), an owned group of one card.
describe("arrangeLayers (C211)", () => {
  it("uses the owner tab id for a one-card group and holds the F2140 refusal contract", async () => {
    const h = host();
    const result = await arrangeLayers(h, { roomTab: "tab-room", roomCard: "room-card", group: "group-1", members: members(1), owner: "tab-room", grid: emptyGrid });
    expect(result.state).toBe("layers");
    expect(h.calls.find((call) => call.name === "core.layout.apply")?.params.owner).toBe("tab-room");
    const notTab = host();
    expect(await arrangeLayers(notTab, { roomTab: "tab-room", roomCard: "room-card", group: "group-1", members: members(1), owner: "not-a-tab", grid: emptyGrid })).toEqual({ state: "error", reason: "owner not-a-tab is not a tab" });
  });

  it("opens each member as a closed layer without a home in the order of the group, then applies the room card alone", async () => {
    const h = host();
    const result = await arrangeLayers(h, { roomTab: "tab-room", roomCard: "room-card", group: "group-1", members: members(3), grid: emptyGrid, owner: "tab-room" });
    expect(result).toEqual({ state: "layers", group: "group-1", layers: ["tab-s1", "tab-s2", "tab-s3"], kept: [] });
    expect(h.calls.map((call) => call.name)).toEqual(["core.layout.open", "core.layout.open", "core.layout.open", "core.layout.apply", "core.card.sidebar.show"]);
    expect(h.calls[0]!.params).toEqual({ plugin: "terminal", params: { session: "s1", title: "m1" }, presentation: "layer", shown: false });
    expect(h.calls[3]!.params).toEqual({ group: "group-1", tree: { tabs: [{ tab: "tab-room" }] }, owner: "tab-room" });
    expect(h.layers).toEqual(["tab-s1", "tab-s2", "tab-s3"].map((tab) => ({ tab, shown: false, home: null })));
    expect(h.calls.some((call) => call.name === "core.layout.move")).toBe(false);
    expect([...h.cards.keys()]).toEqual(["room-card"]);
  });

  it("turns a member tab that a card already shows into a closed layer in place, keeps a layer, and the apply leaves both layers", async () => {
    const h = host();
    h.cards.set("work-card", ["tab-s1"]);
    const grid = {
      cards: [{ id: "room-card", tabs: [{ tab: "tab-room" }] }, { id: "work-card", tabs: [{ tab: "tab-s1", params: { session: "s1", title: "m1" } }] }],
      groups: [],
      layers: [{ tab: "tab-s2", layer: true, params: { session: "s2", title: "m2" } }],
    };
    const result = await arrangeLayers(h, { roomTab: "tab-room", roomCard: "room-card", group: "group-1", members: members(3), grid, owner: "tab-room" });
    expect(result).toEqual({ state: "layers", group: "group-1", layers: ["tab-s1", "tab-s2", "tab-s3"], kept: [] });
    expect(h.calls.map((call) => `${call.name} ${call.params.tab ?? call.params.params?.session ?? ""}`)).toEqual([
      "core.layer.place tab-s1", "core.layout.open s3", "core.layout.apply ", "core.card.sidebar.show ",
    ]);
    expect(h.calls[0]!.params).toEqual({ tab: "tab-s1", shown: false });
    expect(h.layers.find((layer) => layer.tab === "tab-s1")).toEqual({ tab: "tab-s1", shown: false, home: null });
  });

  it("keeps a member whose plugin declares no layer as a tab of the work card beside the room card, and reports it", async () => {
    const h = host({ refuse: ["s2"] });
    const reports: string[] = [];
    const result = await arrangeLayers(h, { roomTab: "tab-room", roomCard: "room-card", group: null, name: "moai", members: members(3), grid: emptyGrid, owner: "tab-room", report: (text) => reports.push(text) });
    expect(result).toEqual({ state: "layers", group: "group-1", layers: ["tab-s1", "tab-s3"], kept: ["tab-s2"] });
    expect(reports).toEqual(["member m2: plugin terminal does not declare the presentation layer"]);
    expect(h.calls.find((call) => call.name === "core.layout.apply")!.params).toEqual({
      group: { name: "moai", card: "room-card" },
      tree: { direction: "row", children: [{ tabs: [{ tab: "tab-room" }], weight: 1 }, { tabs: [{ plugin: "terminal", params: { session: "s2", title: "m2" } }] }] },
      owner: "tab-room",
    });
    expect(h.cards.get("work-card")).toEqual(["tab-s2"]);
  });
});

// C244: the board `Room — 레이어로` (Layers.dc.html) draws the member section on the room card, so 레이어로 shows the right sidebar of the
// room card again after a 펼치기 hid it, with core F2013 on the room card, the first card of the applied tree (docs/spec/room.md#layers).
describe("arrangeLayers member section (C244)", () => {
  it("shows the member section of the room card after the apply", async () => {
    const h = host();
    await arrangeLayers(h, { roomTab: "tab-room", roomCard: "room-card", group: "group-1", members: members(2), grid: emptyGrid, owner: "tab-room" });
    expect(h.calls.at(-1)).toEqual({ name: "core.card.sidebar.show", params: { card: "room-card", side: "right", shown: true } });
    expect(h.calls.filter((call) => call.name === "core.card.sidebar.show")).toHaveLength(1);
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
    // A layer without a home stands in the member `layers` of core.grid (F1980-10).
    await showMemberTab(port, { ...grid, layers: [{ tab: "tab-s4", active: false, layer: true }] }, "tab-s4");
    expect(calls).toEqual([
      { name: "core.layer.show", params: { tab: "tab-s1" } },
      { name: "core.layout.select", params: { tab: "tab-s2" } },
      { name: "core.layout.select", params: { tab: "tab-s3" } },
      { name: "core.layer.show", params: { tab: "tab-s4" } },
    ]);
  });
});
