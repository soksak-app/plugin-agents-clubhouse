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
  // Appends a line of the room, the resume line (C235).
  acceptRoom: (text: string) => void;
  // Whether the last conversation ended with the stop of the owner (stoppedLast of the record).
  resumable: () => boolean;
  busy: (value: boolean) => void;
  // Relays the text; `stopped` tells whether the owner stopped the conversation of this relay (docs/spec/room.md#conversation).
  relay: (text: string, stopped: () => boolean) => Promise<{ id: string; text: string }[]>;
  // Delivers an owner line that a send added during a relay (docs/spec/room.md#owner-follow-up).
  followUp: () => void;
  // Ends the turns that wait for a blocked session or an answer, and the waits of the tokens kept from before a restart, and returns the
  // number of kept tokens that it closed (docs/spec/room.md#commands).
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

// The room line of conversation.resume (C235, docs/spec/room.md#resume): it reaches the leader, which receives every line, with each line
// that the leader has not been sent, and starts the relay again from that turn.
export const RESUME_LINE = "the owner resumed the conversation: go on from where it stopped";
// The lines of the room that end a conversation: its settling, its stop and a failed relay (docs/spec/room.md#conversation).
const ENDED = /^(the conversation settled$|the conversation ended:|the relay failed:)/;
const STOPPED = "the conversation ended: the owner stopped it";

/** Whether the last line that ends a conversation is the stop of the owner and no conversation started after it (C235). */
export function stoppedLast(entries: readonly { speaker: string; text: string }[]): boolean {
  let stopped = false;
  for (const entry of entries) {
    if (entry.speaker === "clubhouse" && ENDED.test(entry.text)) stopped = entry.text === STOPPED;
    else if (entry.speaker === "owner" || (entry.speaker === "clubhouse" && entry.text === RESUME_LINE)) stopped = false;
  }
  return stopped;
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
    // conversation.stop ends the relay and its waiting turns and the waits of the kept tokens; a second call changes nothing.
    [`${P}.conversation.stop`]: async () => {
      const waits = deps.stopWaits();
      if (!relaying && waits === 0) throw new Error("the room is relaying no message");
      if (relaying) stopped = true;
      return { stopped: true };
    },
    // conversation.resume continues a conversation that the owner stopped, by the resume line (C235); a stop ends it as it ends a message.
    [`${P}.conversation.resume`]: async () => {
      try {
        if (relaying) throw new Error("the room relays a message; stop it before a resume");
        if (deps.group() === null) throw new Error("no group is assigned");
        if (!deps.resumable()) throw new Error("the last conversation was not stopped");
        return await relayText(RESUME_LINE, deps.acceptRoom);
      } catch (error) {
        deps.failed(error instanceof Error ? error.message : String(error));
        throw error;
      }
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
  async function relayText(text: string, accept: (text: string) => void = deps.accept): Promise<{ answers: { id: string; text: string }[] }> {
    if (relaying) {
      // The running relay takes the owner line: a working member receives it injected, an idle member in its next turn (docs/spec/room.md#owner-follow-up).
      deps.accept(text);
      deps.followUp();
      return { answers: [] };
    }
    if (deps.group() === null) throw new Error("no group is assigned");
    relaying = true;
    stopped = false;
    deps.busy(true);
    try {
      accept(text);
      return { answers: await deps.relay(text, () => stopped) };
    } finally {
      relaying = false;
      deps.busy(false);
    }
  }
}
