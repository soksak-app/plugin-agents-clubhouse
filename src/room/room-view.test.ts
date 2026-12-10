// The view model of the room (src/room/room-view.ts): the member rows, the conversation rows, the waiting lines and the question
// boxes that the room shows, computed without the DOM, so the service of a spec surface draws them (C204, C227, C230, C252).
import { describe, expect, it } from "vitest";
import type { ConversationValue, StatusEntry } from "./conversation-status";
import { conversationRows, memberCards, questionRows, waitRows } from "./room-view";

let next = 0;
const entry = (speaker: string, text: string, more: Partial<StatusEntry> = {}): StatusEntry => ({
  record: next++,
  speaker,
  text,
  at: null,
  elapsedMs: null,
  index: null,
  sections: [],
  receivedBy: [],
  ...more,
});
const value = (more: Partial<ConversationValue> = {}): ConversationValue => {
  const entries = more.entries ?? [];
  // The record indexes of a value start at 0, as a record does.
  entries.forEach((one, at) => (one.record = at));
  return { total: entries.length, waiting: [], delivery: [], questions: [], ...more, entries };
};
const names: Record<string, string> = { a: "Alpha", b: "Beta Two" };
const memberName = (id: string): string => names[id] ?? id;

describe("memberCards", () => {
  it("gives each member its row of the member section with its state Dot and Badge: the problem of the check, the leader, the work", () => {
    const cards = memberCards(
      [{ id: "a", name: "Alpha", leader: true }, { id: "b", name: "Beta Two", leader: false }, { id: "c", name: "gamma", leader: false }],
      { open: (id) => id !== "c", waited: new Set(["a"]), asking: new Set(), problemOf: (id) => (id === "b" ? "folder /x does not exist" : null), progress: new Map(), finished: new Set(), shown: () => true },
      "en",
    );
    expect(cards.map((card) => [card.id, card.state, card.dot, card.badgeText, card.tone])).toEqual([
      ["a", "work", "work", "leader", "acc"],
      ["b", "idle", "wait", "failed", "err"],
      ["c", "none", "idle", null, "neutral"],
    ]);
    expect(cards[1]!.title).toBe("Beta Two · folder /x does not exist");
  });
});

describe("conversationRows", () => {
  it("draws the owner on the right by the owner name, a member on the left with its color and the mentions of its turn, and a room line; no divider (C227)", () => {
    const rows = conversationRows(
      value({ entries: [entry("owner", "build it"), entry("b", "plan", { elapsedMs: 12400, receivedBy: ["a"] }), entry("clubhouse", "settled")] }),
      ["a", "b"],
      memberName,
      "en",
    );
    expect(rows.map((row) => [row.kind, row.key])).toEqual([["bubble", "entry-0"], ["bubble", "entry-1"], ["system", "entry-2"]]);
    expect(rows[0]).toMatchObject({ owner: true, who: "owner", color: null, text: "build it", reads: [] });
    expect(rows[1]).toMatchObject({ owner: false, who: "Beta Two", color: 1, reads: [{ text: "read · Alpha" }] });
    expect(rows[2]).toMatchObject({ text: "settled", at: null });
    expect(conversationRows(value({ entries: [entry("owner", "go")] }), [], memberName, "ko")[0]).toMatchObject({ who: "방장" });
  });

  it("gives each line its start time for the host clock, and a bubble the finished time of its turn as text (C267)", () => {
    const rows = conversationRows(
      value({ entries: [entry("b", "plan", { at: 1000, elapsedMs: 12400 }), entry("clubhouse", "settled", { at: 2000 }), entry("owner", "go")] }),
      ["b"],
      memberName,
      "en",
    );
    expect(rows.map((row) => ("at" in row ? row.at : undefined))).toEqual([1000, 2000, null]);
    expect(rows.find((row) => row.kind === "bubble")).toMatchObject({ at: 1000, elapsed: "12.4 s" });
  });

  it("names the addressee of each section of an answer, and wraps the color of a member at six", () => {
    const order = ["m0", "m1", "m2", "m3", "m4", "m5", "a"];
    const rows = conversationRows(
      value({ entries: [entry("owner", "go"), entry("a", "x", { sections: [{ to: "all", text: "1" }, { to: "owner", text: "2" }, { to: "b", text: "3" }] })] }),
      order,
      memberName,
      "en",
    );
    const bubble = rows.find((row) => row.kind === "bubble" && !row.owner);
    // C204: each section is a paragraph of the body that starts with the mention of its addressee, no heading line above it.
    expect(bubble).toMatchObject({
      color: 0,
      blocks: [
        { block: "paragraph", runs: [{ text: "@all", mention: true }, { text: " 1" }] },
        { block: "paragraph", runs: [{ text: "@owner", mention: true }, { text: " 2" }] },
        { block: "paragraph", runs: [{ text: "@Beta Two", mention: true }, { text: " 3" }] },
      ],
    });
    expect(bubble).not.toHaveProperty("sections");
    expect(bubble).not.toHaveProperty("sectioned");
  });

  // C204 (docs/spec/room.md#conversation-view): the addressees of a bubble are mentions at the start of its body, a name with a space too.
  it("starts the body of a bubble with the mentions of its addressees, before a list item in a paragraph of their own (C204)", () => {
    const rows = conversationRows(
      value({ entries: [entry("owner", "go", { receivedBy: ["a", "b"] }), entry("b", "hi", { receivedBy: ["a"] }), entry("a", "done"), entry("a", "- one\n- two", { sections: [{ to: "b", text: "- one" }] })] }),
      ["a", "b"],
      memberName,
      "ko",
    );
    expect(rows[2]).toMatchObject({ blocks: [{ block: "paragraph", runs: [{ text: "@방장", mention: true }, { text: " " }, { text: "@Beta Two", mention: true }, { text: " done" }] }] });
    expect(rows[3]).toMatchObject({ blocks: [{ block: "paragraph", runs: [{ text: "@Beta Two", mention: true }] }, { block: "item", runs: [{ text: "one" }] }] });
  });

  // C198, C204 (docs/spec/room.md#conversation-view): the members that received a bubble are kit Chips, the first `읽음 · <name>` and one
  // Chip with the name of each further member, as the board `Room — 탭으로` draws `읽음 · design`, `develop`, `advisor`.
  it("names the members that received a bubble as Chips, the first with the read label (C204)", () => {
    const rows = conversationRows(value({ entries: [entry("owner", "go", { receivedBy: ["a", "b"] }), entry("clubhouse", "the conversation settled", { receivedBy: ["a", "b"] })] }), ["a", "b"], memberName, "ko");
    expect(rows[0]).toMatchObject({ reads: [{ text: "읽음 · Alpha" }, { text: "Beta Two" }] });
    expect(rows[0]).not.toHaveProperty("received");
    // A line of the room keeps the quiet line under it.
    expect(rows[1]).toMatchObject({ kind: "system", received: "Alpha, Beta Two 받음" });
  });

  it("draws the reports of a turn as one report bubble with its progress, and none while the setting hides them (C204, C240)", () => {
    const entries = [entry("owner", "go"), entry("a", "(report 1/4) parsed"), entry("a", "(report 2/4) built")];
    const [, report] = conversationRows(value({ entries }), ["a"], memberName, "en");
    expect(report).toMatchObject({ kind: "report", who: "Alpha", progress: "2/4", fraction: 0.5, open: true });
    expect(conversationRows(value({ entries }), ["a"], memberName, "en", { leader: null, reports: false }).map((row) => row.kind)).toEqual(["bubble"]);
  });

  it("gives each bubble and section the RichText blocks of its text, with mentions of the members (C266)", () => {
    const rows = conversationRows(value({ entries: [entry("a", "hi @b", { sections: [{ to: "b", text: "- @all" }] })] }), ["a", "b"], memberName, "en");
    expect(rows.find((row) => row.kind === "bubble")).toMatchObject({
      blocks: [{ block: "paragraph", runs: [{ text: "@Beta Two", mention: true }] }, { block: "item", runs: [{ text: "@all", mention: true }] }],
    });
  });
});

describe("waitRows and questionRows", () => {
  it("keys a wait by member, session and step and writes its label, and the counter after a middle dot", () => {
    const rows = waitRows(value({ waiting: [{ member: "a", session: "s1", step: "answer", program: "idle" }] }), memberName, "en");
    expect(rows).toEqual([{ key: "a/s1/answer", start: null, text: "waiting for Alpha: idle without answer, program idle" }]);
    expect(waitRows(value({ waiting: [{ member: "a", session: "s1", step: "turn", program: null }] }), memberName, "en", () => 5)[0].start).toBe(5);
  });

  it("gives a blocked member its question, its screen, its choices and the answer button", () => {
    const rows = questionRows(value({ questions: [{ member: "b", session: "s2", rows: ["Allow?", "> yes"], choices: ["yes", "no"] }] }), memberName, "en");
    expect(rows).toEqual([{
      key: "b/s2",
      member: "b",
      title: "The program of Beta Two asks a question and waits for its answer:",
      screen: "Allow?\n> yes",
      choices: ["yes", "no"],
      answer: "Answer in the Beta Two tab",
    }]);
  });
});
