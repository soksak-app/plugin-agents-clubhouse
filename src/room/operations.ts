// The operations of the room as declared commands (C35, docs/spec/room.md#commands). The elements of the page are bound to these
// commands, so a click and a command call run the same path. Each command refuses an invalid parameter with an explicit error.
import { moodText } from "./mood";

const P = "soksak-plugin-agents-clubhouse";

export interface OperationDeps {
  // The assigned group of the agents plugin, or null, and its change (docs/spec/room.md#group).
  group: () => string | null;
  setGroup: (group: string) => void;
  // Whether the agents plugin stores the group.
  groupDefined: (group: string) => Promise<boolean>;
  // Whether the member grid of the header is folded, and its change (docs/spec/room.md#header).
  folded: () => boolean;
  setFolded: (folded: boolean) => void;
  // Redraws the members after a change.
  changed: () => void;
  // Summons the members that have no open session.
  summon: () => void;
  // Shows the accepted text in the conversation and clears the input.
  accept: (text: string) => void;
  busy: (value: boolean) => void;
  // Relays the text; `stopped` tells whether the owner stopped the conversation of this relay (docs/spec/room.md#conversation).
  relay: (text: string, stopped: () => boolean) => Promise<{ id: string; text: string }[]>;
  // Delivers an owner line that a send added during a relay (docs/spec/room.md#owner-follow-up).
  followUp: () => void;
  // Ends the waits of the relay for a blocked session and drops the waiting lines of its members, ends the waits of the lines typed before
  // a restart, and returns the number of sessions of such lines that it ended (docs/spec/room.md#commands).
  stopWaits: () => number;
  // Shows a refusal or a failed relay of message.send through the error display of the window (docs/spec/room.md#commands).
  failed: (reason: string) => void;
}

// The errors that message.send showed through the error display before it rejected with them (C159): a binding of the send button
// shows only a rejection that is not among them, such as a refusal of the registry before message.send ran.
const shown = new WeakSet<object>();

// shownByRoom tells whether message.send showed error before it rejected with it.
export function shownByRoom(error: unknown): boolean {
  return typeof error === "object" && error !== null && shown.has(error);
}

export function createRoomOperations(deps: OperationDeps): Record<string, (params: any) => Promise<any>> {
  let relaying = false;
  // Whether conversation.stop ended the conversation of the current relay.
  let stopped = false;
  return {
    // group.set assigns a group of the agents plugin to the room and summons its members; the assigned group changes nothing
    // (docs/spec/room.md#commands).
    [`${P}.group.set`]: async (params) => {
      const group = params?.group;
      if (typeof group !== "string" || group === "") throw new Error(`group must be a group identifier, got ${JSON.stringify(group)}`);
      if (deps.group() === group) return { group };
      if (!(await deps.groupDefined(group))) throw new Error(`group ${group} is not defined`);
      deps.setGroup(group);
      deps.changed();
      deps.summon();
      return { group };
    },
    [`${P}.members.fold`]: async (params) => {
      const folded = params?.folded;
      if (typeof folded !== "boolean") throw new Error(`folded must be true or false, got ${JSON.stringify(folded)}`);
      if (deps.folded() !== folded) {
        deps.setFolded(folded);
        deps.changed();
      }
      return { folded };
    },
    // conversation.stop ends the relay and its waiting lines and the waits of the lines typed before a restart; a second call changes nothing.
    [`${P}.conversation.stop`]: async () => {
      const waits = deps.stopWaits();
      if (!relaying && waits === 0) throw new Error("the room is relaying no message");
      if (relaying) stopped = true;
      return { stopped: true };
    },
    // message.send reports each refusal and failure itself, so a command call that no element started shows it in the room too.
    [`${P}.message.send`]: async (params) => {
      try {
        return await sendMessage(params);
      } catch (error) {
        deps.failed(error instanceof Error ? error.message : String(error));
        if (typeof error === "object" && error !== null) shown.add(error);
        throw error;
      }
    },
  };
  async function sendMessage(params: any): Promise<{ answers: { id: string; text: string }[] }> {
    const raw = params?.text;
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text === "") throw new Error(`text must be a non-empty string, got ${JSON.stringify(raw)}`);
    return relayText(moodText(params?.mood, text));
  }
  async function relayText(text: string): Promise<{ answers: { id: string; text: string }[] }> {
    if (relaying) {
      // The running relay takes the owner line: a member with a waiting line receives it in its turn, and the members that the line names,
      // the leader and each member of the relay take a turn for it (docs/spec/room.md#owner-follow-up).
      deps.accept(text);
      deps.followUp();
      return { answers: [] };
    }
    if (deps.group() === null) throw new Error("no group is assigned");
    relaying = true;
    stopped = false;
    deps.busy(true);
    try {
      deps.accept(text);
      return { answers: await deps.relay(text, () => stopped) };
    } finally {
      relaying = false;
      deps.busy(false);
    }
  }
}
