// The service of the room spec surfaces (core docs/spec/plugin-ui.md#messages): it subscribes with ui.on, keeps one room per mounted
// surface, reads its tab state with tab.state.read {surface}, and sends ui.state at the mount and ui.patch after each change. The
// view of a room comes from the view model (src/room/room-view.ts) and the messages from src/room/room-ui.ts; nothing here touches
// the DOM, so a test drives it through its ports.

import { t, tp } from "../i18n";
import { MOODS } from "./mood";
import { parseRoomState, serializedRoomState, type RoomState } from "./room-state";
import { conversationRows, memberCards, questionRows, waitRows } from "./room-view";
import type { RoomMember } from "./members";
import { roomUiLists, uiPatch, uiState, type RoomUiView } from "./room-ui";
import type { ConversationValue, StatusEntry } from "./conversation-status";

type Lang = "en" | "ko";

/** The calls and events of the service: a view call, and the view events of the ui.on subscription. */
export interface ServicePorts {
  request(name: string, params: unknown): Promise<unknown>;
  on(event: "ui.mounted" | "ui.unmounted" | "ui.rows", listener: (data: Record<string, unknown>) => void): void;
  report(where: string, text: string): void;
}

/** One mounted room: its tab state, the view that core holds and the revision of that view. */
interface Room {
  surface: string;
  state: RoomState;
  view: RoomUiView;
  revision: number;
  members: RoomMember[];
  value: ConversationValue;
  busy: boolean;
  mood: string;
}

// The tab state of a room that has none yet.
const EMPTY: RoomState = { group: null, folded: false, conversation: [], sessions: [], protocolSessions: [], addressed: {}, delivered: {}, sent: {}, turns: [], worktrees: {}, conversations: {} };

/** The service of the rooms of the plugin in a window, in the language `lang`. */
export function createRoomService(ports: ServicePorts, lang: Lang, now: () => number = Date.now) {
  const rooms = new Map<string, Room>();
  const memberName = (room: Room) => (id: string): string => room.members.find((entry) => entry.id === id)?.name ?? id;

  const viewOf = (room: Room): RoomUiView => ({
    state: {
      header: {
        title: "",
        transport: t("transportUnavailable", lang),
        folded: room.state.folded,
        unfolded: !room.state.folded,
        foldLabel: t(room.state.folded ? "unfoldButton" : "foldButton", lang),
        group: room.state.group,
        groups: [],
      },
      composer: {
        hint: t("placeholder", lang),
        disabled: room.busy,
        busy: room.busy,
        stopEnabled: false,
        mood: room.mood,
        moods: [{ value: "", label: t("moodNone", lang) }, ...MOODS.map((one) => ({ value: one.id, label: one.emoji }))],
        sendLabel: t("sendBtn", lang),
        stopLabel: t("stopBtn", lang),
      },
      follow: { unseen: 0, label: tp("unseen", lang, { count: "0" }) },
      mention: { open: false },
    },
    lists: roomUiLists({
      members: memberCards(room.members, () => false, new Set(), () => null, lang),
      conversation: conversationRows(room.value, room.members.map((entry) => entry.id), memberName(room), now(), lang),
      waiting: waitRows(room.value, memberName(room), lang),
      questions: questionRows(room.value, memberName(room), lang),
      mentions: room.members.map((entry) => entry.name),
    }),
  });

  const entriesOf = (state: RoomState): StatusEntry[] =>
    state.conversation.map((line) => ({ ...line, sections: [], receivedBy: [] }));

  /** Sends the change of `room` as ui.patch; a patch that core does not take is answered with the whole ui.state. */
  async function publish(room: Room): Promise<void> {
    room.value = { ...room.value, entries: entriesOf(room.state) };
    const next = viewOf(room);
    const patch = uiPatch(room.surface, room.revision, room.view, next);
    if (patch === null) return;
    const reply = (await ports.request("ui.patch", patch)) as { outcome: string; current: number } | null;
    if (reply?.outcome === "applied") {
      room.view = next;
      room.revision = patch.revision;
      return;
    }
    room.revision = Math.max(room.revision, reply?.current ?? room.revision) + 1;
    room.view = next;
    await ports.request("ui.state", uiState(room.surface, room.revision, next));
  }

  async function mounted(data: Record<string, unknown>): Promise<void> {
    const surface = String(data.surface);
    const saved = parseRoomState(await ports.request("tab.state.read", { surface })) ?? EMPTY;
    const room: Room = { surface, state: saved, view: null as unknown as RoomUiView, revision: Number(data.revision ?? 0) + 1, members: [], value: { entries: entriesOf(saved), waiting: [], delivery: [], questions: [] }, busy: false, mood: "" };
    room.view = viewOf(room);
    rooms.set(surface, room);
    await ports.request("ui.state", uiState(surface, room.revision, room.view));
  }

  const failed = (where: string) => (error: unknown) => ports.report(where, String((error as Error)?.message ?? error));

  return {
    /** Subscribes to the mounts of the room surfaces of the window. */
    async start(): Promise<void> {
      ports.on("ui.mounted", (data) => void mounted(data).catch(failed("ui.mounted")));
      ports.on("ui.unmounted", (data) => rooms.delete(String(data.surface)));
      await ports.request("ui.on", {});
    },
    /** The owner sends `text` in the room of `surface`: the line joins the conversation, the tab state is written and the view patched. */
    async send(surface: string, text: string): Promise<void> {
      const room = rooms.get(surface);
      if (room === undefined) throw new Error(`ui ${surface}: not a mounted room`);
      if (text.trim() === "") return;
      room.state = { ...room.state, conversation: [...room.state.conversation, { speaker: "owner", text, at: now(), elapsedMs: null, index: null }] };
      room.mood = "";
      await ports.request("tab.state.write", { surface, state: JSON.parse(serializedRoomState(room.state)) });
      await publish(room);
    },
    /** Folds or unfolds the member grid of the room of `surface`. */
    async fold(surface: string, folded: boolean): Promise<void> {
      const room = rooms.get(surface);
      if (room === undefined) throw new Error(`ui ${surface}: not a mounted room`);
      room.state = { ...room.state, folded };
      await ports.request("tab.state.write", { surface, state: JSON.parse(serializedRoomState(room.state)) });
      await publish(room);
    },
    /** The surfaces that the service serves. */
    surfaces: (): string[] => [...rooms.keys()],
  };
}
