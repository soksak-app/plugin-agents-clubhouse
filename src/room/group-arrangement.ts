// The arrangement of the group card of the room (C202, docs/spec/room.md#group-arrangement), written against the group-scoped plan and
// apply of core F1975 (`core.layout.plan|apply {group, tree}`, core branch feat/owned-group-F1975, docs/spec/cli.md#a-group-of-the-plane)
// and the weight of a node of core F1974 (`weight`, in work). Core holds neither on main yet, so the room does not call this module
// until it does; src/room/arrangement.ts arranges the members today.
//
// The room card holds only the room tab. 탭으로 (`tabs`) gathers the member terminals as tabs of one work card beside it; 펼치기
// (`spread`) gives each member a card, in the number of columns of 1 to n whose plan is feasible and whose smallest member card has the
// largest area, of the plans in which the room card keeps its weighted width (design board `Room — 펼치기`, note 2: the arrangement in
// which the terminals are largest). The room card carries a weight so that it is the width of the room card of the
// design beside the other columns. It is 660 points at any plane (A5).

export const GROUP_NAME = "Room";
// The width in points of the room card of the room design v19 (board `Room — 탭으로`, `flex:0 0 660px`): the conversation of 464 points
// beside the member section.
export const ROOM_TARGET_WIDTH = 660;
// The command of core F2013 that shows or hides a sidebar of a card; core main does not hold it yet.
export const SIDEBAR_SHOW = "core.card.sidebar.show";

export type GroupMode = "tabs" | "spread";

export interface GroupMember {
  plugin: string;
  session: string;
  title: string;
}

export interface GroupTreeOptions {
  mode: GroupMode;
  roomTab: string;
  members: GroupMember[];
  weight: number;
  // The number of columns of 펼치기, 1 to the number of members.
  columns?: number;
}

const memberCard = (member: GroupMember) => ({ tabs: [{ plugin: member.plugin, params: { session: member.session, title: member.title } }] });

// The rows of each column of n members in c columns, the larger columns first.
export function spreadColumns(count: number, columns: number): number[] {
  const base = Math.floor(count / columns);
  const larger = count % columns;
  return Array.from({ length: columns }, (_, at) => base + (at < larger ? 1 : 0));
}

// The tree of the members of the group card: a split `row` of the room card and the work card (탭으로) or the member columns (펼치기).
export function groupTree({ mode, roomTab, members, weight, columns }: GroupTreeOptions): { direction: "row"; children: unknown[] } {
  if (members.length === 0) throw new Error("the group arrangement needs at least one member");
  for (const member of members) if (member.session === "") throw new Error(`member ${member.title} has no session`);
  const room = { tabs: [{ tab: roomTab }], weight };
  if (mode === "tabs") return { direction: "row", children: [room, { tabs: members.map((member) => memberCard(member).tabs[0]) }] };
  const count = columns ?? members.length;
  if (!Number.isInteger(count) || count < 1 || count > members.length) {
    throw new Error(`columns must be a whole number from 1 to ${members.length}, got ${count}`);
  }
  let next = 0;
  const parts = spreadColumns(members.length, count).map((rows) => {
    const cards = members.slice(next, next + rows).map(memberCard);
    next += rows;
    return cards.length === 1 ? cards[0] : { direction: "column", children: cards };
  });
  return { direction: "row", children: [room, ...parts] };
}

// The weight of the room card beside `others` children of weight 1 in a row of `plane` points with `gap` between children: the room card
// is ROOM_TARGET_WIDTH wide at any plane, as the board `Room — 탭으로` fixes it (`flex:0 0 660px`) and gives the rest to the work card (A5),
// and less when the other children would be below `minimum`. A plane too small for a room card of `minimum` beside them takes weight 1.
export function roomWeight({ plane, others, gap, minimum }: { plane: number; others: number; gap: number; minimum: number }): number {
  const space = plane - gap * others;
  const room = Math.min(ROOM_TARGET_WIDTH, space - others * minimum);
  if (room < minimum) return 1;
  return (room * others) / (space - room);
}

export interface GroupPort {
  commands: { execute(name: string, params: Record<string, unknown>): Promise<any> };
}

export interface ArrangeGroupOptions {
  mode: GroupMode;
  roomTab: string;
  // The card of the room tab, in whose place the first arrangement makes the group card.
  roomCard: string;
  // The group card of the room after an earlier arrangement, or null.
  group: string | null;
  members: GroupMember[];
  // The layout tab of the owner view (F2140).
  owner: string;
  // The name of a new group card, groupCardName of the assigned group (C245); GROUP_NAME without it.
  name?: string;
  // The name of the kept group card `group`, which the caller reads from core.grid; a kept group card named GROUP_NAME takes `name` (C246).
  keptName?: string | null;
}

export type GroupState =
  | { state: "group"; group: string; mode: GroupMode; columns: number | null }
  | { state: "tabs"; reason: string }
  | { state: "error"; reason: string };

type Frame = { x: number; y: number; width: number; height: number };

// The area of the smallest member card of a plan: the terminal that the arrangement gives the least room (A9).
const smallestArea = (cards: { frame: Frame }[]): number => Math.min(...cards.map(({ frame }) => frame.width * frame.height));

export async function arrangeGroup(port: GroupPort, options: ArrangeGroupOptions): Promise<GroupState> {
  const { roomTab, roomCard, members, owner } = options;
  const group = options.group ?? { name: options.name ?? GROUP_NAME, card: roomCard };
  const plan = (tree: unknown) => port.commands.execute("core.layout.plan", { group, tree, owner });
  try {
    // The first plan, with equal shares, gives the plane of the group, the minimum card and the gap between two cards.
    const probe = await plan(groupTree({ mode: "tabs", roomTab, members, weight: 1 }));
    const plane = Number(probe?.plane?.width);
    const minimum = Number(probe?.minimum?.width);
    const [first, second] = (probe?.cards ?? []) as { frame: Frame }[];
    const gap = first !== undefined && second !== undefined ? second.frame.x - (first.frame.x + first.frame.width) : 0;
    if (![plane, minimum, gap].every(Number.isFinite)) throw new Error(`core.layout.plan gave no plane, minimum or frames: ${JSON.stringify(probe)}`);
    let chosen: { tree: unknown; mode: GroupMode; columns: number | null } | null = null;
    if (options.mode === "spread") {
      // The best plan in which the room card keeps its width, and the best of every feasible plan for a plane too narrow for that.
      let kept: { area: number; tree: unknown; columns: number } | null = null;
      let any: { area: number; tree: unknown; columns: number } | null = null;
      for (let columns = 1; columns <= members.length; columns += 1) {
        const tree = groupTree({ mode: "spread", roomTab, members, columns, weight: roomWeight({ plane, others: columns, gap, minimum }) });
        const planned = await plan(tree);
        if (planned?.feasible !== true) continue;
        const cards = planned.cards as { frame: Frame }[];
        const area = smallestArea(cards.slice(1));
        if ((kept === null || area > kept.area) && cards[0]!.frame.width + 0.5 >= ROOM_TARGET_WIDTH) kept = { area, tree, columns };
        if (any === null || area > any.area) any = { area, tree, columns };
      }
      const best = kept ?? any;
      if (best !== null) chosen = { tree: best.tree, mode: "spread", columns: best.columns };
    }
    if (chosen === null) {
      const tree = groupTree({ mode: "tabs", roomTab, members, weight: roomWeight({ plane, others: 1, gap, minimum }) });
      const planned = await plan(tree);
      if (planned?.feasible !== true) return { state: "tabs", reason: String(planned?.reason) };
      chosen = { tree, mode: "tabs", columns: null };
    }
    const applied = await port.commands.execute("core.layout.apply", { group, tree: chosen.tree, owner });
    if (typeof applied?.group !== "string") throw new Error(`core.layout.apply named no group card: ${JSON.stringify(applied)}`);
    // A kept group card still named GROUP_NAME, which a room before C245 gave it, takes the name of the assigned group; a name that the
    // person gave it stays (C246).
    if (options.group !== null && options.keptName === GROUP_NAME && options.name !== undefined && options.name !== GROUP_NAME) {
      await port.commands.execute("core.group.rename", { group: applied.group, name: options.name });
    }
    // The member section of the room card shows in 탭으로 and not in 펼치기, where each member has its own card (C244, A13), with core
    // F2013 on the room card, the first card of the applied plan.
    const card = applied?.cards?.[0]?.card;
    if (typeof card !== "string") throw new Error(`core.layout.apply named no room card: ${JSON.stringify(applied)}`);
    await port.commands.execute(SIDEBAR_SHOW, { card, side: "right", shown: chosen.mode !== "spread" });
    return { state: "group", group: applied.group, mode: chosen.mode, columns: chosen.columns };
  } catch (error) {
    return { state: "error", reason: error instanceof Error ? error.message : String(error) };
  }
}
