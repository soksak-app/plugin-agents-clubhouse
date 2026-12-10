// The record file of the room (C252, docs/spec/room.md#record-file): its lines, the checkpoints that read one page of it, and the move of
// a state written before C252.
import { describe, expect, it } from "vitest";
import {
  checkEntryText,
  cutReply,
  drawnText,
  ENTRY_SCALARS,
  LINE_BYTES,
  movedRecord,
  nextCheckpoints,
  readLines,
  readRanges,
  READ_BYTES,
  recordLine,
  scalarCount,
  type Checkpoint,
  type FileEntry,
} from "./record-file";

const entry = (speaker: string, text: string, at: number | null = 1700000000000): FileEntry => ({ speaker, text, at, elapsedMs: null, index: null });

describe("record file lines", () => {
  it("writes each entry and each withdrawal as one JSON object and a line break", () => {
    expect(recordLine(entry("owner", "첫 줄\n둘째 줄"))).toBe('{"speaker":"owner","text":"첫 줄\\n둘째 줄","at":1700000000000,"elapsedMs":null,"index":null}\n');
    expect(recordLine({ withdrawn: 3 })).toBe('{"withdrawn":3}\n');
  });

  it("reads the entries with their record indexes and leaves the withdrawn entries to the reader", () => {
    const text = [entry("owner", "a"), entry("m1", "b"), { withdrawn: 6 }, entry("owner", "c")].map(recordLine).join("");
    expect(readLines(text, 5, 9)).toEqual({
      entries: [
        { record: 5, entry: entry("owner", "a") },
        { record: 6, entry: entry("m1", "b") },
        { record: 7, entry: entry("owner", "c") },
      ],
      withdrawn: [6],
      next: 8,
    });
  });

  it("refuses a line of another form and a withdrawal of no earlier entry with the line number", () => {
    expect(() => readLines('{"speaker":"owner"}\n', 0, 4)).toThrow("room record: line 4: ");
    expect(() => readLines("not json\n", 0, 1)).toThrow("room record: line 1: ");
    expect(() => readLines(recordLine(entry("owner", "a")) + recordLine({ withdrawn: 1 }), 0, 1)).toThrow("room record: line 2: ");
  });
});

describe("checkpoints", () => {
  it("stand at each record index that is a multiple of 150 and at a line that would end more than 1048576 bytes after the previous one", () => {
    let checkpoints: Checkpoint[] = nextCheckpoints([], 0, 0, 100);
    expect(checkpoints).toEqual([{ index: 0, offset: 0 }]);
    checkpoints = nextCheckpoints(checkpoints, 1, 100, 200);
    expect(checkpoints).toEqual([{ index: 0, offset: 0 }]);
    checkpoints = nextCheckpoints(checkpoints, 150, 15000, 15100);
    expect(checkpoints.at(-1)).toEqual({ index: 150, offset: 15000 });
    // The line ends exactly READ_BYTES after the checkpoint: the range still fits one read.
    checkpoints = nextCheckpoints(checkpoints, 151, 15100, 15000 + READ_BYTES);
    expect(checkpoints.at(-1)).toEqual({ index: 150, offset: 15000 });
    checkpoints = nextCheckpoints(checkpoints, 152, 15000 + READ_BYTES, 15000 + READ_BYTES + 1);
    expect(checkpoints.at(-1)).toEqual({ index: 152, offset: 15000 + READ_BYTES });
  });

  it("read a page from the checkpoint at or before its first entry to the checkpoint after its last or the end of the file", () => {
    const checkpoints = [
      { index: 0, offset: 0 },
      { index: 150, offset: 30000 },
      { index: 300, offset: 60000 },
      { index: 450, offset: 90000 },
    ];
    expect(readRanges(checkpoints, 100000, 160, 300)).toEqual([{ from: 30000, to: 60000 }]);
    expect(readRanges(checkpoints, 100000, 400, 500)).toEqual([{ from: 60000, to: 100000 }]);
  });

  it("split a range over the bound of a read at checkpoints", () => {
    const checkpoints = [
      { index: 0, offset: 0 },
      { index: 100, offset: 600000 },
      { index: 150, offset: 1000000 },
      { index: 200, offset: 1600000 },
    ];
    const ranges = readRanges(checkpoints, 2000000, 0, 300);
    expect(ranges).toEqual([
      { from: 0, to: 1000000 },
      { from: 1000000, to: 2000000 },
    ]);
    expect(ranges.every((range) => range.to - range.from <= READ_BYTES)).toBe(true);
  });
});

describe("the size of an entry", () => {
  const bytes = (text: string): number => new TextEncoder().encode(text).length;

  it("bounds the line of the largest entry within one read", () => {
    expect(LINE_BYTES).toBe(601024);
    expect(LINE_BYTES).toBeLessThanOrEqual(READ_BYTES);
    const largest: FileEntry = { speaker: "r".repeat(64), text: "\u0001".repeat(ENTRY_SCALARS), at: 9999999999999999, elapsedMs: 9999999999999999, index: null };
    expect(bytes(recordLine(largest))).toBeLessThanOrEqual(LINE_BYTES);
    expect(bytes(recordLine({ ...largest, text: "😀".repeat(ENTRY_SCALARS) }))).toBeLessThanOrEqual(LINE_BYTES);
  });

  it("counts Unicode scalar values", () => {
    expect(scalarCount("a😀가")).toBe(3);
  });

  it("refuses a text over 100000 Unicode scalar values with the limit", () => {
    expect(() => checkEntryText("message.send", "a".repeat(ENTRY_SCALARS))).not.toThrow();
    expect(() => checkEntryText("message.send", "😀".repeat(ENTRY_SCALARS))).not.toThrow();
    expect(() => checkEntryText("message.send", "a".repeat(ENTRY_SCALARS + 1))).toThrow(
      "message.send: the text holds 100001 Unicode scalar values, over the limit of 100000",
    );
    expect(() => checkEntryText("report", "😀".repeat(ENTRY_SCALARS + 1))).toThrow(
      "report: the text holds 100001 Unicode scalar values, over the limit of 100000",
    );
  });

  it("keeps the first 100000 Unicode scalar values of a longer reply and says where the whole reply is", () => {
    expect(cutReply("m1", "a".repeat(ENTRY_SCALARS))).toBeNull();
    const cut = cutReply("m1", "a" + "😀".repeat(ENTRY_SCALARS + 4));
    expect(cut?.text).toBe("a" + "😀".repeat(ENTRY_SCALARS - 1));
    expect(cut?.note).toBe("the reply of m1 holds 100005 Unicode scalar values; the record keeps the first 100000, and the whole reply is in the tab of m1");
  });

  it("draws the line of a cut reply in the language of the view", () => {
    const note = "the reply of m1 holds 100005 Unicode scalar values; the record keeps the first 100000, and the whole reply is in the tab of m1";
    expect(drawnText(note, "ko")).toBe("m1의 답은 100005자라 앞의 100000자만 남겼습니다. 전문은 m1 탭에 있습니다");
    expect(drawnText(note, "en")).toBe(note);
    expect(drawnText("hello", "ko")).toBe("hello");
  });
});

describe("the move of a state written before C252", () => {
  it("appends the stored entries and turns each position of an addressed list into a record index", () => {
    const conversation = [entry("owner", "a"), entry("m1", "b"), entry("owner", "c"), entry("m2", "d")];
    const moved = movedRecord({
      conversation,
      // A list since C220 holds every line; a list of a state written before C220 holds the lines addressed to its session.
      addressed: { s1: [0, 1, 2, 3], s2: [0, 2, 3] },
      sent: { s1: 4, s2: 1 },
      delivered: { s1: 2, s2: 1 },
    });
    expect(moved.text).toBe(conversation.map(recordLine).join(""));
    expect(moved.record).toEqual({ name: "room.jsonl", length: 4, size: new TextEncoder().encode(moved.text).length, checkpoints: [{ index: 0, offset: 0 }] });
    expect(moved.sent).toEqual({ s1: 4, s2: 2 });
    expect(moved.delivered).toEqual({ s1: 2, s2: 2 });
  });
});
