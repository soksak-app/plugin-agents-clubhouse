// The summary of the room head (C229, docs/spec/room.md#header): the working Badge carries the time since the conversation started, in
// whole minutes, as the room design v19 shows `4명 작업 · 12분`; the view writes it again only at the next change of its label.
import { describe, expect, it } from "vitest";
import { conversationStart, minutesLabel, nextMinuteChange } from "./summary";
import type { StatusEntry } from "./conversation-status";

const line = (speaker: string, text: string, at: number | null): StatusEntry => ({ speaker, text, at, elapsedMs: null, index: null, sections: [], receivedBy: [] });

describe("conversationStart", () => {
  it("is the time of the first owner line after the end of the last conversation", () => {
    const entries = [
      line("owner", "first", 1000),
      line("a", "done", 2000),
      line("clubhouse", "the conversation settled", 3000),
      line("owner", "second", 4000),
      line("a", "working", 5000),
      line("owner", "also this", 6000),
    ];
    expect(conversationStart(entries)).toBe(4000);
    expect(conversationStart(entries.slice(0, 2))).toBe(1000);
  });

  it("is null after a conversation ended, before any owner line and for an owner line without a time", () => {
    expect(conversationStart([line("owner", "go", 1000), line("clubhouse", "the conversation settled", 2000)])).toBeNull();
    expect(conversationStart([line("owner", "go", 1000), line("clubhouse", "the conversation ended: the owner stopped it", 2000)])).toBeNull();
    expect(conversationStart([line("owner", "go", 1000), line("clubhouse", "the relay failed: member a: turn failed", 2000)])).toBeNull();
    expect(conversationStart([line("clubhouse", "lead starts a new session", 1000)])).toBeNull();
    expect(conversationStart([line("owner", "old", null), line("owner", "new", 5000)])).toBeNull();
    expect(conversationStart([])).toBeNull();
  });

  it("keeps the start across other lines of the room", () => {
    expect(conversationStart([line("owner", "go", 1000), line("clubhouse", "the memory index has 201 lines", 1500), line("a", "ok", 2000)])).toBe(1000);
  });
});

describe("minutesLabel", () => {
  it("shows the whole minutes", () => {
    expect(minutesLabel(0, "ko")).toBe("0분");
    expect(minutesLabel(59_999, "ko")).toBe("0분");
    expect(minutesLabel(12 * 60_000 + 30_000, "ko")).toBe("12분");
    expect(minutesLabel(125 * 60_000, "en")).toBe("125 min");
  });
});

describe("nextMinuteChange", () => {
  it("is the time to the next change of the label, always positive", () => {
    expect(nextMinuteChange(0)).toBe(60_000);
    expect(nextMinuteChange(59_999)).toBe(1);
    expect(nextMinuteChange(60_000)).toBe(60_000);
    expect(nextMinuteChange(90_500)).toBe(29_500);
    for (const ms of [0, 1, 59_999, 60_000, 61_234]) expect(minutesLabel(ms + nextMinuteChange(ms), "en")).not.toBe(minutesLabel(ms, "en"));
    // A start after the clock of the view, such as after a change of the clock, shows 0 and waits until the start.
    expect(minutesLabel(-5000, "ko")).toBe("0분");
    expect(nextMinuteChange(-5000)).toBe(65_000);
  });
});
