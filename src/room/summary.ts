// The summary of the room head (C229, docs/spec/room.md#header). The working Badge carries the time since the conversation started, in
// whole minutes, as the room design v19 shows `4명 작업 · 12분`. No event announces that a minute has passed, so the view runs one timer to
// the next change of the label, as the counter of a waiting member does (docs/spec/room.md#timing).
import type { StatusEntry } from "./conversation-status";

const MINUTE_MS = 60_000;
// The lines of the room that end a conversation: its settling, its wait for the owner, its stop and a failed relay
// (docs/spec/room.md#conversation).
const ENDED = /^(the conversation settled$|the conversation waits for the owner to answer |the conversation ended:|the relay failed:)/;
const STOPPED = "the conversation ended: the owner stopped it";
// The resume line of conversation.resume (RESUME_LINE of operations.ts), which starts a conversation as an owner line does (C235).
const RESUMED = "the owner resumed the conversation: go on from where it stopped";

// The time of the first owner line after the end of the last conversation, or null while no conversation runs or when that line has no
// time, because the room took it before it recorded times.
export function conversationStart(entries: readonly StatusEntry[]): number | null {
  let first: StatusEntry | null = null;
  for (const entry of entries) {
    if (entry.speaker === "clubhouse" && ENDED.test(entry.text)) first = null;
    else if (first === null && (entry.speaker === "owner" || (entry.speaker === "clubhouse" && entry.text === RESUMED))) first = entry;
  }
  return first?.at ?? null;
}

// The whole minutes of ms, 0 for a time before the start.
export function minutesLabel(ms: number, lang: "en" | "ko"): string {
  const minutes = Math.floor(Math.max(ms, 0) / MINUTE_MS);
  return lang === "ko" ? `${minutes}분` : `${minutes} min`;
}

// The milliseconds from ms to the next change of minutesLabel, always positive.
export function nextMinuteChange(ms: number): number {
  if (ms < 0) return MINUTE_MS - ms;
  return MINUTE_MS - (ms % MINUTE_MS);
}

// Whether the last line that ends a conversation is the stop of the owner and no conversation started after it, so conversation.resume
// can continue it (C235, docs/spec/room.md#resume).
export function stoppedLast(entries: readonly StatusEntry[]): boolean {
  let stopped = false;
  for (const entry of entries) {
    if (entry.speaker === "clubhouse" && ENDED.test(entry.text)) stopped = entry.text === STOPPED;
    else if (entry.speaker === "owner" || (entry.speaker === "clubhouse" && entry.text === RESUMED)) stopped = false;
  }
  return stopped;
}
