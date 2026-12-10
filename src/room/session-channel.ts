// The input side of a member session (C5, C206, docs/spec/room.md#isolation). The agents service starts and owns each member session
// (agents.session.start), and the room types into it only through agents: agents.session.send {session, text}, which core ends with
// the `steer` input of the session, or agents.session.sendnow {session, text}, which ends it with the `sendNow` input that the session
// declares; agents refuses CR and LF in both and passes the refusal of core through. The room reads the program state and the input of
// a session from its entry of core.sessions, where core gives `program` as {state} or null and `input` as {steer, sendNow?}.

export interface SessionCommandPort {
  commands: { execute(name: string, params: Record<string, unknown>): Promise<any> };
}

export type ProgramState = "idle" | "working" | "blocked";

const PROGRAM_STATES: readonly string[] = ["idle", "working", "blocked"];

function checkSession(session: string): void {
  if (typeof session !== "string" || session === "") throw new Error("session must be a non-empty text");
}

// How agents types a line into the session: `send` with the steer input, `sendnow` with the sendNow input (agents A201).
export type SendInput = "send" | "sendnow";

// Returns the function that sends a line to the session with agents.session.send, or with agents.session.sendnow for `sendnow`. A
// refusal of agents rejects with its text unchanged; nothing is sent for an invalid session or text.
export function sessionSend(port: SessionCommandPort, session: string, input: SendInput = "send"): (text: string) => Promise<void> {
  checkSession(session);
  const command = `agents.session.${input}`;
  return async (text: string) => {
    if (typeof text !== "string") throw new Error("send text must be a string");
    await port.commands.execute(command, { session, text });
  };
}

// Whether the session declares the sendNow input in a value of core.sessions, which lists `input` as {steer, sendNow?} with non-empty
// texts (core F1972). A session that the list does not hold and an input of another form are refused.
export function declaresSendNow(sessions: unknown, session: string): boolean {
  if (!Array.isArray(sessions)) throw new Error("core.sessions is not a list");
  const entry = sessions.find((item) => item?.session === session);
  if (entry === undefined) throw new Error(`session ${session} is not open`);
  const input = entry.input;
  const text = (value: unknown): boolean => typeof value === "string" && value !== "";
  if (input === null || typeof input !== "object" || !text(input.steer) || (input.sendNow !== undefined && !text(input.sendNow))) {
    throw new Error(`core.sessions input of ${session} is not {steer, sendNow?} with non-empty texts: ${JSON.stringify(input)}`);
  }
  return input.sendNow !== undefined;
}

// The sessions that a value of core.sessions lists, whatever their owner: the agents service owns the member sessions, so the room
// reattaches to a stored session while core.sessions lists it (docs/spec/room.md#restart).
export function listedSessionIds(sessions: unknown): Set<string> {
  if (!Array.isArray(sessions)) throw new Error("core.sessions is not a list");
  return new Set(sessions.map((entry) => entry?.session).filter((id): id is string => typeof id === "string" && id !== ""));
}

// The program state of session in a value of core.sessions, the list of open sessions. A session that the list does not hold is
// refused, and null means that the sidecar has reported no state yet.
export function sessionProgram(sessions: unknown, session: string): ProgramState | null {
  if (!Array.isArray(sessions)) throw new Error("core.sessions is not a list");
  const entry = sessions.find((item) => item?.session === session);
  if (entry === undefined) throw new Error(`session ${session} is not open`);
  if (entry.program === null || entry.program === undefined) return null;
  const state = entry.program?.state;
  if (typeof state !== "string" || !PROGRAM_STATES.includes(state)) {
    throw new Error(`program state ${String(state)} is not idle, working or blocked`);
  }
  return state as ProgramState;
}

// The tab that shows the session in a value of core.sessions (`shownBy`), or null when no tab shows it or the list does not hold it.
export function shownByOf(sessions: unknown, session: string): string | null {
  if (!Array.isArray(sessions)) throw new Error("core.sessions is not a list");
  const shown = sessions.find((entry) => entry?.session === session)?.shownBy;
  if (shown === undefined || shown === null) return null;
  if (typeof shown !== "string" || shown === "") throw new Error(`core.sessions shownBy of ${session} is not a tab identifier: ${JSON.stringify(shown)}`);
  return shown;
}
