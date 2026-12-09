// 레이어로 (C211, docs/spec/room.md#layers) of the room design v19 (board `Room — 레이어로`, Layers.dc.html, notes 1 and 2): every member
// terminal becomes a layer of core F1980 (`core.layer.*`, core branch feat/layers-F1979), created closed, which core keeps as a tab of its
// home card with `layer` true in core.grid (one model). Each member tab moves into the room card before it becomes a layer, so its home is
// the room card, the work card closes and the group shows the room card alone (note 1, docs/spec/room.md#layers). The room calls this
// module through arrangeRoom (src/room/arrangement-choice.ts) for the arrangement 레이어로.
import { groupTree, type GroupMember } from "./group-arrangement";
import { DEFAULT_GROUP_NAME } from "./title";

export interface LayersPort {
  commands: { execute(name: string, params: Record<string, unknown>): Promise<any> };
}

export interface ArrangeLayersOptions {
  roomTab: string;
  // The card of the room tab, in whose place the first arrangement makes the group card.
  roomCard: string;
  // The group card of the room after an earlier arrangement, or null.
  group: string | null;
  members: GroupMember[];
  // The name of a new group card, groupCardName of the assigned group (C245); Room without it.
  name?: string;
  // Reports a member that stays a tab, through the error display of the room.
  report?: (text: string) => void;
}

export type LayersState =
  | { state: "layers"; group: string; layers: string[]; kept: string[] }
  | { state: "error"; reason: string };

export async function arrangeLayers(port: LayersPort, options: ArrangeLayersOptions): Promise<LayersState> {
  const { roomTab, roomCard, members } = options;
  try {
    // 1. The members open as the tabs of the work card, as in 탭으로, so each is a tab of a content card that core.layer.place takes.
    const tree = groupTree({ mode: "tabs", roomTab, members, weight: 1 });
    const applied = await port.commands.execute("core.layout.apply", { group: options.group ?? { name: options.name ?? DEFAULT_GROUP_NAME, card: roomCard }, tree, owner: true });
    const group = applied?.group;
    if (typeof group !== "string") throw new Error(`core.layout.apply named no group card: ${JSON.stringify(applied)}`);
    const tabs = new Map<string, string>();
    for (const card of applied?.cards ?? []) {
      for (const entry of card?.tabs ?? []) {
        if (typeof entry?.tab === "string" && typeof entry?.params?.session === "string") tabs.set(entry.params.session, entry.tab);
      }
    }
    const [roomEntry, workEntry] = (applied?.cards ?? []) as { card?: unknown }[];
    const room = roomEntry?.card;
    const work = workEntry?.card;
    if (typeof room !== "string" || typeof work !== "string") throw new Error(`core.layout.apply named no room card and work card: ${JSON.stringify(applied)}`);
    // 2. Each member tab, in the order of the group, moves into the room card and becomes a closed layer there, so its home is the room
    // card and the layers belong to the room (decision of 2026-12-09). The work card closes with its last tab, so the group shows the room
    // card alone (note 1). A refused member moves back to the work card, or beside the room card when the work card has closed.
    const layers: string[] = [];
    const kept: string[] = [];
    for (const member of members) {
      const tab = tabs.get(member.session);
      if (tab === undefined) throw new Error(`core.layout.apply named no tab of member ${member.title}`);
      await port.commands.execute("core.layout.move", { tab, card: room });
      try {
        await port.commands.execute("core.layer.place", { tab, shown: false });
        layers.push(tab);
      } catch (error) {
        options.report?.(`member ${member.title}: ${error instanceof Error ? error.message : String(error)}`);
        kept.push(tab);
        try {
          await port.commands.execute("core.layout.move", { tab, card: work });
        } catch {
          await port.commands.execute("core.layout.move", { tab, card: room, side: "right" });
        }
      }
    }
    return { state: "layers", group, layers, kept };
  } catch (error) {
    return { state: "error", reason: error instanceof Error ? error.message : String(error) };
  }
}

// The press of a member row in 레이어로 (note 2 `원할 때만 확인`): the layer of a member whose tab core.grid marks with `layer` true, which
// core F1980 lists among the tabs of its home card (one model), is shown with core.layer.show, and the tab of any other member is
// selected with core.layout.select. A core before F1980 names no `layer`, so every tab is selected there; the room needs no frame or
// shown state of core.layers for it.
export function isLayerTab(grid: unknown, tab: string): boolean {
  const cards = (grid as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards)) return false;
  return cards.some((card) => Array.isArray(card?.tabs) && card.tabs.some((entry: { tab?: unknown; layer?: unknown }) => entry?.tab === tab && entry.layer === true));
}

export async function showMemberTab(port: LayersPort, grid: unknown, tab: string): Promise<{ tab: string; layer: boolean }> {
  const layer = isLayerTab(grid, tab);
  await port.commands.execute(layer ? "core.layer.show" : "core.layout.select", { tab });
  return { tab, layer };
}
