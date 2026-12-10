// The command conversation.read (C252, docs/spec/room.md#record-file): a page of the room record by record index, with the surface of the
// room, the number of record entries and the index of the next page.
import { describe, expect, it } from "vitest";
import { conversationPage } from "./conversation-read";
import { createRoomRecord, type RecordLine } from "./room-record";

const line = (speaker: string, text: string): RecordLine => ({ speaker, text, at: 1700000000000, elapsedMs: null, index: null });

describe("conversation.read", () => {
  it("answers {surface, total, from, next, entries} with the record index of each entry and without the withdrawn entries", async () => {
    const record = createRoomRecord([line("owner", "hi"), line("a", "hello"), line("b", "hey")], {}, (speaker) => speaker, () => {});
    record.append("owner", "gone");
    record.withdrawLast(3);
    expect(await conversationPage("tab-1", { from: 1, count: 2 }, record.read)).toEqual({
      surface: "tab-1",
      total: 4,
      from: 1,
      next: 3,
      entries: [
        { record: 1, speaker: "a", text: "hello", at: 1700000000000, elapsedMs: null, index: null },
        { record: 2, speaker: "b", text: "hey", at: 1700000000000, elapsedMs: null, index: null },
      ],
    });
    expect(await conversationPage("tab-1", {}, record.read)).toMatchObject({ from: 0, next: null, entries: [{ record: 0 }, { record: 1 }, { record: 2 }] });
    expect(await conversationPage("tab-1", null, record.read)).toMatchObject({ total: 4, from: 0 });
  });

  it("refuses params that are no object and passes the refusals of the record", async () => {
    const record = createRoomRecord([line("owner", "hi")], {}, (speaker) => speaker, () => {});
    await expect(conversationPage("tab-1", 5, record.read)).rejects.toThrow("conversation.read params must be an object, got 5");
    await expect(conversationPage("tab-1", { from: "1" }, record.read)).rejects.toThrow('conversation.read from must be a non-negative integer, got "1"');
    await expect(conversationPage("tab-1", { from: 2 }, record.read)).rejects.toThrow("from 2 is past the record of 1 entries");
  });
});
