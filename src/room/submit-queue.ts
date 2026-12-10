// The submit queue of the room (docs/spec/room.md#work-reports): one queue per member session, so the next line of a session is sent
// only after agents answered the previous one. Each line is built when it reaches the head of its queue, from the sent number that the
// previous accepted line left, and `accepted` raises the sent number after agents accepted it, so the lines of a session never overlap.
import type { SendInput } from "./session-channel";

export interface QueuedLine {
  text: string;
  // How agents types the line: agents.session.send by default, agents.session.sendnow for `sendnow` (agents A201).
  input?: SendInput;
  // The record index that the line delivers up to; the room follows a line with it until the agent takes it (docs/spec/room.md#delivery).
  count?: number;
  // Runs after agents accepted the send.
  accepted(): void;
}

export interface SubmitQueue {
  // Builds the line at the head of the queue of the session and sends it; resolves false when `build` gave no line, and rejects with
  // the refusal of agents or of the build.
  submit(session: string, build: () => QueuedLine | null | Promise<QueuedLine | null>): Promise<boolean>;
}

// `send` types a line into the session with the given input; `typed` runs with each accepted line that names its count, so the room
// follows it until the agent takes it.
export function createSubmitQueue(
  send: (session: string, input: SendInput, text: string) => Promise<void>,
  typed: (session: string, text: string, count: number) => void = () => {},
): SubmitQueue {
  const tails = new Map<string, Promise<unknown>>();
  return {
    submit(session, build) {
      const run = (tails.get(session) ?? Promise.resolve()).then(async () => {
        const line = await build();
        if (line === null) return false;
        await send(session, line.input ?? "send", line.text);
        line.accepted();
        if (line.count !== undefined) typed(session, line.text, line.count);
        return true;
      });
      tails.set(session, run.catch(() => undefined));
      return run;
    },
  };
}
