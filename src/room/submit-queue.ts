// The submit queue of the room (docs/spec/room.md#work-reports): one queue per member session, so the next submit of a session is sent
// only after core answered the previous one. Each line is built when it reaches the head of its queue, from the sent number that the
// previous accepted submit left, and `accepted` raises the sent number after core accepted it, so the lines of a session never overlap.
import { sessionSend, type SendInput, type SessionCommandPort } from "./session-channel";

export interface QueuedLine {
  text: string;
  // How core types the line: core.session.send by default, core.session.sendnow for `sendnow` (core F1972).
  input?: SendInput;
  // The position of the addressed list of the session that the line delivers up to; the room follows a line with it until the agent takes
  // it (docs/spec/room.md#delivery).
  count?: number;
  // Runs after core accepted the submit.
  accepted(): void;
}

export interface SubmitQueue {
  // Builds the line at the head of the queue of the session and submits it; resolves false when `build` gave no line, and rejects with
  // the refusal of core or of the build.
  submit(session: string, build: () => QueuedLine | null): Promise<boolean>;
}

// `typed` runs with each accepted line that names its count, so the room follows it until the agent takes it.
export function createSubmitQueue(port: SessionCommandPort, typed: (session: string, text: string, count: number) => void = () => {}): SubmitQueue {
  const tails = new Map<string, Promise<unknown>>();
  return {
    submit(session, build) {
      const run = (tails.get(session) ?? Promise.resolve()).then(async () => {
        const line = build();
        if (line === null) return false;
        await sessionSend(port, session, line.input)(line.text);
        line.accepted();
        if (line.count !== undefined) typed(session, line.text, line.count);
        return true;
      });
      tails.set(session, run.catch(() => undefined));
      return run;
    },
  };
}
