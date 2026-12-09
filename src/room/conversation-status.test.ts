// The conversation status of the room (docs/spec/room.md#conversation-status): the entries of the room record that the page shows,
// published at each change of the record.
import { describe, expect, it } from "vitest";
import manifest from "../../plugin.json";
import { createConversationStatus, waitLabel } from "./conversation-status";
import { createRoomRecord, type RecordLine } from "./room-record";

const NAME = "soksak-plugin-agents-clubhouse.conversation";

describe("conversation status", () => {
  it("is declared in plugin.json with the entries, the waits with their steps, and the delivery with the unreceived lines", () => {
    const status = manifest.exposes.status.find((entry) => entry.name === NAME);
    expect(status?.schema).toMatchObject({
      type: "object",
      properties: {
        entries: { type: "array", items: { required: ["record", "speaker", "text", "at", "elapsedMs", "index", "sections", "receivedBy"], properties: { record: { type: "integer" }, receivedBy: { type: "array", items: { type: "string" } } } } },
        total: { type: "integer" },
        waiting: { type: "array", items: { required: ["member", "session", "step", "program"], properties: { step: { enum: ["protocol", "turn", "answer"] } } } },
        delivery: { type: "array", items: { required: ["member", "name", "role", "session", "sent", "delivered", "length", "unreceived", "noReply"] } },
        questions: { type: "array", items: { required: ["member", "session", "rows", "choices"] } },
      },
      required: ["entries", "total", "waiting", "delivery", "questions"],
    });
  });

  it("carries the record entries with their times (docs/spec/room.md#timing) and publishes each change, also a withdrawn line", () => {
    const lines: RecordLine[] = [];
    const status = createConversationStatus(() => record.lines, () => [], () => [], () => [], () => [], () => [], () => record.total());
    const record = createRoomRecord(lines, {}, (speaker) => speaker, () => status.changed(), {}, () => 1000);
    const values: unknown[] = [];
    const stop = status.subscribe((value) => values.push(value));
    expect(status.read()).toEqual({ entries: [], total: 0, waiting: [], delivery: [], questions: [] });
    record.append("owner", "hello");
    record.append("reviewer", "hi");
    expect(status.read()).toEqual({ entries: [{ record: 0, speaker: "owner", text: "hello", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }, { record: 1, speaker: "reviewer", text: "hi", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }], total: 2, waiting: [], delivery: [], questions: [] });
    record.append("owner", "again");
    record.withdrawLast(2);
    expect(values).toEqual([
      { entries: [{ record: 0, speaker: "owner", text: "hello", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }], total: 1, waiting: [], delivery: [], questions: [] },
      { entries: [{ record: 0, speaker: "owner", text: "hello", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }, { record: 1, speaker: "reviewer", text: "hi", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }], total: 2, waiting: [], delivery: [], questions: [] },
      { entries: [{ record: 0, speaker: "owner", text: "hello", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }, { record: 1, speaker: "reviewer", text: "hi", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }, { record: 2, speaker: "owner", text: "again", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }], total: 3, waiting: [], delivery: [], questions: [] },
      { entries: [{ record: 0, speaker: "owner", text: "hello", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }, { record: 1, speaker: "reviewer", text: "hi", at: 1000, elapsedMs: null, index: null, sections: [], receivedBy: [] }], total: 3, waiting: [], delivery: [], questions: [] },
    ]);
    stop();
    record.append("owner", "after");
    expect(values).toHaveLength(4);
  });

  // C198 (docs/spec/room.md#conversation-status): each entry names the members that received it.
  it("carries the members that received each entry", () => {
    const lines = [{ speaker: "owner", text: "hello", at: null, elapsedMs: null, index: null }, { speaker: "a", text: "hi", at: null, elapsedMs: null, index: null }];
    const status = createConversationStatus(lines, () => [], () => [], () => [], () => [], () => [["a", "b"], ["b"]]);
    expect(status.read().entries.map((entry) => entry.receivedBy)).toEqual([["a", "b"], ["b"]]);
  });

  it("carries the delivery entries of the members (docs/spec/room.md#conversation-status)", () => {
    const entry = { member: "reviewer", name: "Claude", session: "s-1", sent: 1, delivered: 1, length: 2, unreceived: 1, noReply: null };
    const status = createConversationStatus([], () => [], () => [entry]);
    expect(status.read().delivery).toEqual([entry]);
  });

  it("gives copies, so a reader cannot change the record", () => {
    const lines = [{ speaker: "owner", text: "hello", at: null, elapsedMs: null, index: null }];
    const status = createConversationStatus(lines, () => [], () => []);
    const value = status.read() as { entries: { text: string }[] };
    value.entries[0].text = "changed";
    expect(lines[0].text).toBe("hello");
  });

  it("names each awaited member with its step and the program state of core.sessions, and publishes each begin, end and sessions value", () => {
    let sessions: unknown = [
      { session: "s-1", program: { state: "blocked" } },
      { session: "s-2", program: null },
    ];
    const status = createConversationStatus([], () => sessions, () => []);
    const values: unknown[] = [];
    status.subscribe((value) => values.push((value as { waiting: unknown }).waiting));
    const endFirst = status.waiting({ id: "reviewer", session: "s-1" }, "protocol");
    const endSecond = status.waiting({ id: "writer", session: "s-2" }, "answer");
    expect(status.read().waiting).toEqual([
      { member: "reviewer", session: "s-1", step: "protocol", program: "blocked" },
      { member: "writer", session: "s-2", step: "answer", program: null },
    ]);
    sessions = [{ session: "s-1", program: { state: "idle" } }];
    status.changed();
    expect(status.read().waiting).toEqual([
      { member: "reviewer", session: "s-1", step: "protocol", program: "idle" },
      { member: "writer", session: "s-2", step: "answer", program: "ended" },
    ]);
    endFirst();
    endFirst();
    endSecond();
    expect(status.read().waiting).toEqual([]);
    expect(values).toEqual([
      [{ member: "reviewer", session: "s-1", step: "protocol", program: "blocked" }],
      [
        { member: "reviewer", session: "s-1", step: "protocol", program: "blocked" },
        { member: "writer", session: "s-2", step: "answer", program: null },
      ],
      [
        { member: "reviewer", session: "s-1", step: "protocol", program: "idle" },
        { member: "writer", session: "s-2", step: "answer", program: "ended" },
      ],
      [{ member: "writer", session: "s-2", step: "answer", program: "ended" }],
      [],
    ]);
  });

  it("refuses a value of core.sessions that is not a list", () => {
    const status = createConversationStatus([], () => "x", () => []);
    expect(() => status.read()).toThrow("core.sessions is not a list");
    expect(() => status.waiting({ id: "reviewer", session: "s-1" }, "protocol")).toThrow("core.sessions is not a list");
  });
});

describe("waitLabel (docs/spec/room.md#conversation-status)", () => {
  it("shows an answer wait of an idle session as idle without answer, and every other wait by its step", () => {
    expect(waitLabel({ member: "a", session: "s", step: "answer", program: "idle" })).toBe("idle without answer");
    expect(waitLabel({ member: "a", session: "s", step: "answer", program: "working" })).toBe("answer");
    expect(waitLabel({ member: "a", session: "s", step: "protocol", program: "idle" })).toBe("protocol");
  });
});

describe("questions of the conversation status (docs/spec/room.md#questions)", () => {
  it("lists the question that the room read from the screen of each blocked member", () => {
    const questions = [{ member: "lead", session: "s-1", rows: [" Accessing workspace:", " ❯ No, exit"], choices: ["No, exit"] }];
    const status = createConversationStatus([], () => [], () => [], () => [], () => questions);
    expect(status.read().questions).toEqual(questions);
  });
});

// C249 (docs/spec/room.md#memory-status): a change of the record builds the value of the conversation once; every subscriber receives
// that value, and latest gives it again without a build.
describe("one build per change (C249)", () => {
  it("builds the value once per change and counts the builds", () => {
    const lines: RecordLine[] = [{ speaker: "owner", text: "one", at: null, elapsedMs: null, index: null }];
    const status = createConversationStatus(lines, () => [], () => []);
    const seen: unknown[] = [];
    for (let one = 0; one < 4; one += 1) status.subscribe((value) => seen.push(value));
    expect(status.reads()).toBe(0);
    status.changed();
    expect(status.reads()).toBe(1);
    expect(new Set(seen).size).toBe(1);
    expect(status.latest()).toBe(seen[0]);
    expect(status.reads()).toBe(1);
  });

  it("builds a value at the first latest when no change published one", () => {
    const status = createConversationStatus([], () => [], () => []);
    expect(status.latest().entries).toEqual([]);
    expect(status.reads()).toBe(1);
  });
});

// C252 (docs/spec/room.md#conversation-status): each entry carries its record index, and the value the number of record entries.
describe("the record indexes of the entries (C252)", () => {
  it("carries the record index of each kept entry and the total of the record, the withdrawn entries too", () => {
    const record = createRoomRecord([{ speaker: "owner", text: "one", at: null, elapsedMs: null, index: null }], {}, (speaker) => speaker, () => {});
    record.append("a", "two");
    record.append("owner", "three");
    record.withdrawLast(2);
    const status = createConversationStatus(() => record.lines, () => [], () => [], () => [], () => [], () => [], () => record.total());
    const value = status.read() as unknown as { entries: { record: number; text: string }[]; total: number };
    expect(value.entries.map((entry) => [entry.record, entry.text])).toEqual([[0, "one"], [1, "two"]]);
    expect(value.total).toBe(3);
  });
});
