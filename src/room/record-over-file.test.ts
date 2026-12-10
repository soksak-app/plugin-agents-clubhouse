// The room record over its record file (C252, docs/spec/room.md#record-file): each entry appended as a line of room.jsonl, a withdrawal
// appended in place of a removal, the newest page in memory, the turn lines read from the file, the positions as record indexes, the
// counts of the conversation status, the page of conversation.read and the record of the tab state.
import { describe, expect, it } from "vitest";
import { readLines, recordLine, type FileEntry } from "./record-file";
import { memoryTabFile, openRecord, type TabFile } from "./record-store";
import { recordOverFile } from "./room-record";

const nameOf = (speaker: string): string => ({ owner: "owner", a: "Alpha", b: "Beta" })[speaker] ?? speaker;
const entry = (speaker: string, text: string): FileEntry => ({ speaker, text, at: 1700000000000, elapsedMs: null, index: null });
const bytes = (text: string): number => new TextEncoder().encode(text).length;
// A record file of the entries 0 to n - 1, spoken in turn by the owner, a and b.
const spokenFile = (n: number): string =>
  Array.from({ length: n }, (_, index) => recordLine(entry(["owner", "a", "b"][index % 3], `line ${index}`))).join("");

const opening = async (text = "", sent: Record<string, number> = {}, delivered: Record<string, number> = sent) => {
  const file = memoryTabFile(text);
  const stored = await openRecord(file, null);
  // The counts below each sent index, as the state of the room keeps them.
  const entries = readLines(text, 0, 1).entries;
  const sentCounts = Object.fromEntries(Object.entries(sent).map(([session, index]) => {
    const by: Record<string, number> = {};
    for (const one of entries.slice(0, index)) by[one.entry.speaker] = (by[one.entry.speaker] ?? 0) + 1;
    return [session, { size: index, by }];
  }));
  const opened = await openRecord(file, { conversation: [], addressed: {}, sent, delivered, record: { ...stored.state, sentCounts } });
  let changes = 0;
  const record = recordOverFile(file, opened, nameOf, () => (changes += 1), () => 1700000000000);
  return { file, record, changes: () => changes };
};

describe("the record over its file", () => {
  it("appends each entry as a line and keeps the record of the tab state as of the answered appends", async () => {
    const { file, record } = await opening();
    expect(record.append("owner", "hi")).toBe(0);
    expect(record.append("a", "hello", { elapsedMs: 900, index: null })).toBe(1);
    expect(record.total()).toBe(2);
    await record.flushed();
    const text = recordLine(entry("owner", "hi")) + recordLine({ ...entry("a", "hello"), elapsedMs: 900 });
    expect(file.text()).toBe(text);
    expect(record.persisted().record).toEqual({ name: "room.jsonl", length: 2, size: bytes(text), checkpoints: [{ index: 0, offset: 0 }], counts: { size: 2, by: { owner: 1, a: 1 } }, sentCounts: {} });
  });

  // Decision of 2026-12-09: a line carries only entries that the file holds, so the state keeps the real positions and a restart sends no
  // entry again.
  it("builds a turn line only of entries that the file answered, so the state keeps the real positions", async () => {
    const { file, record } = await opening();
    record.append("owner", "hi");
    const lines = await record.pending("s-a", "a");
    expect(lines?.count).toBe(1);
    expect(file.text()).toBe(recordLine(entry("owner", "hi")));
    record.markSent("s-a", 1);
    expect(record.persisted()).toMatchObject({ record: { length: 1, counts: { size: 1, by: { owner: 1 } }, sentCounts: { "s-a": { size: 1, by: { owner: 1 } } } }, sent: { "s-a": 1 } });
  });

  it("sends no entry again after a restart from its state", async () => {
    const { file, record } = await opening();
    record.append("owner", "hi");
    record.append("b", "hey");
    record.markSent("s-a", (await record.pending("s-a", "a"))!.count);
    await record.flushed();
    const kept = record.persisted();
    const opened = await openRecord(file, { conversation: [], addressed: {}, sent: kept.sent, delivered: kept.delivered, record: kept.record });
    const again = recordOverFile(file, opened, nameOf, () => {}, () => 1700000000000);
    expect(await again.pending("s-a", "a")).toBeNull();
    expect(again.unreceived("s-a", "a")).toBe(0);
    expect(again.unreceived("s-b", "b")).toBe(1);
  });

  it("appends a withdrawal for a line that no session was sent and leaves it out of the lines and the counts", async () => {
    const { file, record } = await opening();
    record.append("owner", "hi");
    expect(record.withdrawLast(0)).toBe(true);
    await record.flushed();
    expect(file.text()).toBe(recordLine(entry("owner", "hi")) + recordLine({ withdrawn: 0 }));
    expect(record.lines).toEqual([]);
    expect(record.total()).toBe(1);
    expect(record.unreceived("s-a", "a")).toBe(0);
    expect(await record.pending("s-a", "a")).toBeNull();
  });

  it("reads the turn lines that start before the kept page from the file", async () => {
    const { record } = await opening(spokenFile(400), { "s-a": 50 });
    expect(record.lines).toHaveLength(300);
    expect(record.lines[0]).toMatchObject({ record: 100, text: "line 100" });
    const lines = await record.pending("s-a", "a");
    expect(lines?.count).toBe(400);
    expect(lines?.left).toBeNull();
    expect(lines?.text.startsWith("[@Beta] line 50 | [@owner] line 51 | [@Beta] line 53")).toBe(true);
    expect(record.unreceived("s-a", "a")).toBe(234);
    expect((await record.unsent("s-a", "a")).slice(0, 3)).toEqual([50, 51, 53]);
  });

  it("counts the unreceived lines of a session from its sent position, without its own lines and the withdrawn ones", async () => {
    const { record } = await opening(spokenFile(6), { "s-b": 3 });
    expect(record.unreceived("s-b", "b")).toBe(2);
    expect(record.unreceived("s-new", "a")).toBe(4);
    record.append("owner", "next");
    expect(record.unreceived("s-b", "b")).toBe(3);
    record.markSent("s-b", 7);
    expect(record.unreceived("s-b", "b")).toBe(0);
  });

  it("answers a page of conversation.read and refuses a start past the record", async () => {
    const { record } = await opening(spokenFile(400));
    const page = await record.read(100, 3);
    expect(page).toMatchObject({ total: 400, from: 100, next: 103 });
    expect(page.entries.map((one) => [one.record, one.text])).toEqual([[100, "line 100"], [101, "line 101"], [102, "line 102"]]);
    expect(await record.read(398)).toMatchObject({ from: 398, next: null, entries: [{ record: 398 }, { record: 399 }] });
    expect((await record.read()).entries).toHaveLength(300);
    await expect(record.read(401)).rejects.toThrow("from 401 is past the record of 400 entries");
    await expect(record.read(0, 0)).rejects.toThrow("conversation.read count must be an integer from 1 to 1000, got 0");
  });

  it("states the kept lines, the total and the checkpoints in its memory", async () => {
    const { record } = await opening(spokenFile(400), { "s-a": 50 });
    expect(record.memory()).toMatchObject({ lines: 300, total: 400, checkpoints: 3, sessions: 1 });
  });

  it("appends nothing after a refused append and reports it", async () => {
    const file = memoryTabFile();
    const refusing: TabFile = { ...file, append: async () => Promise.reject(new Error("data file room.jsonl: disk full")) };
    const errors: string[] = [];
    const opened = await openRecord(file, null);
    const record = recordOverFile(refusing, opened, nameOf, () => {}, () => 0, () => true, (error) => errors.push((error as Error).message));
    record.append("owner", "hi");
    await record.flushed().catch(() => {});
    record.append("owner", "again");
    await record.flushed().catch(() => {});
    expect(errors).toEqual(["data file room.jsonl: disk full"]);
    expect(file.text()).toBe("");
  });
});

// C252 (docs/spec/room.md#record-file): the view reads the page before the shown entries when the person scrolls to the top, and drops
// the earlier pages when it returns to the newest entries.
describe("the earlier pages of the view", () => {
  it("reads the page before the first shown entry, keeps the shown entries one range, and drops them at the bottom", async () => {
    const { record } = await opening(spokenFile(700));
    expect(record.shown().map((line) => line.record)).toEqual(Array.from({ length: 300 }, (_, at) => 400 + at));
    expect(await record.earlier()).toBe(300);
    expect(record.shown()[0]).toMatchObject({ record: 100, text: "line 100" });
    expect(await record.earlier()).toBe(100);
    expect(await record.earlier()).toBe(0);
    expect(record.shown().map((line) => line.record)).toEqual(Array.from({ length: 700 }, (_, at) => at));
    expect(record.memory()).toMatchObject({ lines: 700 });
    // An entry that leaves the kept page stays shown while earlier pages are shown.
    record.append("owner", "new");
    expect(record.lines[0].record).toBe(401);
    expect(record.shown().map((line) => line.record)).toEqual(Array.from({ length: 701 }, (_, at) => at));
    record.dropEarlier();
    expect(record.shown()).toBe(record.lines);
    expect(record.memory()).toMatchObject({ lines: 300 });
  });
});
