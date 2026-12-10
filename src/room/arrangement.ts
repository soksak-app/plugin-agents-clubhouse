// The arrangement of the room and its member cards (C4). The room card and the member cards form one group card: the plan of
// core.layout.plan decides whether the group fits the plane of the active space. A feasible plan is applied with
// core.layout.apply; otherwise the members open as tabs of the current card, and the reason of the plan is the declared
// arrangement status (core docs/spec/cli.md#layout, plan and apply rules). Core refuses nothing here: a refused command is
// reported through the room error path and recorded in the status.

import { roomWeight } from "./group-arrangement";
import { DEFAULT_GROUP_NAME } from "./title";

export const ROOM_PLUGIN = "soksak-plugin-agents-clubhouse";

// A member is the owned session of C3. Its card shows the session through its params (core docs/spec/plugins.md#owned-sessions),
// so the card attaches to the running session and starts no process. The params also carry the name of the member as the title of its
// tab (terminal plugin docs/spec/tab-title.md), so the tab shows the name that the room shows.
export interface Member {
  plugin: string;
  session: string;
  title: string;
}

// The text rule of tab.title: 1 to 256 characters without control characters (U+0000-U+001F, U+007F-U+009F).
function isTabTitle(text: string): boolean {
  const length = [...text].length;
  return length >= 1 && length <= 256 && !/[\u0000-\u001f\u007f-\u009f]/.test(text);
}

function memberParams(member: Member): { session: string; title: string } {
  return { session: member.session, title: member.title };
}

export type ArrangementState = { state: "idle" } | { state: "group" } | { state: "tabs"; reason: string } | { state: "error"; reason: string };

export interface ArrangementStatus {
  read(): ArrangementState;
  subscribe(listener: (value: ArrangementState) => void): { dispose(): void };
  set(value: ArrangementState): void;
}

export interface ArrangementPort {
  commands: { execute(name: string, params: Record<string, unknown>): Promise<any> };
  report(where: string, text: string): void;
  // The tab that shows the session in core.sessions (`shownBy`), or null when no tab shows it.
  shownBy(session: string): string | null;
  // The name of a new group card of the room, groupCardName of its assigned group (C245); Room without it. Core keeps the name of a kept
  // group card, so a name that the person gave the group card stays.
  groupName?(): string;
  // The group card that holds the room card after the apply, with its name (roomGroupOf of core.grid), or null (C246).
  groupCard?(): Promise<{ group: string; name: string } | null>;
}

// The group card that holds the card of the tab in grid, a core.grid value, with its name; null for a tab of no group card (C246).
export function roomGroupOf(grid: unknown, tab: string): { group: string; name: string } | null {
  const value = grid as { cards?: unknown; groups?: unknown } | null;
  if (!Array.isArray(value?.cards) || !Array.isArray(value?.groups)) return null;
  const card = (value.cards as { parent?: unknown; tabs?: { tab?: unknown }[] }[]).find((entry) => (entry.tabs ?? []).some((one) => one.tab === tab));
  if (typeof card?.parent !== "string") return null;
  const group = (value.groups as { id?: unknown; group?: { name?: unknown } }[]).find((entry) => entry.id === card.parent);
  return typeof group?.group?.name === "string" ? { group: card.parent, name: group.group.name } : null;
}

// Renames the group card of the room after the assigned group when its name is still the default Room, which a room before C245 gave
// it; a name that the person gave the group card stays (C246).
async function renameDefaultGroup(port: ArrangementPort, name: string): Promise<void> {
  if (name === DEFAULT_GROUP_NAME || port.groupCard === undefined) return;
  const card = await port.groupCard();
  if (card === null || card.name !== DEFAULT_GROUP_NAME) return;
  await port.commands.execute("core.group.rename", { group: card.group, name });
}

// The tabs of a plan that reuse an existing tab, by the session of their params.
function plannedTabs(plan: any): { tab?: unknown; params?: { session?: unknown } | null }[] {
  return (plan?.cards ?? []).flatMap((card: any) => card?.tabs ?? []);
}

// A group whose tree is a row of the room card and one work card that holds every member terminal as a tab (A6, board `Room — 탭으로` of
// the room design v19, note 5 `작업 카드 하나`). The room card carries `weight` (core F1974) when it is not 1 (A5).
export function arrangementTree(members: Member[], weight = 1, name = DEFAULT_GROUP_NAME): Record<string, unknown> {
  if (members.length === 0) throw new Error("arrangement needs at least one member");
  if (members.some((m) => m.session === "")) throw new Error("arrangement member needs a session");
  for (const m of members) {
    if (!isTabTitle(m.title)) {
      throw new Error(`arrangement member ${m.session}: the tab title must be a text of 1 to 256 characters without control characters`);
    }
  }
  if (!(Number.isFinite(weight) && weight > 0)) throw new Error(`arrangement room weight must be a finite number above 0, got ${weight}`);
  const room = { tabs: [{ plugin: ROOM_PLUGIN, params: null }], ...(weight === 1 ? {} : { weight }) };
  return {
    group: { name },
    tree: {
      direction: "row",
      children: [room, { tabs: members.map((m) => ({ plugin: m.plugin, params: memberParams(m) })) }],
    },
  };
}

/**
 * Whether a session is a member session of this room that ended: a session of `sessions`, which the room opened, or of
 * `protocolSessions`, which received the room protocol and so was opened by the room, that core.sessions no longer lists
 * (docs/spec/room.md#restart). A session that received the protocol counts even when an earlier start removed it from `sessions`.
 */
export function endedRoomSession(session: string, sessions: ReadonlySet<string>, protocolSessions: ReadonlySet<string>, open: ReadonlySet<string>): boolean {
  return (sessions.has(session) || protocolSessions.has(session)) && !open.has(session);
}

/**
 * Closes each tab of the grid, the value of core.grid, whose params name a session for which ended is true: a member session that this
 * room opened and that core.sessions no longer lists (docs/spec/room.md#restart). It reads every card of the grid, so a tab that no plan
 * names is closed too, and it keeps every other tab. It resolves with the closed tabs in grid order.
 */
export async function closeEndedTabs(
  commands: ArrangementPort["commands"],
  grid: unknown,
  ended: (session: string) => boolean,
): Promise<string[]> {
  const cards = (grid as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards)) throw new Error("core.grid has no cards list");
  const closed: string[] = [];
  for (const card of cards) {
    for (const entry of (card?.tabs ?? []) as { tab?: unknown; params?: { session?: unknown } | null }[]) {
      const session = entry.params?.session;
      if (typeof entry.tab === "string" && typeof session === "string" && ended(session)) {
        await commands.execute("core.layout.close", { tab: entry.tab });
        closed.push(entry.tab);
      }
    }
  }
  return closed;
}

// The weight of the room card from a plan: roomWeight of the plane, the minimum card and the gap between the first two cards; 1 for a plan
// that names none of them.
function weightOf(plan: any): number {
  const plane = Number(plan?.plane?.width);
  const minimum = Number(plan?.minimum?.width);
  const [first, second] = (plan?.cards ?? []) as { frame?: { x: number; width: number } }[];
  if (first?.frame === undefined || second?.frame === undefined) return 1;
  const gap = second.frame.x - (first.frame.x + first.frame.width);
  if (![plane, minimum, gap].every(Number.isFinite)) return 1;
  return roomWeight({ plane, others: 1, gap, minimum });
}

export async function arrangeMembers(
  port: ArrangementPort,
  members: Member[],
  status: ArrangementStatus,
): Promise<ArrangementState> {
  const name = port.groupName?.() ?? DEFAULT_GROUP_NAME;
  const tree = arrangementTree(members, 1, name);
  try {
    let plan = await port.commands.execute("core.layout.plan", { tree });
    // A tab that shows a member session but that no entry of the plan reuses holds other params, such as an earlier form of the entry;
    // core would open a new tab whose view cannot attach to the session that the old tab shows, so the room closes the old tab first
    // and plans again (docs/spec/room.md#arrangement). The session stays open.
    const reused = new Set(plannedTabs(plan).map((entry) => entry.tab).filter((tab): tab is string => typeof tab === "string"));
    let replaced = false;
    for (const member of members) {
      const showing = port.shownBy(member.session);
      // Only a plan with cards names the tabs that it reuses; a plan that is not feasible lists none and closes nothing.
      if (Array.isArray(plan?.cards) && showing !== null && !reused.has(showing)) {
        await port.commands.execute("core.layout.close", { tab: showing });
        replaced = true;
      }
    }
    if (replaced) plan = await port.commands.execute("core.layout.plan", { tree });
    if (plan.feasible === true) {
      // The plan of equal shares names the plane, the minimum card and the gap; the room card takes the weight that makes it the width of
      // the design beside the work card (A5), when the weighted plan is feasible too.
      const weight = weightOf(plan);
      let applied = tree;
      if (weight !== 1) {
        const weighted = arrangementTree(members, weight, name);
        if ((await port.commands.execute("core.layout.plan", { tree: weighted }))?.feasible === true) applied = weighted;
      }
      await port.commands.execute("core.layout.apply", { tree: applied });
      await renameDefaultGroup(port, name);
      status.set({ state: "group" });
      return { state: "group" };
    }
    const reason = String(plan.reason);
    for (const member of members) {
      await port.commands.execute("core.layout.open", { card: "current", plugin: member.plugin, params: memberParams(member) });
    }
    status.set({ state: "tabs", reason });
    return { state: "tabs", reason };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    port.report("room arrangement", reason);
    status.set({ state: "error", reason });
    return { state: "error", reason };
  }
}

export function createArrangementStatus(): ArrangementStatus {
  let value: ArrangementState = { state: "idle" };
  const listeners = new Set<(value: ArrangementState) => void>();
  return {
    read: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
    set(next) {
      value = next;
      for (const listener of listeners) listener(next);
    },
  };
}
