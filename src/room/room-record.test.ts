// The room record (docs/spec/room.md#room-record): the lines of the owner and the answers in the order the room took them, the lines
// that a member session has not received, the delivered number of each session, which never falls, and the withdrawal of an owner line
// that no session received.
import { describe, expect, it } from "vitest";
import { TURN_RECORD_LIMIT, createRoomRecord, leaderRoute, receivedBy, settledRelay } from "./room-record";

const nameOf = (speaker: string): string => ({ owner: "owner", a: "Alpha", b: "Beta" })[speaker] ?? speaker;

describe("createRoomRecord", () => {
  it("gives a session every line it has not received, without its own lines, as one line", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {});
    record.append("owner", "hi\nall");
    record.append("a", "hello");
    record.append("b", "hey");
    expect(await record.pending("s-a", "a")).toEqual({ text: "[@owner] hi all | [@Beta] hey", speakers: ["owner", "b"], count: 3, left: null });
    record.markDelivered("s-a", 3);
    expect(await record.pending("s-a", "a")).toBeNull();
    record.append("owner", "next");
    expect((await record.pending("s-a", "a"))?.text).toBe("[@owner] next");
    expect(record.delivered()).toEqual({ "s-a": 3 });
  });

  it("keeps the time of a reply line, and null on the other lines (docs/spec/room.md#timing)", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 1700000000000);
    record.append("owner", "REST or GraphQL?");
    record.append("a", "REST, because ...", { elapsedMs: 900, index: null });
    record.append("clubhouse", "the conversation settled");
    expect(record.lines).toEqual([
      { speaker: "owner", text: "REST or GraphQL?", at: 1700000000000, elapsedMs: null, index: null, record: 0 },
      { speaker: "a", text: "REST, because ...", at: 1700000000000, elapsedMs: 900, index: null, record: 1 },
      { speaker: "clubhouse", text: "the conversation settled", at: 1700000000000, elapsedMs: null, index: null, record: 2 },
    ]);
  });

  it("starts from the stored delivered numbers", async () => {
    const record = createRoomRecord([{ speaker: "owner", text: "one", at: null, elapsedMs: null, index: null }, { speaker: "a", text: "two", at: null, elapsedMs: null, index: null }], { "s-b": 1 }, nameOf, () => {});
    expect((await record.pending("s-b", "b"))?.text).toBe("[@Alpha] two");
  });

  // C252 (docs/spec/room.md#record-file): a withdrawn entry keeps its record index, so the next entry takes the index after it.
  it("withdraws only the last line, and refuses to withdraw a line that a session received", async () => {
    let changes = 0;
    const record = createRoomRecord([], {}, nameOf, () => void (changes += 1));
    record.append("owner", "one");
    expect(record.withdrawLast(1)).toBe(false);
    expect(record.withdrawLast(0)).toBe(true);
    expect(record.lines).toMatchObject([]);
    expect(changes).toBe(2);
    expect(record.withdrawLast(0)).toBe(false);
    expect(record.append("owner", "two")).toBe(1);
    record.markDelivered("s-a", 2);
    expect(() => record.withdrawLast(1)).toThrow("record line 1 was delivered to session s-a");
  });

  it("raises a delivered number and refuses a number that falls or exceeds the record", async () => {
    const record = createRoomRecord([{ speaker: "owner", text: "one", at: null, elapsedMs: null, index: null }, { speaker: "a", text: "two", at: null, elapsedMs: null, index: null }], {}, nameOf, () => {});
    record.markDelivered("s-a", 2);
    record.markDelivered("s-a", 1);
    expect(() => record.markDelivered("s-a", 3)).toThrow("delivered s-a must be an integer from 0 to 2, got 3");
    expect(record.delivered()).toEqual({ "s-a": 2 });
  });
});

// C143-2 (docs/spec/room.md#mentions): the record lines of one turn line hold at most TURN_RECORD_LIMIT characters.
describe("the bound of the record lines of a turn line", () => {
  it("keeps the newest lines that fit and names the left-out lines by their positions and times", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 1_700_000_000_000);
    const long = "x".repeat(60_000);
    for (const speaker of ["owner", "b", "owner"]) record.append(speaker, long);
    record.append("b", "short");
    const pending = (await record.pending("s-a", "a"))!;
    expect(pending.text).toBe(`[@owner] ${long} | [@Beta] short`);
    expect(pending.text.length).toBeLessThanOrEqual(TURN_RECORD_LIMIT);
    expect(pending.left).toEqual({ count: 2, first: 0, last: 1, firstAt: 1_700_000_000_000, lastAt: 1_700_000_000_000 });
    expect(pending.count).toBe(4);
  });

  it("carries the newest line whole when it alone is longer than the bound, and leaves nothing out below the bound", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {});
    record.append("owner", "first");
    record.append("b", "y".repeat(TURN_RECORD_LIMIT + 10));
    const pending = (await record.pending("s-a", "a"))!;
    expect(pending.text).toBe(`[@Beta] ${"y".repeat(TURN_RECORD_LIMIT + 10)}`);
    expect(pending.left).toMatchObject({ count: 1, first: 0, last: 0 });
    const small = createRoomRecord([], {}, nameOf, () => {});
    small.append("owner", "hi");
    expect((await small.pending("s-a", "a"))!.left).toBeNull();
  });
});

describe("settledRelay", () => {
  it("removes the owner line of a relay in which core accepted no submit and rejects with the failure", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {});
    record.append("owner", "hi");
    await expect(settledRelay(record, async () => { throw new Error("no member has the room protocol"); })).rejects.toThrow(
      "no member has the room protocol",
    );
    expect(record.lines).toMatchObject([]);
  });

  it("keeps the owner line of a relay that fails after an accepted submit and appends the failure line of the room", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {});
    record.append("owner", "hi");
    await expect(
      settledRelay(record, async (accepted) => {
        accepted();
        throw new Error("member b: failed");
      }),
    ).rejects.toThrow("member b: failed");
    expect(record.lines).toMatchObject([
      { speaker: "owner", text: "hi" },
      { speaker: "clubhouse", text: "the relay failed: member b: failed" },
    ]);
  });
});

describe("addressed views (docs/spec/room.md#addressed-views)", () => {
  const MEMBERS = [{ id: "lead", name: "Lead", session: "s-l" }, { id: "w1", name: "W1", session: "s-1" }, { id: "w2", name: "W2", session: "s-2" }];
  const route = leaderRoute(() => "s-l", () => MEMBERS);

  // C220: the line of a member carries every record line, and the route names only the lines that call the member.
  it("gives every member every line, and calls the leader by every line and a worker by the owner lines and the lines that mention it", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, route);
    record.append("owner", "build a game");
    record.append("lead", "@W1 build the server");
    record.append("w2", "unrelated note");
    record.append("clubhouse", "@W2 claimed src/a.ts");
    expect(await record.unsent("s-l", "lead")).toEqual([0, 2, 3]);
    expect(await record.unsent("s-1", "w1")).toEqual([0, 1, 2, 3]);
    expect(await record.unsent("s-2", "w2")).toEqual([0, 1, 3]);
    expect(await record.calls("s-l", "lead")).toEqual([0, 2, 3]);
    expect(await record.calls("s-1", "w1")).toEqual([0, 1]);
    expect(await record.calls("s-2", "w2")).toEqual([0, 3]);
  });

  it("counts sent and delivered as record indexes", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, route);
    record.append("owner", "go");
    record.append("lead", "@W1 do it");
    const pending = (await record.pending("s-1", "w1"))!;
    expect(pending.count).toBe(2);
    record.markSent("s-1", pending.count);
    record.append("lead", "a line for nobody else");
    expect((await record.pending("s-1", "w1"))?.text).toBe("[@lead] a line for nobody else");
    expect(await record.calls("s-1", "w1")).toEqual([]);
    record.append("lead", "@W1 and this");
    expect((await record.pending("s-1", "w1"))?.text).toBe("[@lead] a line for nobody else | [@lead] @W1 and this");
    expect(() => record.markSent("s-1", 5)).toThrow("sent s-1 must be an integer from 0 to 4, got 5");
  });

  // C198 (docs/spec/room.md#conversation-view): a line is received by each member whose session has it below its delivered position.
  it("names, for each line, the members that received it by the delivered positions, in member order, without the speaker", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, route);
    record.append("owner", "go");
    record.append("lead", "@W1 do it");
    record.append("w2", "a note");
    record.markDelivered("s-1", 2);
    record.markDelivered("s-l", 1);
    expect(receivedBy(record, MEMBERS)).toEqual([["lead", "w1"], ["w1"], []]);
    record.markDelivered("s-l", 3);
    record.markDelivered("s-2", 1);
    expect(receivedBy(record, MEMBERS)).toEqual([["lead", "w1", "w2"], ["w1"], ["lead"]]);
  });

  it("keeps every line addressed to every session without a leader", async () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, leaderRoute(() => null, () => []));
    record.append("owner", "go");
    record.append("a", "x");
    expect(await record.unsent("s-b", "b")).toEqual([0, 1]);
  });
});


// C248 and C252 (docs/spec/room.md#memory-status): the record states what it keeps, so a measure reads it without counting the page.
describe("the kept amount of the record (C248)", () => {
  it("counts the kept lines, their characters, the entries, the checkpoints and the sessions, and follows append, withdraw and forget", async () => {
    const record = createRoomRecord([{ speaker: "owner", text: "abc", at: null, elapsedMs: null, index: null }], {}, nameOf, () => {});
    expect(record.memory()).toEqual({ lines: 1, chars: 3, total: 1, checkpoints: 1, sessions: 0 });
    record.append("a", "hello");
    expect(record.memory()).toEqual({ lines: 2, chars: 8, total: 2, checkpoints: 1, sessions: 0 });
    expect(record.withdrawLast(1)).toBe(true);
    expect(record.memory()).toEqual({ lines: 1, chars: 3, total: 2, checkpoints: 1, sessions: 0 });
    record.markSent("s-a", 1);
    record.markDelivered("s-a", 1);
    record.markSent("s-b", 1);
    expect(record.memory().sessions).toBe(2);
    record.forget("s-a");
    expect(record.memory()).toEqual({ lines: 1, chars: 3, total: 2, checkpoints: 1, sessions: 1 });
    expect({ sent: record.sent(), delivered: record.delivered() }).toEqual({ sent: { "s-b": 1 }, delivered: {} });
  });
});

// C251 (docs/spec/room.md#restart): the record forgets the positions of each session that ended, so the positions of ended sessions do
// not pile up across the sessions of a long room.
describe("the sessions that ended (C251)", () => {
  it("forgets every session that keep refuses and keeps the others whole", async () => {
    let changes = 0;
    const record = createRoomRecord([{ speaker: "owner", text: "abc", at: null, elapsedMs: null, index: null }], { "s-old": 1 }, nameOf, () => void (changes += 1), { "s-old": 1, "s-gone": 0, "s-open": 1 });
    expect(record.forgetUnless((session) => session === "s-open")).toEqual(["s-old", "s-gone"]);
    expect({ sent: record.sent(), delivered: record.delivered(), changes }).toEqual({ sent: { "s-open": 1 }, delivered: {}, changes: 1 });
    expect(record.forgetUnless(() => false)).toEqual(["s-open"]);
    expect(record.forgetUnless(() => false)).toEqual([]);
    expect(changes).toBe(2);
  });
});

// C252 (docs/spec/room.md#record-file): an entry holds at most 100000 Unicode scalar values; a longer reply keeps its first ones and the
// room says that the whole reply is in the member tab, and a longer line of the room keeps its first ones.
describe("the entry size (C252)", () => {
  it("keeps the first 100000 scalar values of a longer reply and appends the line of the room that says so", () => {
    const record = createRoomRecord([], {}, nameOf, () => {});
    const reply = "가".repeat(100_001);
    expect(record.append("a", reply, { elapsedMs: 5, index: null })).toBe(0);
    expect(record.lines.map((line) => [line.speaker, line.text.length])).toEqual([["a", 100_000], ["clubhouse", 132]]);
    expect(record.lines[1].text).toBe("the reply of Alpha holds 100001 Unicode scalar values; the record keeps the first 100000, and the whole reply is in the tab of Alpha");
    record.append("clubhouse", "x".repeat(100_002));
    expect(record.lines[2].text).toHaveLength(100_000);
    expect(record.total()).toBe(3);
  });
});
