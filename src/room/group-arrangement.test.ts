// C202 (docs/spec/room.md#group-arrangement): the room arranges its own group card with the group-scoped plan and apply of core F1975
// (`core.layout.plan|apply {group, tree}`, core branch feat/owned-group-F1975, docs/spec/cli.md#a-group-of-the-plane) and gives the
// room card a weight of core F1974 (`weight` of a node of the tree, in work). Core holds neither on main yet, so the host here is a mock
// of that spec: a plan answers the frames of the cards of the group in the plane of the group, and an apply answers the group card.
import { describe, expect, it } from "vitest";
import {
  ROOM_TARGET_WIDTH,
  arrangeGroup,
  groupTree,
  roomWeight,
  spreadColumns,
  type GroupMember,
} from "./group-arrangement";

const members = (count: number): GroupMember[] =>
  Array.from({ length: count }, (_, at) => ({ plugin: "terminal", session: `s${at + 1}`, title: `m${at + 1}` }));

// A mock host of the F1975 spec: the group plane is `width` × `height` with gap 12 and the minimum 127 × 96 of the layout library; the
// children of a split take shares in the ratio of their weights (F1974), 1 without one.
function mockHost(width: number, height: number, existingGroup: string | null = null) {
  const calls: { name: string; params: any }[] = [];
  const GAP = 12;
  const MIN = { width: 127, height: 96 };
  type Frame = { x: number; y: number; width: number; height: number };
  const frames: Frame[] = [];
  const lay = (node: any, frame: Frame): void => {
    if (Array.isArray(node.tabs)) {
      frames.push(frame);
      return;
    }
    const along = node.direction === "row" ? "width" : "height";
    const total = node.children.reduce((sum: number, child: any) => sum + (child.weight ?? 1), 0);
    const space = frame[along] - GAP * (node.children.length - 1);
    let at = node.direction === "row" ? frame.x : frame.y;
    for (const child of node.children) {
      const size = (space * (child.weight ?? 1)) / total;
      lay(child, node.direction === "row" ? { ...frame, x: at, width: size } : { ...frame, y: at, height: size });
      at += size + GAP;
    }
  };
  const plan = (params: any) => {
    frames.length = 0;
    if (params.tree?.direction === undefined) return { feasible: false, reason: "a group of the tree holds at least two cards", cards: [], group: null };
    lay(params.tree, { x: 0, y: 0, width, height });
    const small = frames.findIndex((frame) => frame.width < MIN.width || frame.height < MIN.height);
    const cards = frames.map((frame) => ({ card: null, frame, tabs: [], active: 0, group: null }));
    return {
      feasible: small < 0,
      reason: small < 0 ? null : `card ${small + 1} of the tree would be below the minimum`,
      cards,
      plane: { width, height },
      minimum: MIN,
      group: typeof params.group === "string" ? params.group : null,
    };
  };
  const execute = async (name: string, params: any) => {
    calls.push({ name, params });
    if ((name === "core.layout.plan" || name === "core.layout.apply") && params.owner !== "tab-room" && params.owner !== "room-tab-a") throw new Error(`owner ${String(params.owner)} is not a tab`);
    if (name === "core.layout.plan") return plan(params);
    if (name === "core.card.sidebar.show") return { card: params.card, side: params.side, shown: params.shown };
    if (name === "core.group.rename") return { group: params.group, name: params.name };
    if (name === "core.layout.apply") {
      const planned = plan(params);
      if (!planned.feasible) throw new Error(planned.reason!);
      // The applied cards carry their identifiers; the first is the room card.
      const cards = planned.cards.map((card, at) => ({ ...card, card: at === 0 ? "room-card" : `member-card-${at}` }));
      return { tree: params.tree, cards, kept: [], closed: [], group: typeof params.group === "string" ? params.group : existingGroup ?? "card-9" };
    }
    throw new Error(`unknown command ${name}`);
  };
  return { commands: { execute }, calls };
}

describe("groupTree (C202)", () => {
  it("gathers the members as tabs of one work card beside the room card, which holds only the room tab and carries its weight", () => {
    expect(groupTree({ mode: "tabs", roomTab: "tab-room", members: members(3), weight: 1.5 })).toEqual({
      direction: "row",
      children: [
        { tabs: [{ tab: "tab-room" }], weight: 1.5 },
        { tabs: members(3).map((m) => ({ plugin: "terminal", params: { session: m.session, title: m.title } })) },
      ],
    });
  });

  it("spreads the members one card each in columns, the larger columns first, beside the room card", () => {
    expect(groupTree({ mode: "spread", roomTab: "tab-room", members: members(5), weight: 1, columns: 2 })).toEqual({
      direction: "row",
      children: [
        { tabs: [{ tab: "tab-room" }], weight: 1 },
        {
          direction: "column",
          children: ["s1", "s2", "s3"].map((session, at) => ({ tabs: [{ plugin: "terminal", params: { session, title: `m${at + 1}` } }] })),
        },
        {
          direction: "column",
          children: ["s4", "s5"].map((session, at) => ({ tabs: [{ plugin: "terminal", params: { session, title: `m${at + 4}` } }] })),
        },
      ],
    });
    // A column of one member is that card, and one member spread is one card beside the room card.
    expect(groupTree({ mode: "spread", roomTab: "tab-room", members: members(1), weight: 1, columns: 1 }).children).toHaveLength(2);
  });

  it("refuses a tree without a member, a member without a session and a number of columns outside 1 to the members", () => {
    expect(() => groupTree({ mode: "tabs", roomTab: "tab-room", members: [], weight: 1 })).toThrow("the group arrangement needs at least one member");
    expect(() => groupTree({ mode: "tabs", roomTab: "tab-room", members: [{ plugin: "terminal", session: "", title: "a" }], weight: 1 })).toThrow("member a has no session");
    expect(() => groupTree({ mode: "spread", roomTab: "tab-room", members: members(2), weight: 1, columns: 3 })).toThrow("columns must be a whole number from 1 to 2, got 3");
  });
});

describe("spreadColumns (C202)", () => {
  it("puts n members into columns of rows, the larger columns first", () => {
    expect(spreadColumns(11, 3)).toEqual([4, 4, 3]);
    expect(spreadColumns(4, 4)).toEqual([1, 1, 1, 1]);
    expect(spreadColumns(5, 1)).toEqual([5]);
  });
});

describe("roomWeight (C202)", () => {
  it("weighs the room card so that it is the design width beside the other columns at any plane", () => {
    // A group plane of 1400 points with two member columns: the room card is 660 points of the 1400 less the two gaps of 12.
    const weight = roomWeight({ plane: 1400, others: 2, gap: 12, minimum: 127 });
    expect((1376 * weight) / (weight + 2)).toBeCloseTo(ROOM_TARGET_WIDTH, 6);
    // A narrow plane keeps the other columns at their minimum and gives the room the rest.
    const narrow = roomWeight({ plane: 760, others: 1, gap: 12, minimum: 127 });
    expect((748 * narrow) / (narrow + 1)).toBeCloseTo(748 - 127, 6);
    // A5: the room card is 660 points on a wide plane too, as the board `Room — 탭으로` fixes it (`flex:0 0 660px`), and the other children
    // take the rest; it is no equal share.
    const wide = roomWeight({ plane: 4000, others: 1, gap: 12, minimum: 127 });
    expect((3988 * wide) / (wide + 1)).toBeCloseTo(ROOM_TARGET_WIDTH, 6);
    expect(wide).toBeLessThan(1);
  });
});

describe("arrangeGroup (C202)", () => {
  it("makes the group card of the room in the place of the room card on the first arrangement and keeps it after", async () => {
    const host = mockHost(1400, 640);
    const first = await arrangeGroup(host, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: null, members: members(2) });
    expect(first).toEqual({ state: "group", group: "card-9", mode: "tabs", columns: null });
    const plans = host.calls.filter((call) => call.name === "core.layout.plan");
    expect(plans[0].params.group).toEqual({ name: "Room", card: "card-1" });
    expect(plans.every((plan) => plan.params.owner === "room-tab-a")).toBe(true);
    const apply = host.calls.find((call) => call.name === "core.layout.apply")!;
    expect(apply.params.group).toEqual({ name: "Room", card: "card-1" });
    expect(apply.params.owner).toBe("room-tab-a");
    // The room card is the design width: the weight comes from the plane of the first plan.
    const applied = apply.params.tree;
    expect(applied.children[0]).toMatchObject({ tabs: [{ tab: "room-tab-a" }] });
    expect(applied.children[0].weight).toBeCloseTo(roomWeight({ plane: 1400, others: 1, gap: 12, minimum: 127 }), 9);
    host.calls.length = 0;
    const second = await arrangeGroup(host, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(2) });
    expect(second).toMatchObject({ state: "group", group: "card-9" });
    expect(host.calls.filter((call) => call.name.startsWith("core.layout.")).every((call) => call.params.group === "card-9")).toBe(true);
  });

  // C202, A9 (design board `Room — 펼치기`, note 2: "1..n열을 core.layout.plan으로 재 보고 터미널이 가장 넓은 배치를 골라요. 방 카드 폭은
  // 크기 가중치예요"): of the feasible plans of 1 to n columns in which the room card keeps its weighted width, the room takes the one whose
  // smallest member card has the largest area.
  it("spreads the members in the number of columns whose smallest member card is the largest, the room card keeping its width", async () => {
    const host = mockHost(1400, 640);
    const result = await arrangeGroup(host, { mode: "spread", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(11) });
    // Beside a room card of 660 points, 4 columns of 3, 3, 3 and 2 rows give member cards of at least 173 × 205 points; 6 to 9 columns would
    // give 127 × 314 but only by narrowing the room card below its width, so they do not count.
    expect(result).toEqual({ state: "group", group: "card-9", mode: "spread", columns: 4 });
    const applied = host.calls.find((call) => call.name === "core.layout.apply")!;
    expect(applied.params.tree.children.slice(1).map((column: any) => column.children.length)).toEqual([3, 3, 3, 2]);
    expect(applied.params.tree.children[0].weight).toBeCloseTo(roomWeight({ plane: 1400, others: 4, gap: 12, minimum: 127 }), 9);
  });

  it("takes the largest terminals over the most square ones (A9)", async () => {
    // 5 members in a plane of 1800 × 1000: 3 columns are the most square (368 × 494), one row of 5 cards of 216 × 1000 is the largest.
    const host = mockHost(1800, 1000);
    expect(await arrangeGroup(host, { mode: "spread", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(5) })).toEqual({
      state: "group",
      group: "card-9",
      mode: "spread",
      columns: 5,
    });
  });

  it("gathers the members as tabs when no number of columns is feasible, and reports the reason when the tabs are not either", async () => {
    const tight = mockHost(420, 300);
    const result = await arrangeGroup(tight, { mode: "spread", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(6) });
    expect(result).toEqual({ state: "group", group: "card-9", mode: "tabs", columns: null });
    const none = mockHost(200, 300);
    const refused = await arrangeGroup(none, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(2) });
    expect(refused).toEqual({ state: "tabs", reason: "card 1 of the tree would be below the minimum" });
    expect(none.calls.some((call) => call.name === "core.layout.apply")).toBe(false);
  });

  it("passes the room tab id as owner in both plan and apply, and models the owner-not-tab refusal", async () => {
    const host = mockHost(1400, 640);
    await arrangeGroup(host, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: null, members: members(2) });
    const owned = host.calls.filter((call) => call.name === "core.layout.plan" || call.name === "core.layout.apply");
    expect(owned.length).toBeGreaterThan(1);
    expect(owned.every((call) => call.params.owner === "room-tab-a")).toBe(true);
    const notTab = mockHost(1400, 640);
    const refused = await arrangeGroup(notTab, { mode: "tabs", roomTab: "room-tab-a", owner: "not-a-tab", roomCard: "card-1", group: null, members: members(2) });
    expect(refused).toEqual({ state: "error", reason: "owner not-a-tab is not a tab" });
  });

  it("reports a refused command as the error state", async () => {
    const host = { commands: { execute: async () => { throw new Error("unknown command core.layout.plan"); } } };
    expect(await arrangeGroup(host, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: null, members: members(1) })).toEqual({
      state: "error",
      reason: "unknown command core.layout.plan",
    });
  });
});


// C244 (A13 of the gap table): the board `Room — 펼치기` (Terminals.dc.html) draws the room card without the member section, because each
// member has its own card there; 탭으로 (Main.dc.html) keeps it. After the apply the room shows or hides the right sidebar of its card with
// core F2013 `core.card.sidebar.show {card, side, shown}`, the card being the first card of the applied plan.
describe("arrangeGroup member section (C244)", () => {
  const sidebar = (calls: { name: string; params: any }[]) => calls.filter((call) => call.name === "core.card.sidebar.show").map((call) => call.params);
  it("hides the member section of the room card in 펼치기 and shows it in 탭으로, after the apply", async () => {
    const spread = mockHost(1800, 1000);
    await arrangeGroup(spread, { mode: "spread", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(5) });
    expect(sidebar(spread.calls)).toEqual([{ card: "room-card", side: "right", shown: false }]);
    expect(spread.calls.at(-1)!.name).toBe("core.card.sidebar.show");
    const tabs = mockHost(1400, 640);
    await arrangeGroup(tabs, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(2) });
    expect(sidebar(tabs.calls)).toEqual([{ card: "room-card", side: "right", shown: true }]);
  });
  it("shows it when 펼치기 falls back to 탭으로", async () => {
    const tight = mockHost(420, 300);
    await arrangeGroup(tight, { mode: "spread", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(6) });
    expect(sidebar(tight.calls)).toEqual([{ card: "room-card", side: "right", shown: true }]);
  });
});

describe("arrangeGroup names a new group card after the assigned group (C245)", () => {
  it("plans and applies the first arrangement with the name of the option", async () => {
    const host = mockHost(1400, 640);
    await arrangeGroup(host, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: null, members: members(2), name: "moai" });
    for (const call of host.calls.filter((call) => call.name === "core.layout.plan" || call.name === "core.layout.apply")) {
      expect(call.params.group).toEqual({ name: "moai", card: "card-1" });
    }
  });
});

describe("arrangeGroup renames a kept group card named Room after the assigned group (C246)", () => {
  it("renames the kept group card when the caller names it Room, and keeps another name", async () => {
    const renamed = mockHost(1400, 640);
    await arrangeGroup(renamed, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(2), name: "moai", keptName: "Room" });
    expect(renamed.calls.filter((call) => call.name === "core.group.rename").map((call) => call.params)).toEqual([{ group: "card-9", name: "moai" }]);
    const kept = mockHost(1400, 640);
    await arrangeGroup(kept, { mode: "tabs", roomTab: "room-tab-a", owner: "room-tab-a", roomCard: "card-1", group: "card-9", members: members(2), name: "moai", keptName: "frontend" });
    expect(kept.calls.filter((call) => call.name === "core.group.rename")).toEqual([]);
  });
});
