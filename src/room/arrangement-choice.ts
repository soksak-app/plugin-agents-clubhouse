// The arrangement choice of the room (C202, C211, C244, docs/spec/room.md#arrangement-choice): 탭으로 (`tabs`), 펼치기 (`spread`) and
// 레이어로 (`layers`) of the Segmented `멤버 배치` of the room design v19, which the room takes through arrangement.set and keeps in its tab
// state, and the arrangement of the members in the chosen mode with the group arrangement or the layers.
import { roomGroupOf, type ArrangementState } from "./arrangement";
import { arrangeGroup, type GroupMember } from "./group-arrangement";
import { arrangeLayers, gridTabs } from "./layers-arrangement";

export type ArrangementMode = "tabs" | "spread" | "layers";

export const ARRANGEMENT_MODES: readonly ArrangementMode[] = ["tabs", "spread", "layers"];

// The mode of arrangement.set {mode}; another value is refused with the values that it takes.
export function arrangementModeOf(params: unknown): ArrangementMode {
  const mode = (params as { mode?: unknown } | null)?.mode;
  if (!ARRANGEMENT_MODES.includes(mode as ArrangementMode)) throw new Error(`arrangement.set mode must be tabs, spread or layers, got ${JSON.stringify(mode)}`);
  return mode as ArrangementMode;
}

type GridCard = { id?: unknown; tabs?: { tab?: unknown; layer?: unknown; params?: { session?: unknown } }[] };

export interface RoomArrangePort {
  commands: { execute(name: string, params: Record<string, unknown>): Promise<any> };
  // The current core.grid value.
  grid(): Promise<unknown>;
  report(where: string, text: string): void;
}

export interface RoomArrangeOptions {
  mode: ArrangementMode;
  roomTab: string;
  members: GroupMember[];
  // The owner tab of the group (F2140).
  owner: string;
  // The name of a new group card, groupCardName of the assigned group (C245).
  name: string;
}

// Arranges the members in the mode: 탭으로 and 펼치기 with arrangeGroup, 레이어로 with arrangeLayers, after moving the layers of the members
// back into the room card when the mode is not 레이어로.
export async function arrangeRoom(port: RoomArrangePort, options: RoomArrangeOptions): Promise<ArrangementState> {
  const { mode, roomTab, members, owner, name } = options;
  const failed = (reason: string): ArrangementState => {
    port.report("room arrangement", reason);
    return { state: "error", reason };
  };
  try {
    const grid = await port.grid();
    const cards = ((grid as { cards?: unknown } | null)?.cards ?? []) as GridCard[];
    const roomCard = Array.isArray(cards) ? cards.find((card) => (card.tabs ?? []).some((entry) => entry.tab === roomTab))?.id : undefined;
    if (typeof roomCard !== "string") throw new Error(`core.grid holds no card of the room tab ${roomTab}`);
    const kept = roomGroupOf(grid, roomTab);
    const group = kept?.group ?? null;
    if (mode === "layers") {
      const done = await arrangeLayers(port, { roomTab, roomCard, group, members, owner, name, grid, report: (text) => port.report("room arrangement", text) });
      return done.state === "error" ? failed(done.reason) : { state: "group" };
    }
    // The layers of the members, which 레이어로 made, become tabs of the room card again before the group takes its new tree, so the
    // plan reuses their tabs (docs/spec/room.md#arrangement-choice).
    const sessions = new Set(members.map((member) => member.session));
    for (const entry of gridTabs(grid)) {
      if (entry.layer === true && typeof entry.tab === "string" && sessions.has(entry.params?.session as string)) {
        await port.commands.execute("core.layout.move", { tab: entry.tab, card: roomCard });
      }
    }
    const done = await arrangeGroup(port, { mode, roomTab, roomCard, group, members, owner, name, keptName: kept?.name ?? null });
    if (done.state === "error") return failed(done.reason);
    return done.state === "tabs" ? { state: "tabs", reason: done.reason } : { state: "group" };
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error));
  }
}

// The members of the room with an open session, in the order of the group, as arrangement.set arranges them: a member whose session
// core.sessions does not list, or whose definition is gone, stays out.
export function openedMembers(
  members: readonly { id: string }[],
  sessions: ReadonlyMap<string, string>,
  definitions: readonly { id: string; plugin: string; name: string }[],
  open: ReadonlySet<string>,
): GroupMember[] {
  return members.flatMap((member) => {
    const session = sessions.get(member.id);
    const definition = definitions.find((entry) => entry.id === member.id);
    return session !== undefined && open.has(session) && definition !== undefined ? [{ plugin: definition.plugin, session, title: definition.name }] : [];
  });
}

export interface ArrangementCommandDeps {
  // The chosen mode, and its change, which the room keeps in the tab state.
  mode(): ArrangementMode;
  setMode(mode: ArrangementMode): void;
  // The members with an open session at the moment of the arrangement.
  opened(): GroupMember[];
  // Runs the arrangement after the summon or arrangement that runs, as the summon trigger does.
  run<T>(task: () => Promise<T>): Promise<T>;
  arrange(mode: ArrangementMode, members: GroupMember[]): Promise<ArrangementState>;
  status: { read(): ArrangementState; set(value: ArrangementState): void };
}

// The handler of arrangement.set (docs/spec/room.md#arrangement-choice).
export function arrangementCommand(deps: ArrangementCommandDeps): (params: unknown) => Promise<{ mode: ArrangementMode; state: ArrangementState["state"] }> {
  return async (params) => {
    const mode = arrangementModeOf(params);
    deps.setMode(mode);
    const value = await deps.run(async () => {
      const members = deps.opened();
      if (members.length === 0) return deps.status.read();
      const next = await deps.arrange(mode, members);
      deps.status.set(next);
      return next;
    });
    return { mode, state: value.state };
  };
}
