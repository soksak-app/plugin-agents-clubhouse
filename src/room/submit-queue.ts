// The submit queue of the room (docs/spec/room.md#work-reports): one queue per member session, so each session's messages are ordered.
// Each line is built at the queue head from the sent position left by the previous accepted line.
import type { SendInput } from "./session-channel";

export interface QueuedLine {
  text: string;
  // How the agents service sends a line: `send` uses steer, `sendnow` uses sendNow.
  input?: SendInput;
  // Runs after agents accepted the send.
  accepted(): void;
}

export interface SubmitQueue {
  // Builds the line at the head of the queue of the session and submits it; resolves false when `build` gave no line, and rejects with
  // the refusal of core or of the build.
  submit(session: string, build: () => QueuedLine | null): Promise<boolean>;
}

export function createSubmitQueue(send: (session: string, input: SendInput, text: string) => Promise<void>): SubmitQueue {
  const tails = new Map<string, Promise<unknown>>();
  return {
    submit(session, build) {
      const run = (tails.get(session) ?? Promise.resolve()).then(async () => {
        const line = build();
        if (line === null) return false;
        await send(session, line.input ?? "send", line.text);
        line.accepted();
        return true;
      });
      tails.set(session, run.catch(() => undefined));
      return run;
    },
  };
}
