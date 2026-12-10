// The view model of the room (src/room/room-view.ts): the member cards, the conversation rows, the waiting lines and the question
// boxes that the room shows, computed without the DOM, so the page and the service of a spec surface draw the same rows.
import { describe, expect, it } from "vitest";
import type { ConversationValue, StatusEntry } from "./conversation-status";
import { conversationRows, memberCards, questionRows, waitRows } from "./room-view";

const entry = (speaker: string, text: string, more: Partial<StatusEntry> = {}): StatusEntry => ({
  speaker,
  text,
  at: null,
  elapsedMs: null,
  index: null,
  sections: [],
  receivedBy: [],
  ...more,
});
const value = (more: Partial<ConversationValue> = {}): ConversationValue => ({ entries: [], waiting: [], delivery: [], questions: [], ...more });
const names: Record<string, string> = { a: "Alpha", b: "Beta Two" };
const memberName = (id: string): string => names[id] ?? id;

describe("memberCards", () => {
  it("gives each member its name with the star of the leader, its initials, its state and the problem of the last check", () => {
    const cards = memberCards(
      [{ id: "a", name: "Alpha", leader: true }, { id: "b", name: "Beta Two", leader: false }, { id: "c", name: "gamma", leader: false }],
      (id) => id !== "c",
      new Set(["a"]),
      (id) => (id === "b" ? "folder /x does not exist" : null),
      "en",
    );
    expect(cards).toEqual([
      { id: "a", name: "⭐ Alpha", initials: "AL", state: "answering", stateText: "answering", problem: false, dot: "work", tone: "acc" },
      { id: "b", name: "Beta Two", initials: "BT", state: "idle", stateText: "folder /x does not exist", problem: true, dot: "wait", tone: "warn" },
      { id: "c", name: "gamma", initials: "GA", state: "none", stateText: "no session", problem: false, dot: "idle", tone: "neutral" },
    ]);
  });
});

describe("conversationRows", () => {
  it("draws the owner on the right as You, a member on the left with its color, a round divider and a room line", () => {
    const rows = conversationRows(
      value({ entries: [entry("owner", "build it"), entry("b", "plan", { elapsedMs: 12400, receivedBy: ["a"] }), entry("clubhouse", "settled")] }),
      ["a", "b"],
      memberName,
      "en",
    );
    expect(rows.map((row) => [row.kind, row.key])).toEqual([["bubble", "entry-0"], ["divider", "round-1"], ["bubble", "entry-1"], ["system", "entry-2"]]);
    expect(rows[0]).toMatchObject({ owner: true, who: "You", color: null, text: "build it", received: null });
    expect(rows[1]).toMatchObject({ text: "round 1", index: null });
    expect(rows[2]).toMatchObject({ owner: false, who: "Beta Two", color: 1, received: "received by Alpha" });
    expect(rows[3]).toMatchObject({ text: "settled", at: null });
    expect(conversationRows(value({ entries: [entry("owner", "go")] }), [], memberName, "ko")[0]).toMatchObject({ who: "나" });
  });

  it("gives each line its start time for the host clock, and a bubble the finished time of its turn as text (C267)", () => {
    const rows = conversationRows(
      value({ entries: [entry("b", "plan", { at: 1000, elapsedMs: 12400 }), entry("clubhouse", "settled", { at: 2000 }), entry("owner", "go")] }),
      ["b"],
      memberName,
      "en",
    );
    expect(rows.filter((row) => row.kind !== "divider").map((row) => ("at" in row ? row.at : undefined))).toEqual([1000, 2000, null]);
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
    expect(bubble).toMatchObject({ color: 0, sections: [{ to: "@all", text: "1" }, { to: "@owner", text: "2" }, { to: "@Beta Two", text: "3" }] });
  });

  it("gives each bubble and section the RichText blocks of its text, with mentions of the members (C266)", () => {
    const rows = conversationRows(value({ entries: [entry("a", "hi @b", { sections: [{ to: "b", text: "- @all" }] })] }), ["a", "b"], memberName, "en");
    expect(rows.find((row) => row.kind === "bubble")).toMatchObject({
      blocks: [{ block: "paragraph", runs: [{ text: "hi " }, { text: "@b", mention: true }] }],
      sections: [{ to: "@Beta Two", text: "- @all", blocks: [{ block: "item", runs: [{ text: "@all", mention: true }] }] }],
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
