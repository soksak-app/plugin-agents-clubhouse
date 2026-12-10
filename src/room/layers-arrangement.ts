// 레이어로 (C211, docs/spec/room.md#layers) of the room design v19 (board `Room — 레이어로`, Layers.dc.html, notes 1 and 2): every member
// terminal becomes a closed layer of core F1980 (`core.layer.*`, core branch feat/layers-F1979). A member without a tab opens directly
// as a layer without a home (`core.layout.open {plugin, params, presentation: "layer", shown: false}`, F1980-10), and a member tab that a
// card shows becomes a layer in place, so no member tab passes through the room card; the apply of the room card alone then closes the
// other cards of the group, whose layers stay without a home (F1980-10), and the group shows the room card alone (note 1). The room calls
// this module through arrangeRoom (src/room/arrangement-choice.ts) for the arrangement 레이어로.
import { SIDEBAR_SHOW, groupTree, type GroupMember } from "./group-arrangement";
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
  owner: string;
  // The current core.grid value, whose cards and member `layers` name the member tabs that exist.
  grid: unknown;
  // The name of a new group card, groupCardName of the assigned group (C245); Room without it.
  name?: string;
  // Reports a member that stays a tab, through the error display of the room.
  report?: (text: string) => void;
}

export type LayersState =
  | { state: "layers"; group: string; layers: string[]; kept: string[] }
  | { state: "error"; reason: string };

type GridTab = { tab?: unknown; layer?: unknown; params?: { session?: unknown } };

// The tabs of core.grid, of its cards and of its member `layers` (the layers without a home of F1980-10).
export function gridTabs(grid: unknown): GridTab[] {
  const value = grid as { cards?: unknown; layers?: unknown } | null;
  const cards = Array.isArray(value?.cards) ? (value.cards as { tabs?: unknown }[]) : [];
  const tabs = cards.flatMap((card) => (Array.isArray(card?.tabs) ? (card.tabs as GridTab[]) : []));
  return Array.isArray(value?.layers) ? [...tabs, ...(value.layers as GridTab[])] : tabs;
}

export async function arrangeLayers(port: LayersPort, options: ArrangeLayersOptions): Promise<LayersState> {
  const { roomTab, roomCard, members, owner } = options;
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
  try {
    if (typeof owner !== "string" || owner === "") throw new Error("owner must be a tab identifier");
    const existing = new Map<string, GridTab>();
    for (const entry of gridTabs(options.grid)) {
      if (typeof entry?.tab === "string" && typeof entry.params?.session === "string") existing.set(entry.params.session, entry);
    }
    // 1. Each member in the order of the group becomes a closed layer: a layer stays, a shown tab is placed where it is, and a member
    // without a tab opens as a layer without a home. A refused member stays a tab of the work card.
    const layers: string[] = [];
    const refused: GroupMember[] = [];
    for (const member of members) {
      const entry = existing.get(member.session);
      try {
        if (entry?.layer === true) layers.push(entry.tab as string);
        else if (entry !== undefined) {
          await port.commands.execute("core.layer.place", { tab: entry.tab, shown: false });
          layers.push(entry.tab as string);
        } else {
          const opened = await port.commands.execute("core.layout.open", { plugin: member.plugin, params: { session: member.session, title: member.title }, presentation: "layer", shown: false });
          if (typeof opened?.tab !== "string") throw new Error(`core.layout.open named no tab: ${JSON.stringify(opened)}`);
          layers.push(opened.tab);
        }
      } catch (error) {
        options.report?.(`member ${member.title}: ${message(error)}`);
        refused.push(member);
      }
    }
    // 2. The group that the room owns holds the room card alone, or beside the work card of the refused members.
    const tree = refused.length === 0 ? { tabs: [{ tab: roomTab }] } : groupTree({ mode: "tabs", roomTab, members: refused, weight: 1 });
    const applied = await port.commands.execute("core.layout.apply", { group: options.group ?? { name: options.name ?? DEFAULT_GROUP_NAME, card: roomCard }, tree, owner });
    const group = applied?.group;
    if (typeof group !== "string") throw new Error(`core.layout.apply named no group card: ${JSON.stringify(applied)}`);
    // The member section stays on the room card in 레이어로, as the board draws it, so the room shows the right sidebar of the room card,
    // the first card of the applied tree, that a 펼치기 hid (C244, core F2013).
    const card = applied?.cards?.[0]?.card;
    if (typeof card !== "string") throw new Error(`core.layout.apply named no room card: ${JSON.stringify(applied)}`);
    await port.commands.execute(SIDEBAR_SHOW, { card, side: "right", shown: true });
    const kept: string[] = [];
    for (const card of applied?.cards ?? []) {
      for (const entry of card?.tabs ?? []) {
        if (typeof entry?.tab === "string" && refused.some((member) => member.session === entry?.params?.session)) kept.push(entry.tab);
      }
    }
    return { state: "layers", group, layers, kept };
  } catch (error) {
    return { state: "error", reason: message(error) };
  }
}

// The press of a member row in 레이어로 (note 2 `원할 때만 확인`): the layer of a member whose tab core.grid marks with `layer` true, which
// core F1980 lists among the tabs of its home card (one model), is shown with core.layer.show, and the tab of any other member is
// selected with core.layout.select. A core before F1980 names no `layer`, so every tab is selected there; the room needs no frame or
// shown state of core.layers for it.
export function isLayerTab(grid: unknown, tab: string): boolean {
  return gridTabs(grid).some((entry) => entry?.tab === tab && entry.layer === true);
}

export async function showMemberTab(port: LayersPort, grid: unknown, tab: string): Promise<{ tab: string; layer: boolean }> {
  const layer = isLayerTab(grid, tab);
  await port.commands.execute(layer ? "core.layer.show" : "core.layout.select", { tab });
  return { tab, layer };
}
