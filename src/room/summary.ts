// The summary of the room head (C229, docs/spec/room.md#header). The working Badge carries the time since the conversation started, in
// whole minutes, as the room design v19 shows `4명 작업 · 12분`. No event announces that a minute has passed, so the view runs one timer to
// the next change of the label, as the counter of a waiting member does (docs/spec/room.md#timing).
import type { StatusEntry } from "./conversation-status";

const MINUTE_MS = 60_000;
// The lines of the room that end a conversation: its settling, its stop and a failed relay (docs/spec/room.md#conversation).
const ENDED = /^(the conversation settled$|the conversation ended:|the relay failed:)/;

// The time of the first owner line after the end of the last conversation, or null while no conversation runs or when that line has no
// time, because the room took it before it recorded times.
export function conversationStart(entries: readonly StatusEntry[]): number | null {
  let first: StatusEntry | null = null;
  for (const entry of entries) {
    if (entry.speaker === "clubhouse" && ENDED.test(entry.text)) first = null;
    else if (entry.speaker === "owner" && first === null) first = entry;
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
