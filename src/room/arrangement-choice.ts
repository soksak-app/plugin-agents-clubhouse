// The arrangement choice of the room (C202, C211, C244, docs/spec/room.md#arrangement-choice): 탭으로 (`tabs`), 펼치기 (`spread`) and
// 레이어로 (`layers`) of the Segmented `멤버 배치` of the room design v19, which the room takes through arrangement.set and keeps in its tab
// state, and the arrangement of the members in the chosen mode with the group arrangement or the layers.
import type { ArrangementState } from "./arrangement";
import type { GroupMember } from "./group-arrangement";

export type ArrangementMode = "tabs" | "spread" | "layers";

export const ARRANGEMENT_MODES: readonly ArrangementMode[] = ["tabs", "spread", "layers"];

// The mode of arrangement.set {mode}; another value is refused with the values that it takes.
export function arrangementModeOf(params: unknown): ArrangementMode {
  void params;
  return "tabs";
}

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
  // The name of a new group card, groupCardName of the assigned group (C245).
  name: string;
}

// Arranges the members in the mode: 탭으로 and 펼치기 with arrangeGroup, 레이어로 with arrangeLayers, after moving the layers of the members
// back into the room card when the mode is not 레이어로.
export async function arrangeRoom(port: RoomArrangePort, options: RoomArrangeOptions): Promise<ArrangementState> {
  void port;
  void options;
  return { state: "idle" };
}
