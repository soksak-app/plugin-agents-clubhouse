// The room record (docs/spec/room.md#room-record): the lines of the owner and the answers in the order the room took them, the lines
// that a member session has not received, the delivered number of each session, which never falls, and the withdrawal of an owner line
// that no session received.
import { describe, expect, it } from "vitest";
import { TURN_RECORD_LIMIT, createRoomRecord, leaderRoute, receivedBy, settledRelay } from "./room-record";

const nameOf = (speaker: string): string => ({ owner: "owner", a: "Alpha", b: "Beta" })[speaker] ?? speaker;

describe("createRoomRecord", () => {
  it("gives a session every line it has not received, without its own lines, as one line", () => {
    const record = createRoomRecord([], {}, nameOf, () => {});
    record.append("owner", "hi\nall");
    record.append("a", "hello");
    record.append("b", "hey");
    expect(record.pending("s-a", "a")).toEqual({ text: "[@owner] hi all | [@Beta] hey", speakers: ["owner", "b"], count: 3, left: null });
    record.markDelivered("s-a", 3);
    expect(record.pending("s-a", "a")).toBeNull();
    record.append("owner", "next");
    expect(record.pending("s-a", "a")?.text).toBe("[@owner] next");
    expect(record.delivered()).toEqual({ "s-a": 3 });
  });

  it("keeps the time of a reply line, and null on the other lines (docs/spec/room.md#timing)", () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 1700000000000);
    record.append("owner", "REST or GraphQL?");
    record.append("a", "REST, because ...", { elapsedMs: 900, index: null });
    record.append("clubhouse", "the conversation settled");
    expect(record.lines).toEqual([
      { speaker: "owner", text: "REST or GraphQL?", at: 1700000000000, elapsedMs: null, index: null },
      { speaker: "a", text: "REST, because ...", at: 1700000000000, elapsedMs: 900, index: null },
      { speaker: "clubhouse", text: "the conversation settled", at: 1700000000000, elapsedMs: null, index: null },
    ]);
  });

  it("starts from the stored delivered numbers", () => {
    const record = createRoomRecord([{ speaker: "owner", text: "one", at: null, elapsedMs: null, index: null }, { speaker: "a", text: "two", at: null, elapsedMs: null, index: null }], { "s-b": 1 }, nameOf, () => {});
    expect(record.pending("s-b", "b")?.text).toBe("[@Alpha] two");
  });

  it("withdraws only the last line, and refuses to withdraw a line that a session received", () => {
    let changes = 0;
    const record = createRoomRecord([], {}, nameOf, () => void (changes += 1));
    record.append("owner", "one");
    expect(record.withdrawLast(1)).toBe(false);
    expect(record.withdrawLast(0)).toBe(true);
    expect(record.lines).toMatchObject([]);
    expect(changes).toBe(2);
    record.append("owner", "two");
    record.markDelivered("s-a", 1);
    expect(() => record.withdrawLast(0)).toThrow("record line 0 was delivered to session s-a");
  });

  it("raises a delivered number and refuses a number that falls or exceeds the record", () => {
    const record = createRoomRecord([{ speaker: "owner", text: "one", at: null, elapsedMs: null, index: null }, { speaker: "a", text: "two", at: null, elapsedMs: null, index: null }], {}, nameOf, () => {});
    record.markDelivered("s-a", 2);
    record.markDelivered("s-a", 1);
    expect(() => record.markDelivered("s-a", 3)).toThrow("delivered s-a must be an integer from 0 to 2, got 3");
    expect(record.delivered()).toEqual({ "s-a": 2 });
  });
});

// C143-2 (docs/spec/room.md#mentions): the record lines of one turn line hold at most TURN_RECORD_LIMIT characters.
describe("the bound of the record lines of a turn line", () => {
  it("keeps the newest lines that fit and names the left-out lines by their positions and times", () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 1_700_000_000_000);
    const long = "x".repeat(60_000);
    for (const speaker of ["owner", "b", "owner"]) record.append(speaker, long);
    record.append("b", "short");
    const pending = record.pending("s-a", "a")!;
    expect(pending.text).toBe(`[@owner] ${long} | [@Beta] short`);
    expect(pending.text.length).toBeLessThanOrEqual(TURN_RECORD_LIMIT);
    expect(pending.left).toEqual({ count: 2, first: 0, last: 1, firstAt: 1_700_000_000_000, lastAt: 1_700_000_000_000 });
    expect(pending.count).toBe(4);
  });

  it("carries the newest line whole when it alone is longer than the bound, and leaves nothing out below the bound", () => {
    const record = createRoomRecord([], {}, nameOf, () => {});
    record.append("owner", "first");
    record.append("b", "y".repeat(TURN_RECORD_LIMIT + 10));
    const pending = record.pending("s-a", "a")!;
    expect(pending.text).toBe(`[@Beta] ${"y".repeat(TURN_RECORD_LIMIT + 10)}`);
    expect(pending.left).toMatchObject({ count: 1, first: 0, last: 0 });
    const small = createRoomRecord([], {}, nameOf, () => {});
    small.append("owner", "hi");
    expect(small.pending("s-a", "a")!.left).toBeNull();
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
  it("gives every member every line, and calls the leader by every line and a worker by the owner lines and the lines that mention it", () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, {}, route);
    record.append("owner", "build a game");
    record.append("lead", "@W1 build the server");
    record.append("w2", "unrelated note");
    record.append("clubhouse", "@W2 claimed src/a.ts");
    expect(record.unsent("s-l", "lead")).toEqual([0, 2, 3]);
    expect(record.unsent("s-1", "w1")).toEqual([0, 1, 2, 3]);
    expect(record.unsent("s-2", "w2")).toEqual([0, 1, 3]);
    expect(record.calls("s-l", "lead")).toEqual([0, 2, 3]);
    expect(record.calls("s-1", "w1")).toEqual([0, 1]);
    expect(record.calls("s-2", "w2")).toEqual([0, 3]);
    expect(record.length("s-1")).toBe(4);
  });

  it("counts sent and delivered as positions in the addressed list", () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, {}, route);
    record.append("owner", "go");
    record.append("lead", "@W1 do it");
    const pending = record.pending("s-1", "w1")!;
    expect(pending.count).toBe(2);
    record.markSent("s-1", pending.count);
    record.append("lead", "a line for nobody else");
    expect(record.pending("s-1", "w1")?.text).toBe("[@lead] a line for nobody else");
    expect(record.calls("s-1", "w1")).toEqual([]);
    record.append("lead", "@W1 and this");
    expect(record.pending("s-1", "w1")?.text).toBe("[@lead] a line for nobody else | [@lead] @W1 and this");
    expect(() => record.markSent("s-1", 5)).toThrow("sent s-1 must be an integer from 0 to 4, got 5");
    expect(record.addressed()["s-1"]).toEqual([0, 1, 2, 3]);
  });

  // C198 (docs/spec/room.md#conversation-view): a line is received by each member whose session has it below its delivered position.
  it("names, for each line, the members that received it by the delivered positions, in member order, without the speaker", () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, {}, route);
    record.append("owner", "go");
    record.append("lead", "@W1 do it");
    record.append("w2", "a note");
    for (const member of MEMBERS) record.length(member.session);
    record.markDelivered("s-1", 2);
    record.markDelivered("s-l", 1);
    expect(receivedBy(record, MEMBERS)).toEqual([["lead", "w1"], ["w1"], []]);
    record.markDelivered("s-l", 3);
    record.markDelivered("s-2", 1);
    expect(receivedBy(record, MEMBERS)).toEqual([["lead", "w1", "w2"], ["w1"], ["lead"]]);
  });

  it("keeps every line addressed to every session without a leader", () => {
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => 0, {}, leaderRoute(() => null, () => []));
    record.append("owner", "go");
    record.append("a", "x");
    expect(record.unsent("s-b", "b")).toEqual([0, 1]);
  });
});


// C248 (docs/spec/room.md#memory-status): the record states what it keeps, so a measure reads it without counting the page.
describe("the kept amount of the record (C248)", () => {
  it("counts the lines, their characters, the addressed lists and their indexes, and follows append, withdraw and forget", () => {
    const record = createRoomRecord([{ speaker: "owner", text: "abc", at: null, elapsedMs: null, index: null }], {}, nameOf, () => {});
    expect(record.memory()).toEqual({ lines: 1, chars: 3, sessions: 0, indexes: 0 });
    record.length("s-a");
    record.length("s-b");
    record.append("a", "hello");
    expect(record.memory()).toEqual({ lines: 2, chars: 8, sessions: 2, indexes: 4 });
    expect(record.withdrawLast(1)).toBe(true);
    expect(record.memory()).toEqual({ lines: 1, chars: 3, sessions: 2, indexes: 2 });
    record.markSent("s-a", 1);
    record.markDelivered("s-a", 1);
    record.forget("s-a");
    expect(record.memory()).toEqual({ lines: 1, chars: 3, sessions: 1, indexes: 1 });
    expect({ sent: record.sent(), delivered: record.delivered(), addressed: record.addressed() }).toEqual({ sent: {}, delivered: {}, addressed: { "s-b": [0] } });
  });

  it("reads the addressed list of a session without a copy and without making one", () => {
    const record = createRoomRecord([{ speaker: "owner", text: "abc", at: null, elapsedMs: null, index: null }], {}, nameOf, () => {}, {}, () => 0, { "s-a": [0] });
    expect(record.addressedOf("s-a")).toBe(record.addressedOf("s-a"));
    expect(record.addressedOf("s-b")).toEqual([]);
    expect(record.memory().sessions).toBe(1);
  });
});

// C251 (docs/spec/room.md#restart): the record forgets the addressed list and the positions of each session that ended, so the lists of
// ended sessions do not pile up across the sessions of a long room.
describe("the sessions that ended (C251)", () => {
  it("forgets every session that keep refuses and keeps the others whole", () => {
    let changes = 0;
    const record = createRoomRecord([{ speaker: "owner", text: "abc", at: null, elapsedMs: null, index: null }], { "s-old": 1 }, nameOf, () => void (changes += 1), { "s-old": 1, "s-gone": 0 }, () => 0, { "s-old": [0], "s-open": [0] });
    expect(record.forgetUnless((session) => session === "s-open")).toEqual(["s-old", "s-gone"]);
    expect({ addressed: record.addressed(), sent: record.sent(), delivered: record.delivered(), changes }).toEqual({ addressed: { "s-open": [0] }, sent: {}, delivered: {}, changes: 1 });
    expect(record.forgetUnless(() => false)).toEqual(["s-open"]);
    expect(record.forgetUnless(() => false)).toEqual([]);
    expect(changes).toBe(2);
  });
});
