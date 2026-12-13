// The view of the conversation (docs/spec/room.md#conversation-view): owner bubbles on the right, member bubbles on the left with a
// stable color by the order of the group, room lines as centered system lines, reports, claims and releases as notes under the bubble of their
// member, and sections as blocks of the bubble. No divider separates the turns (C227).
import { describe, expect, it } from "vitest";
import { conversationView as viewOfRecords, elapsedLabel, lineTime, nextLabelChange } from "./bubbles";
import { drawsItem, type ViewItem } from "./bubbles";
import type { StatusEntry } from "./conversation-status";

// The entries of a test stand at the record indexes of their places.
const conversationView = (entries: StatusEntry[], order: readonly string[]) =>
  viewOfRecords(entries.map((one, record) => ({ ...one, record })), order);

const entry = (speaker: string, text: string, elapsedMs: number | null = null, sections: StatusEntry["sections"] = [], receivedBy: string[] = []): StatusEntry => ({
  record: 0,
  speaker,
  text,
  at: 1000,
  elapsedMs,
  index: null,
  sections,
  receivedBy,
});

describe("conversationView", () => {
  it("draws owner bubbles on the right, member bubbles on the left with the color of their place in the group, and room lines as system lines", () => {
    const view = conversationView([entry("owner", "build it"), entry("b", "plan", 12400), entry("clubhouse", "the conversation settled")], ["a", "b"]);
    expect(view).toEqual([
      { kind: "bubble", index: 0, side: "right", speaker: "owner", color: null, text: "build it", sections: [], elapsedMs: null, notes: [], to: [] },
      { kind: "bubble", index: 1, side: "left", speaker: "b", color: 1, text: "plan", sections: [], elapsedMs: 12400, notes: [], to: [] },
      { kind: "system", text: "the conversation settled", index: 2 },
    ]);
  });

  it("draws the claims and releases of a turn as notes under the answer bubble of their member, and its report as a bubble of its own (C204)", () => {
    const view = conversationView([entry("owner", "go"), entry("a", "(claim) src/api.ts"), entry("a", "(report) I change the API"), entry("a", "done"), entry("a", "(release) src/api.ts")], ["a"]);
    expect(view.filter((item) => item.kind === "bubble").map((item) => item.kind === "bubble" && item.notes)).toEqual([
      [],
      [{ kind: "claim", text: "src/api.ts", index: 1 }, { kind: "release", text: "src/api.ts", index: 4 }],
    ]);
    expect(view.map((item) => item.kind)).toEqual(["bubble", "report", "bubble"]);
    expect(view.at(-1)).toMatchObject({ kind: "bubble", speaker: "a", text: "done", notes: [{ kind: "claim" }, { kind: "release", text: "src/api.ts" }] });
  });

  // C204 (docs/spec/room.md#conversation-view): the reports of one turn are one bubble at the place of the first, showing the last report
  // and its progress, addressed to the speakers of the lines that the member received in its turn; the record keeps each report.
  it("merges the reports of a turn into one report bubble addressed to the speakers of the lines of the turn", () => {
    const entries = [
      entry("owner", "build a game", null, [], ["a", "b"]),
      entry("b", "@a use the contract", null, [], ["a"]),
      entry("a", "(report 1/4) contract read"),
      entry("a", "(claim) game.js"),
      entry("a", "(report 2/4) order done, next damage"),
    ];
    const view = conversationView(entries, ["a", "b"]);
    expect(view.filter((item) => item.kind === "report")).toEqual([
      { kind: "report", index: 2, speaker: "a", color: 0, text: "order done, next damage", done: 2, total: 4, last: 4, previous: 2, to: ["owner", "b"], open: true },
    ]);
    expect(view.find((item) => item.kind === "notes")).toMatchObject({ speaker: "a", notes: [{ kind: "claim", text: "game.js" }] });
    const answered = conversationView([...entries, entry("a", "built", 3000), entry("owner", "next", null, [], ["a"]), entry("a", "(report) again")], ["a", "b"]);
    expect(answered.filter((item) => item.kind === "report").map((item) => item.kind === "report" && [item.text, item.open, item.previous, item.to])).toEqual([
      ["order done, next damage", false, 2, ["owner", "b"]],
      ["again", true, null, ["owner"]],
    ]);
  });

  // C204: an answer without sections is addressed to the speakers of the lines that its member received in its turn.
  it("addresses an answer without sections to the speakers of the lines of its turn", () => {
    const view = conversationView([entry("owner", "ping", null, [], ["a"]), entry("a", "pong", 10)], ["a"]);
    expect(view.at(-1)).toMatchObject({ kind: "bubble", text: "pong", to: ["owner"] });
  });

  // C122: a claim comes in the open turn before its answer, so until the answer arrives it shows at its place in the record, after the
  // owner line that started the turn, and not under the answer of an earlier turn above that line. C204: the report is a bubble of its own.
  it("draws the claims and reports of an open turn at their place in the record until its answer arrives", () => {
    const entries = [entry("owner", "first"), entry("a", "earlier answer", 900), entry("owner", "build a game"), entry("a", "(claim) game.js"), entry("a", "(report) I build it")];
    const view = conversationView(entries, ["a"]);
    expect(view.map((item) => item.kind)).toEqual(["bubble", "bubble", "bubble", "notes", "report"]);
    expect(view[1]).toMatchObject({ kind: "bubble", text: "earlier answer", notes: [] });
    expect(view[3]).toEqual({ kind: "notes", index: 3, speaker: "a", color: 0, notes: [{ kind: "claim", text: "game.js", index: 3 }] });
    const answered = conversationView([...entries, entry("a", "built", 3000)], ["a"]);
    expect(answered.map((item) => item.kind)).toEqual(["bubble", "bubble", "bubble", "report", "bubble"]);
    expect(answered.at(-1)).toMatchObject({ text: "built", notes: [{ kind: "claim" }] });
  });

  // C122: a release at the close of a turn follows its answer, so it goes under that answer and not under the answer of a later turn.
  it("puts a release under the last answer of its member when it comes", () => {
    const view = conversationView([entry("owner", "go"), entry("a", "done", 10), entry("a", "(release) x.js"), entry("owner", "next"), entry("a", "again", 10)], ["a"]);
    const bubbles = view.filter((item) => item.kind === "bubble");
    expect(bubbles.map((item) => item.kind === "bubble" && [item.text, item.notes.length])).toEqual([["go", 0], ["done", 1], ["next", 0], ["again", 0]]);
  });

  it("keeps the sections of an answer as the blocks of its bubble", () => {
    const sections = [{ to: "owner", text: "done" }, { to: "b", text: "yes" }];
    expect(conversationView([entry("a", "@owner: done\n@b: yes", 10, sections)], ["a", "b"])).toContainEqual(expect.objectContaining({ kind: "bubble", sections }));
  });

  // C227: the room design v19 has no round divider; the bubbles of the members follow each other, and a further turn of a member is its
  // next bubble.
  it("draws no divider between the turns of the members", () => {
    const view = conversationView([entry("owner", "go"), entry("a", "1"), entry("b", "2"), entry("a", "3"), entry("owner", "next"), entry("b", "4")], ["a", "b"]);
    expect(view.map((item) => item.kind)).toEqual(["bubble", "bubble", "bubble", "bubble", "bubble", "bubble"]);
    expect(view.map((item) => item.kind === "bubble" && item.text)).toEqual(["go", "1", "2", "3", "next", "4"]);
  });
});

describe("elapsedLabel", () => {
  it("shows seconds with one decimal", () => {
    expect(elapsedLabel(12400, "ko")).toBe("12.4초");
    expect(elapsedLabel(12400, "en")).toBe("12.4 s");
    expect(elapsedLabel(0, "ko")).toBe("0.0초");
  });
});

// The counter of a waiting member (docs/spec/room.md#timing): the view schedules one callback at the next change of the label, so the
// writes and the callbacks over a wait are as many as the label changes, not as many as the display frames.
describe("nextLabelChange", () => {
  it("schedules each callback at a change of the real elapsedLabel, once per change over a ten-minute wait", () => {
    const span = 10 * 60 * 1000;
    let changes = 0;
    for (let ms = 1; ms <= span; ms += 1) if (elapsedLabel(ms, "ko") !== elapsedLabel(ms - 1, "ko")) changes += 1;
    let callbacks = 0;
    let writes = 0;
    let shown = elapsedLabel(0, "ko");
    for (let ms = 0; ms < span; ) {
      const delay = nextLabelChange(ms);
      expect(delay).toBeGreaterThan(0);
      ms += delay;
      if (ms > span) break;
      callbacks += 1;
      const label = elapsedLabel(ms, "ko");
      expect(elapsedLabel(ms - 1, "ko")).not.toBe(label);
      if (label !== shown) {
        writes += 1;
        shown = label;
      }
    }
    expect(callbacks).toBe(changes);
    expect(writes).toBe(changes);
  });
});

// C199 (docs/spec/room.md#timing): each bubble and each line of the room shows the time of its line in the local time of the window.
describe("lineTime", () => {
  // Local times, so the labels do not depend on the time zone of the run.
  const now = new Date(2026, 11, 8, 17, 30).getTime();

  it("shows HH:mm for a line of today", () => {
    expect(lineTime(new Date(2026, 11, 8, 9, 5).getTime(), now, "en")).toBe("09:05");
    expect(lineTime(new Date(2026, 11, 8, 0, 0).getTime(), now, "ko")).toBe("00:00");
  });

  it("shows the date in the form of the page language and HH:mm for an older line, with the year only for another year", () => {
    expect(lineTime(new Date(2026, 11, 7, 23, 59).getTime(), now, "en")).toBe("Dec 7 23:59");
    expect(lineTime(new Date(2026, 11, 7, 23, 59).getTime(), now, "ko")).toBe("12월 7일 23:59");
    expect(lineTime(new Date(2025, 0, 2, 8, 0).getTime(), now, "en")).toBe("Jan 2, 2025 08:00");
    expect(lineTime(new Date(2025, 0, 2, 8, 0).getTime(), now, "ko")).toBe("2025년 1월 2일 08:00");
  });

  it("shows nothing for a line kept from before the room recorded times", () => {
    expect(lineTime(null, now, "en")).toBeNull();
  });
});

// C240: the room setting `진행 보고 보이기` (reports) hides the report bubbles and keeps every other item.
describe("drawsItem (C240)", () => {
  const report: ViewItem = { kind: "report", index: 0, speaker: "a", color: 0, text: "t", done: 1, total: 2, last: 0, previous: null, to: [], open: true };
  const system: ViewItem = { kind: "system", index: 1, text: "the conversation settled" };
  it("draws a report only while the setting shows reports, and any other item always", () => {
    expect(drawsItem(report, true)).toBe(true);
    expect(drawsItem(report, false)).toBe(false);
    expect(drawsItem(system, false)).toBe(true);
  });
});

// C241: a member bubble with a section `@owner?:` waits for the owner's answer until the owner's next line.
describe("conversationView awaitsOwner (C241)", () => {
  const asks = [{ to: "owner", text: "범위를 정해 주세요", asks: true as const }];
  it("marks a member bubble that asks the owner until a later owner line, and no other bubble", () => {
    const open = conversationView([entry("owner", "go"), entry("a", "@owner?: 범위를 정해 주세요", 10, asks), entry("b", "@owner: done", 10, [{ to: "owner", text: "done" }])], ["a", "b"]);
    expect(open.map((item) => (item.kind === "bubble" ? item.awaitsOwner === true : null))).toEqual([false, true, false]);
    const answered = conversationView([entry("owner", "go"), entry("a", "@owner?: 범위를 정해 주세요", 10, asks), entry("owner", "전투만")], ["a"]);
    expect(answered.map((item) => (item.kind === "bubble" ? item.awaitsOwner === true : null))).toEqual([false, false, false]);
  });
});

// C252 (docs/spec/room.md#record-file): the view keys each item by the record index of its entry, so an item keeps its index when the
// kept page drops its oldest entry and when a withdrawn entry leaves a gap.
describe("the record indexes of the view (C252)", () => {
  it("gives each item the record index of its entry", () => {
    const items = viewOfRecords([{ ...entry("owner", "go"), record: 7 }, { ...entry("clubhouse", "the conversation settled"), record: 9 }], ["a"]);
    expect(items.map((item) => item.index)).toEqual([7, 9]);
  });
});
