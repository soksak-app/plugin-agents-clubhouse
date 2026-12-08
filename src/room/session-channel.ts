// The owner side of an owned session (C5, core docs/spec/plugins.md#owned-sessions). The room is the owner surface of its member
// sessions. It sends a line with core.session.send {session, text}, which core pastes and ends with the `steer` input of the session,
// or with core.session.sendnow {session, text}, which ends it with the `sendNow` input that the session declares; core refuses CR and
// LF in both (core F1972). It reads the program state and the input of a session from its entry of core.sessions, where core gives
// `program` as {state} or null and `input` as {steer, sendNow?}. The room names no plugin and no sidecar: the session identifier comes
// from the summon relation (C3).

export interface SessionCommandPort {
  commands: { execute(name: string, params: Record<string, unknown>): Promise<any> };
}

export type ProgramState = "idle" | "working" | "blocked";

const PROGRAM_STATES: readonly string[] = ["idle", "working", "blocked"];

function checkSession(session: string): void {
  if (typeof session !== "string" || session === "") throw new Error("session must be a non-empty text");
}

// How core types a line into the session: `send` with the steer input, `sendnow` with the sendNow input (core F1972).
export type SendInput = "send" | "sendnow";

// Returns the function that sends a line to the session with core.session.send, or with core.session.sendnow for `sendnow`. A refusal
// of core rejects with its text; nothing is sent for an invalid session or text.
export function sessionSend(port: SessionCommandPort, session: string, input: SendInput = "send"): (text: string) => Promise<void> {
  checkSession(session);
  const command = `core.session.${input}`;
  return async (text: string) => {
    if (typeof text !== "string") throw new Error("send text must be a string");
    const reply = await port.commands.execute(command, { session, text });
    if (reply === null || typeof reply !== "object") throw new Error(`${command} reply is not an object`);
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

// The sessions of a value of core.sessions whose owner is the surface; a room reattaches only to its own sessions after a restart.
export function ownedSessionIds(sessions: unknown, surface: string): Set<string> {
  if (!Array.isArray(sessions)) throw new Error("core.sessions is not a list");
  return new Set(sessions.filter((entry) => entry?.owner === surface).map((entry) => String(entry.session)));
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
