// The record file of the room through the tab file calls of core (C252, docs/spec/room.md#record-file): the tab file, the open of the
// record at start with the move and the catch-up, and the reads of a range of record indexes.
import { describe, expect, it } from "vitest";
import { recordLine, READ_BYTES, type FileEntry, type FileLine } from "./record-file";
import { memoryTabFile, openRecord, readEntries, viewTabFile, type TabFile } from "./record-store";

const entry = (speaker: string, text: string): FileEntry => ({ speaker, text, at: 1700000000000, elapsedMs: null, index: null });
const fileOf = (lines: FileLine[]): string => lines.map(recordLine).join("");
const bytes = (text: string): number => new TextEncoder().encode(text).length;
// The entries 0 to n - 1, spoken in turn by the owner, a and b.
const spoken = (n: number): FileEntry[] => Array.from({ length: n }, (_, index) => entry(["owner", "a", "b"][index % 3], `line ${index}`));
const empty = { conversation: [], addressed: {}, sent: {}, delivered: {} };

describe("the tab file", () => {
  it("answers the byte offsets of UTF-8 and the bytes of a range, as core does", async () => {
    const file = memoryTabFile();
    expect(await file.append("가a\n")).toEqual({ offset: 0, size: 5 });
    expect(await file.append("b\n")).toEqual({ offset: 5, size: 7 });
    expect(await file.read(5, 7)).toEqual({ text: "b\n", size: 7 });
    expect(await file.read(0, 0)).toEqual({ text: "", size: 7 });
    expect(file.text()).toBe("가a\nb\n");
  });

  it("refuses a range outside the file, longer than a read or cutting a character, with the texts of core", async () => {
    const file = memoryTabFile("가\n");
    await expect(file.read(0, 9)).rejects.toThrow("data file room.jsonl: range 0 to 9 is outside 0 to 4");
    await expect(file.read(0, 1)).rejects.toThrow("data file room.jsonl: bytes 0 to 1 are not UTF-8");
    const long = memoryTabFile("x".repeat(READ_BYTES + 2));
    await expect(long.read(0, READ_BYTES + 1)).rejects.toThrow(`data file room.jsonl: range 0 to ${READ_BYTES + 1} is longer than 1048576 bytes`);
    await file.remove();
    expect(await file.read(0, 0)).toEqual({ text: "", size: 0 });
  });

  it("sends the view calls of the tab file room.jsonl with tab true and checks their answers", async () => {
    const calls: [string, unknown][] = [];
    const answers: Record<string, unknown> = {
      "runtime.dataFile.append": { offset: 0, size: 4 },
      "runtime.dataFile.read": { text: "ab\n", size: 4 },
      "runtime.dataFile.remove": null,
    };
    const file = viewTabFile(async (method, params) => {
      calls.push([method, params]);
      return answers[method];
    });
    expect(await file.append("abc\n")).toEqual({ offset: 0, size: 4 });
    expect(await file.read(1, 4)).toEqual({ text: "ab\n", size: 4 });
    await file.remove();
    expect(calls).toEqual([
      ["runtime.dataFile.append", { name: "room.jsonl", text: "abc\n", tab: true }],
      ["runtime.dataFile.read", { name: "room.jsonl", from: 1, to: 4, tab: true }],
      ["runtime.dataFile.remove", { name: "room.jsonl", tab: true }],
    ]);
    answers["runtime.dataFile.append"] = { offset: "0" };
    await expect(file.append("x\n")).rejects.toThrow('runtime.dataFile.append answered {"offset":"0"}');
  });
});

describe("the open of the record", () => {
  it("opens an empty record for a tab without a state and an empty file", async () => {
    const opened = await openRecord(memoryTabFile(), null);
    expect(opened).toEqual({
      state: { name: "room.jsonl", length: 0, size: 0, checkpoints: [], counts: { size: 0, by: {} }, sentCounts: {} },
      page: [],
      withdrawn: [],
      sent: {},
      delivered: {},
      write: false,
    });
  });

  it("moves a state written before C252: removes the file, appends the entries in one append and turns the positions into record indexes", async () => {
    const appends: string[] = [];
    const file = memoryTabFile("left from a move that stopped\n");
    const watched: TabFile = { ...file, append: async (text) => (appends.push(text), file.append(text)) };
    const conversation = [entry("owner", "hi"), entry("a", "hello"), entry("b", "hey")];
    const opened = await openRecord(watched, { conversation, addressed: { "s-a": [1, 2], "s-b": [0, 1, 2] }, sent: { "s-a": 1, "s-b": 3 }, delivered: { "s-a": 0, "s-b": 2 } });
    const text = fileOf(conversation);
    expect(appends).toEqual([text]);
    expect(file.text()).toBe(text);
    expect(opened.state).toMatchObject({ name: "room.jsonl", length: 3, size: bytes(text), checkpoints: [{ index: 0, offset: 0 }] });
    expect(opened.sent).toEqual({ "s-a": 2, "s-b": 3 });
    expect(opened.delivered).toEqual({ "s-a": 1, "s-b": 2 });
    expect(opened.page.map((one) => one.record)).toEqual([0, 1, 2]);
    expect(opened.state.counts).toEqual({ size: 3, by: { owner: 1, a: 1, b: 1 } });
    expect(opened.state.sentCounts).toEqual({ "s-a": { size: 2, by: { owner: 1, a: 1 } }, "s-b": { size: 3, by: { owner: 1, a: 1, b: 1 } } });
    expect(opened.write).toBe(true);
  });

  it("takes the whole lines after the stored size, whose state write did not happen", async () => {
    const first = fileOf([entry("owner", "hi"), entry("a", "hello")]);
    const file = memoryTabFile(first + fileOf([entry("b", "late")]));
    const opened = await openRecord(file, { ...empty, record: { name: "room.jsonl", length: 2, size: bytes(first), checkpoints: [{ index: 0, offset: 0 }], counts: { size: 2, by: { owner: 1, a: 1 } }, sentCounts: {} } });
    expect(opened.state).toEqual({ name: "room.jsonl", length: 3, size: bytes(file.text()), checkpoints: [{ index: 0, offset: 0 }], counts: { size: 3, by: { owner: 1, a: 1, b: 1 } }, sentCounts: {} });
    expect(opened.page.map((one) => one.entry.text)).toEqual(["hi", "hello", "late"]);
    expect(opened.write).toBe(true);
  });

  it("refuses a file smaller than the stored size and leaves the file as it is", async () => {
    const file = memoryTabFile(fileOf([entry("owner", "hi")]));
    const size = bytes(file.text());
    await expect(openRecord(file, { ...empty, record: { name: "room.jsonl", length: 2, size: size + 10, checkpoints: [{ index: 0, offset: 0 }], counts: { size: 2, by: { owner: 2 } }, sentCounts: {} } }))
      .rejects.toThrow(`room record: room.jsonl has ${size} bytes, the state counts ${size + 10}`);
    expect(bytes(file.text())).toBe(size);
  });

  // Decision of 2026-12-09: the open reads no part of the file in proportion to its size. The state keeps the counts of the record and
  // of the part before each sent index, so the open reads only the lines after the stored size and the newest page.
  it("reads only the lines after the stored size and the newest page, and takes the counts from the state", async () => {
    const lines: FileLine[] = [];
    spoken(990).forEach((one, index) => {
      lines.push(one);
      if (index === 960) lines.push({ withdrawn: 960 });
    });
    const file = memoryTabFile(fileOf(lines));
    const stored = (await openRecord(file, null)).state;
    expect(stored.checkpoints.map((point) => point.index)).toEqual([0, 150, 300, 450, 600, 750, 900]);
    expect(stored.counts).toEqual({ size: 989, by: { owner: 329, a: 330, b: 330 } });
    await file.append(fileOf(spoken(1000).slice(990)));
    const reads: [number, number][] = [];
    const watched: TabFile = { ...file, read: async (from, to) => (reads.push([from, to]), file.read(from, to)) };
    const sentCounts = { "s-a": { size: 950, by: { owner: 317, a: 317, b: 316 } } };
    const opened = await openRecord(watched, { ...empty, record: { ...stored, sentCounts }, sent: { "s-a": 950 }, delivered: { "s-a": 940 } });
    const page = stored.checkpoints.find((point) => point.index === 600)!.offset;
    expect(reads.filter(([from, to]) => from !== to).every(([from]) => from >= page)).toBe(true);
    expect(reads).toContainEqual([stored.size, bytes(file.text())]);
    expect(opened.page.map((one) => one.record)).toEqual(Array.from({ length: 300 }, (_, at) => 700 + at));
    expect(opened.withdrawn).toEqual([960]);
    // 960 is spoken by the owner (960 % 3 = 0) and withdrawn.
    expect(opened.state).toMatchObject({ length: 1000, counts: { size: 999, by: { owner: 333, a: 333, b: 333 } }, sentCounts });
    expect(opened.sent).toEqual({ "s-a": 950 });
    expect(opened.delivered).toEqual({ "s-a": 940 });
    expect(opened.write).toBe(true);
  });

  // Decision of 2026-12-09: the open is idempotent. It takes the lines after the stored size and writes none of them again.
  it("opens the same file and state twice to the same record and appends nothing", async () => {
    const first = fileOf([entry("owner", "hi"), entry("a", "hello")]);
    const file = memoryTabFile(first + fileOf([entry("b", "late")]));
    const appends: string[] = [];
    const watched: TabFile = { ...file, append: async (text) => (appends.push(text), file.append(text)) };
    const stored = { ...empty, record: { name: "room.jsonl", length: 2, size: bytes(first), checkpoints: [{ index: 0, offset: 0 }], counts: { size: 2, by: { owner: 1, a: 1 } }, sentCounts: {} } };
    const once = await openRecord(watched, stored);
    const twice = await openRecord(watched, stored);
    expect(twice).toEqual(once);
    expect(appends).toEqual([]);
    expect(once.state.length).toBe(3);
  });
});

describe("the reads of a range", () => {
  it("reads the entries of a range of record indexes by the checkpoints, each read within the bound", async () => {
    const file = memoryTabFile();
    const opened = await openRecord(file, null);
    expect(opened.state.length).toBe(0);
    const all = spoken(400);
    let size = 0;
    const checkpoints = [];
    for (const [index, one] of all.entries()) {
      const line = recordLine(one);
      if (index % 150 === 0) checkpoints.push({ index, offset: size });
      size = (await file.append(line)).size;
    }
    const reads: [number, number][] = [];
    const watched: TabFile = { ...file, read: async (from, to) => (reads.push([from, to]), file.read(from, to)) };
    const read = await readEntries(watched, checkpoints, size, 160, 170);
    expect(read.entries.map((one) => one.record)).toEqual(Array.from({ length: 10 }, (_, at) => 160 + at));
    expect(read.entries[0].entry).toEqual(all[160]);
    expect(reads).toEqual([[checkpoints[1].offset, checkpoints[2].offset]]);
  });
});
