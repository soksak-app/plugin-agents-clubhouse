// The operations of the room as declared commands (C35, docs/spec/room.md#commands). The elements of the page are bound to these
// commands, so a click and a command call run the same path. Each command refuses an invalid parameter with an explicit error.
import { checkEntryText } from "./record-file";
import { moodText } from "./mood";

const P = "soksak-plugin-agents-clubhouse";

export interface OperationDeps {
  // The assigned group of the agents plugin, or null, and its change (docs/spec/room.md#group).
  group: () => string | null;
  setGroup: (group: string) => void;
  // Whether the agents plugin stores the group.
  groupDefined: (group: string) => Promise<boolean>;
  // Redraws the members after a change.
  changed: () => void;
  // Summons the members that have no open session.
  summon: () => void;
  // Shows the accepted text in the conversation and clears the input; returns the index of its entry in the conversation.
  accept: (text: string) => number;
  // Appends a line of the room, such as the resume line, and returns the index of its entry (C235).
  acceptRoom: (text: string) => number;
  // Whether the last conversation of the record ended with the stop of the owner (C235, stoppedLast of summary.ts).
  resumable: () => boolean;
  busy: (value: boolean) => void;
  // Relays the text; `stopped` tells whether the owner stopped the conversation of this relay (docs/spec/room.md#conversation), and the
  // relay calls `accepted` after each submit that core accepted. It resolves when the conversation ends.
  relay: (text: string, stopped: () => boolean, accepted: () => void) => Promise<unknown>;
  // Delivers an owner line that a send added during a relay (docs/spec/room.md#owner-follow-up).
  followUp: () => void;
  // Ends the waits of the relay for a blocked session and drops the waiting lines of its members, ends the waits of the lines typed before
  // a restart, and returns the number of sessions of such lines that it ended (docs/spec/room.md#commands).
  stopWaits: () => number;
  // Shows a refusal or a failed relay of message.send through the error display of the window (docs/spec/room.md#commands).
  failed: (reason: string) => void;
  // Tells that a relay ended without a failure, so the room withdraws the error of an earlier failed relay (C238).
  settled: () => void;
  // The setting mood of the room as message.send takes it, an empty text for none (C228, docs/spec/room.md#mood), for a send without a mood
  // in its params.
  mood: () => unknown;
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
    // conversation.stop ends the relay and its waiting lines and the waits of the lines typed before a restart; a second call changes nothing.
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
  async function sendMessage(params: any): Promise<{ entry: number }> {
    const raw = params?.text;
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text === "") throw new Error(`text must be a non-empty string, got ${JSON.stringify(raw)}`);
    // A mood of the params wins over the setting, so a caller can send one message with its own mood or none.
    const mood = params !== null && typeof params === "object" && Object.hasOwn(params, "mood") ? params.mood : deps.mood();
    const line = moodText(mood, text);
    // The entry holds at most ENTRY_SCALARS Unicode scalar values, refused before the room appends anything (C252).
    checkEntryText("message.send", line);
    return relayText(line);
  }
  // message.send answers with the entry of the owner line once core accepted a submit of the relay, or when the relay ends without one,
  // and the conversation goes on: the host records a command without a result 10 seconds after it was sent as an error (core
  // docs/spec/endpoint.md), so a caller reads the replies from the conversation status (C224, docs/spec/room.md#commands). A relay that
  // core accepted nothing of rejects the send; a later failure of the relay is reported through the error display.
  async function relayText(text: string, accept: (text: string) => number = deps.accept): Promise<{ entry: number }> {
    if (relaying) {
      // The running relay takes the owner line: a member with a waiting line receives it in its turn, and the members that the line names,
      // the leader and each member of the relay take a turn for it (docs/spec/room.md#owner-follow-up).
      const entry = deps.accept(text);
      deps.followUp();
      return { entry };
    }
    if (deps.group() === null) throw new Error("no group is assigned");
    relaying = true;
    stopped = false;
    deps.busy(true);
    return new Promise((resolve, reject) => {
      let answered = false;
      let entry = 0;
      const answer = (): void => {
        if (answered) return;
        answered = true;
        resolve({ entry });
      };
      void (async () => {
        try {
          entry = accept(text);
          await deps.relay(text, () => stopped, answer);
          relaying = false;
          deps.busy(false);
          answer();
          deps.settled();
        } catch (error) {
          relaying = false;
          deps.busy(false);
          if (!answered) {
            answered = true;
            reject(error);
            return;
          }
          deps.failed(error instanceof Error ? error.message : String(error));
        }
      })();
    });
  }
}
