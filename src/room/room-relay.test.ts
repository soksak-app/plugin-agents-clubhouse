// The message relay of the room (C5) over the members' owned sessions: each member receives every room record line addressed to it that it
// has not been sent (docs/spec/room.md#room-record), the lines of different members run at the same time (docs/spec/room.md#relay-rules),
// and the room reads the reply of each turn from the items of the member session (C217, docs/spec/room.md#replies). The mock core of
// test-core.ts types each line as an item user, and a member ends its turn with its text, an idle state and a turn item.
import { formatISO } from "date-fns";
import { describe, expect, it } from "vitest";
import { STEER_TEXT, TURN_RULE, TURN_TEXT, TurnStopped, relayMessage, type ConversationBound, type RelayGroupMember } from "./room-relay";
import { createRoomRecord, leaderRoute, settledRelay, type RoomRecord } from "./room-record";
import { OWNER_INJECT_TEXT } from "./work-reports";
import { mockCore, settle, type MockSession } from "./test-core";

// A conversation bound that never ends a relay early, without its leader; `open` names the leader of the group.
const OPEN: Omit<ConversationBound, "leader"> = { stopped: () => false, accepted: () => {} };
const open = (leader: string): ConversationBound => ({ ...OPEN, leader });

const IDLE = (session: string): MockSession => ({ session, program: { state: "idle" } });
const BLOCKED = (session: string): MockSession => ({ session, program: { state: "blocked" } });

const MEMBERS = [{ id: "reviewer", name: "Claude", session: "s-1" }, { id: "writer", name: "Codex", session: "s-2" }];
const THREE = [...MEMBERS, { id: "tester", name: "Tester", session: "s-3" }];
const nameOf = (speaker: string): string => (speaker === "owner" ? "owner" : (THREE.find((member) => member.id === speaker)?.name ?? speaker));

// A turn line with the record lines that it carries.
const LINE = (records: string) => `[@clubhouse] ${TURN_TEXT} | ${records} | [@clubhouse] ${TURN_RULE}`;

// The record of a room after message.send accepted the message: the line of the owner is its last line.
function roomRecord(...messages: string[]): RoomRecord {
  const record = createRoomRecord([], {}, nameOf, () => {});
  for (const message of messages) record.append("owner", message);
  return record;
}

type Core = ReturnType<typeof mockCore>;

// Accepts the message as message.send does, then relays it; the leader is the last member unless one is given.
function send(core: Core, members: RelayGroupMember[], record: RoomRecord, message: string, leader = members.at(-1)!.id, bound: Partial<ConversationBound> = {}) {
  core.bound.record = record;
  record.append("owner", message);
  return settledRelay(record, (accepted) => relayMessage(core.ports, members, message, record, { ...OPEN, accepted, leader, ...bound }));
}

// The record lines that the lines of a session carried, in order: each line without its preface and the turn rule.
function carriedLines(submitted: { session: string; text: string }[], session: string): string[] {
  return submitted
    .filter((entry) => entry.session === session)
    .flatMap((entry) => {
      const parts = entry.text.split(" | ");
      return entry.text.endsWith(TURN_RULE) ? parts.slice(1, -1) : parts.slice(1);
    });
}

const TEAM = [{ id: "lead", name: "Lead", session: "s-l" }, { id: "w1", name: "W1", session: "s-1" }, { id: "w2", name: "W2", session: "s-2" }];
const leaderRecord = () => createRoomRecord([], {}, (speaker) => speaker, () => {}, {}, () => 0, leaderRoute(() => "s-l", () => TEAM));
const lead = (core: Core, record: RoomRecord, message: string, bound: Partial<ConversationBound> = {}) => {
  core.bound.record = record;
  record.append("owner", message);
  return relayMessage(core.ports, TEAM, message, record, { ...OPEN, leader: "lead", ...bound });
};
const sessions = (core: Core, from = 0) => core.submitted.slice(from).map((entry) => entry.session);

describe("relayMessage one member at a time", () => {
  it("records a reply of 451 lines, much taller than the member tab, whole and unchanged", async () => {
    const reply = Array.from({ length: 451 }, (_, index) => `row ${index}`).join("\n");
    const core = mockCore([IDLE("s-1")], { replies: { "s-1": reply } });
    const replies = await relayMessage(core.ports, [MEMBERS[0]], "hello", roomRecord("hello"), open("reviewer"));
    expect(replies).toMatchObject([{ id: "reviewer", text: reply }]);
  });

  it("records no line for a turn that ends without text, names what ended it and ends the conversation (docs/spec/room.md#replies)", async () => {
    const core = mockCore([IDLE("s-1")], { replies: { "s-1": null } });
    const record = roomRecord("hi");
    expect(await relayMessage(core.ports, [MEMBERS[0]], "hi", record, open("reviewer"))).toEqual([]);
    expect(record.lines.map((line) => line.text)).toEqual(["hi", "the conversation settled"]);
    expect(core.harvester.noReply("s-1")).toBe("no text");
    expect(core.status.read().waiting).toEqual([]);
  });

  it("waits for a blocked member to leave the block, shows the wait with the step turn, and then types the line (docs/spec/room.md#turn-end)", async () => {
    const core = mockCore([BLOCKED("s-1")]);
    const relay = relayMessage(core.ports, [MEMBERS[0]], "hi", roomRecord("hi"), open("reviewer"));
    await settle();
    expect(core.submitted).toEqual([]);
    expect(core.status.read().waiting).toEqual([{ member: "reviewer", session: "s-1", step: "turn", program: "blocked" }]);
    core.setState("s-1", "idle");
    expect((await relay).map((reply) => reply.text)).toEqual(["answer of s-1"]);
    expect(core.status.read().waiting).toEqual([]);
  });

  it("conversation.stop ends the wait for a blocked member and records the stop", async () => {
    const stops = new Set<() => void>();
    let stopped = false;
    const core = mockCore([BLOCKED("s-1")]);
    const record = roomRecord("hi");
    const relay = relayMessage(core.ports, [MEMBERS[0]], "hi", record, {
      stopped: () => stopped,
      accepted: () => {},
      stopping: (listener) => (stops.add(listener), () => void stops.delete(listener)),
      leader: "reviewer",
    });
    await settle();
    stopped = true;
    for (const listener of [...stops]) listener();
    expect(await relay).toEqual([]);
    expect(core.submitted).toEqual([]);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation ended: the owner stopped it" });
    expect(core.status.read().waiting).toEqual([]);
  });

  it("fails with the reason when the session leaves core.sessions during its turn, and ends its wait", async () => {
    const core = mockCore([IDLE("s-1")], { vanishOn: "s-1" });
    await expect(relayMessage(core.ports, [MEMBERS[0]], "hi", roomRecord("hi"), open("reviewer"))).rejects.toThrow("member reviewer: session s-1 ended");
    expect(core.status.read().waiting).toEqual([]);
  });

  it("fails with the error when the row of its tab shows failed during its turn, and ends its wait (review 5 §3)", async () => {
    const core = mockCore([IDLE("s-1")], { stuckOn: "s-1" });
    const record = roomRecord("hi");
    const relay = relayMessage(core.ports, [MEMBERS[0]], "hi", record, open("reviewer"));
    relay.catch(() => {});
    await core.submits(1);
    await settle();
    core.failRow("s-1", "exit 1");
    await expect(relay).rejects.toThrow("member reviewer: the program of tab tab-s-1 failed: exit 1");
    expect(core.harvester.awaiting("s-1")).toBe(false);
    expect(core.status.read().waiting).toEqual([]);
  });

  it("fails with the reason when the row of its tab leaves agents.session.list during its turn, and ends its wait (review 5 §3)", async () => {
    const core = mockCore([IDLE("s-1")], { stuckOn: "s-1" });
    const record = roomRecord("hi");
    const relay = relayMessage(core.ports, [MEMBERS[0]], "hi", record, open("reviewer"));
    relay.catch(() => {});
    await core.submits(1);
    await settle();
    core.dropRow("s-1");
    await expect(relay).rejects.toThrow("member reviewer: the agents plugin no longer follows tab tab-s-1");
    expect(core.harvester.awaiting("s-1")).toBe(false);
    expect(core.status.read().waiting).toEqual([]);
  });

  it("rejects with the member and the refusal of core when a submit is refused", async () => {
    const core = mockCore([IDLE("s-1")]);
    core.ports.commands.execute = async () => {
      throw new Error("agents.session.send text must not contain CR or LF");
    };
    await expect(relayMessage(core.ports, [MEMBERS[0]], "hi", roomRecord("hi"), open("reviewer"))).rejects.toThrow(
      "member reviewer: agents.session.send text must not contain CR or LF",
    );
  });
});

describe("relayMessage waiting (docs/spec/room.md#conversation-status)", () => {
  it("names each member at the answer step from its first line until its turn ends", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { manual: true });
    const relay = relayMessage(core.ports, THREE, "@all hi", roomRecord("@all hi"), open("tester"));
    await core.submits(3);
    await settle();
    expect(core.status.read().waiting).toEqual([
      { member: "reviewer", session: "s-1", step: "answer", program: "working" },
      { member: "writer", session: "s-2", step: "answer", program: "working" },
      { member: "tester", session: "s-3", step: "answer", program: "working" },
    ]);
    core.reply("s-1");
    await settle();
    expect(core.status.read().waiting.map((entry) => entry.member)).toEqual(["writer", "tester"]);
    core.reply("s-2");
    await settle();
    // The leader received the replies during its turn (C197), so its reply ends the last wait.
    expect(core.status.read().waiting).toEqual([{ member: "tester", session: "s-3", step: "answer", program: "working" }]);
    core.reply("s-3");
    await relay;
    expect(core.status.read().waiting).toEqual([]);
  });
});

describe("relayMessage (docs/spec/room.md#receivers)", () => {
  it("a message without a mention goes to the leader alone", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")]);
    const replies = await relayMessage(core.ports, MEMBERS, "hello", roomRecord("hello"), open("writer"));
    expect(core.submitted).toEqual([{ session: "s-2", text: LINE("[@owner] hello") }]);
    expect(replies.map((reply) => reply.id)).toEqual(["writer"]);
  });

  it("the mentioned workers and the leader start at once in mention order, and the leader receives their replies during its turn", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { manual: true });
    const relay = relayMessage(core.ports, THREE, "@codex first, then @claude", roomRecord("@codex first, then @claude"), open("tester"));
    await core.submits(3);
    expect(core.submitted).toEqual([
      { session: "s-2", text: LINE("[@owner] @codex first, then @claude") },
      { session: "s-1", text: LINE("[@owner] @codex first, then @claude") },
      { session: "s-3", text: LINE("[@owner] @codex first, then @claude") },
    ]);
    core.reply("s-2");
    await core.submits(5);
    // Without a leader route every line is addressed to every member, so Claude, which still works, receives the reply of Codex too.
    expect(core.submitted.slice(3).sort((a, b) => a.session.localeCompare(b.session))).toEqual([
      { session: "s-1", text: `${STEER_TEXT} | [@Codex] answer of s-2` },
      { session: "s-3", text: `${STEER_TEXT} | [@Codex] answer of s-2` },
    ]);
    core.reply("s-1");
    await core.submits(6);
    expect(core.submitted[5]).toEqual({ session: "s-3", text: `${STEER_TEXT} | [@Claude] answer of s-1` });
    core.reply("s-3");
    await relay;
  });

  it("a mention of the leader starts the leader once, with the other mentioned members", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { manual: true });
    const relay = relayMessage(core.ports, THREE, "@tester and @claude", roomRecord("@tester and @claude"), open("tester"));
    await core.submits(2);
    await settle();
    expect(sessions(core)).toEqual(["s-1", "s-3"]);
    core.reply("s-1");
    // The leader receives the reply of Claude in its turn.
    await core.submits(3);
    core.reply("s-3");
    await relay;
    expect(sessions(core)).toEqual(["s-1", "s-3", "s-3"]);
  });

  it("an earlier reply of several lines reaches the leader as one line", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = relayMessage(core.ports, MEMBERS, "@claude hello", roomRecord("@claude hello"), open("writer"));
    await core.submits(2);
    core.reply("s-1", "one\ntwo");
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Claude] one two` });
    core.reply("s-2");
    await relay;
  });

  it("an owner @all: a failed member lets the other turns end and rejects with its failure", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { vanishOn: "s-1" });
    await expect(relayMessage(core.ports, THREE, "@all hi", roomRecord("@all hi"), open("tester"))).rejects.toThrow("member reviewer: session s-1 ended");
    expect(sessions(core).slice(0, 3)).toEqual(["s-1", "s-2", "s-3"]);
  });

  it("an owner @all: types into a working member at once and waits for a blocked member to leave the block", async () => {
    const core = mockCore([BLOCKED("s-1"), { session: "s-2", program: { state: "working" } }, IDLE("s-3")], { manual: true });
    const relay = relayMessage(core.ports, THREE, "@all hi", roomRecord("@all hi"), open("tester"));
    await core.submits(2);
    await settle();
    expect(sessions(core)).toEqual(["s-2", "s-3"]);
    core.setState("s-1", "idle");
    await core.submits(3);
    expect(core.submitted[2].session).toBe("s-1");
    core.reply("s-1");
    core.reply("s-2");
    await settle();
    core.reply("s-3");
    const ids = (await relay).map((reply) => reply.id);
    expect(new Set(ids)).toEqual(new Set(["reviewer", "writer", "tester"]));
  });

  // C142 (docs/spec/room.md#receivers): a member opens its session at its first line.
  it("opens the session of the leader without one before its line, and types the line into the opened session", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")]);
    const opened: string[] = [];
    core.ports.open = async (member) => {
      opened.push(member.id);
      return "s-2";
    };
    const replies = await relayMessage(core.ports, [MEMBERS[0], { ...MEMBERS[1], session: null }], "hello", roomRecord("hello"), open("writer"));
    expect(opened).toEqual(["writer"]);
    expect(sessions(core)).toEqual(["s-2"]);
    expect(replies.map((reply) => reply.id)).toEqual(["writer"]);
  });

  it("opens the session of a worker that a reply of the leader mentions only when its line is typed", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { script: { "s-3": ["@claude look", "done"] } });
    const opened: string[] = [];
    core.ports.open = async (member) => {
      opened.push(`${member.id} after ${core.submitted.length} submits`);
      return "s-1";
    };
    const group = [{ ...THREE[0], session: null }, { ...THREE[1], session: null }, THREE[2]];
    await relayMessage(core.ports, group, "plan it", roomRecord("plan it"), open("tester"));
    expect(opened).toEqual(["reviewer after 1 submits"]);
    expect(sessions(core)).toEqual(["s-3", "s-1", "s-3"]);
  });

  it("rejects with the reason of the open and types nothing when a member does not start, so the owner line is withdrawn", async () => {
    const core = mockCore([IDLE("s-1")]);
    core.ports.open = async (member) => {
      throw new Error(`member ${member.id}: the account claude has no login; log in to it in the settings of the agents plugin and send again`);
    };
    const record = roomRecord();
    await expect(send(core, [MEMBERS[0], { ...MEMBERS[1], session: null }], record, "hi")).rejects.toThrow(
      "member writer: the account claude has no login; log in to it in the settings of the agents plugin and send again",
    );
    expect(core.submitted).toEqual([]);
    expect(record.lines).toEqual([]);
  });

  // C151 (docs/spec/room.md#commands): a stop during the open of a member ends the conversation as a stop, not as a failure.
  it("ends the conversation with the stop line when the open rejects with TurnStopped", async () => {
    const core = mockCore([IDLE("s-1")]);
    core.ports.open = async () => {
      throw new TurnStopped();
    };
    const record = roomRecord("hi");
    expect(await relayMessage(core.ports, [{ ...MEMBERS[0], session: null }], "hi", record, open("reviewer"))).toEqual([]);
    expect(core.submitted).toEqual([]);
    expect(record.lines.map((line) => line.text).at(-1)).toBe("the conversation ended: the owner stopped it");
  });
});

// C143-2, C220 (docs/spec/room.md#mentions): a line whose unsent lines exceed the bound counts the omitted lines and names where to read
// them.
describe("a turn line over the bound", () => {
  it("states the left-out lines with their entry positions and times before the newest lines", async () => {
    const core = mockCore([IDLE("s-1")]);
    const at = Date.parse("2026-11-26T09:00:00Z");
    const record = createRoomRecord([], {}, nameOf, () => {}, {}, () => at);
    const long = "x".repeat(60_000);
    record.append("owner", long);
    record.append("owner", long);
    record.append("owner", "now this");
    await relayMessage(core.ports, [MEMBERS[0]], "now this", record, open("reviewer"));
    const time = formatISO(at);
    expect(core.submitted[0].text).toBe(
      LINE(`[@clubhouse] 1 earlier lines omitted: entries 0 to 0 of the conversation from ${time} to ${time}; read them with sok status soksak-plugin-agents-clubhouse.conversation --surface room-1 | [@owner] ${long} | [@owner] now this`),
    );
  });
});

describe("the room record across turns (docs/spec/room.md#room-record)", () => {
  it("each member receives every line that it did not speak once and in record order, and each line counts as delivered when the agent took it", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")]);
    const record = roomRecord();
    await send(core, THREE, record, "@all introduce yourselves", "tester");
    await send(core, THREE, record, "@all what did the others say", "tester");
    for (const member of THREE) {
      const sent = record.sent()[member.session];
      const expected = record.lines
        .slice(0, sent)
        .filter((line) => line.speaker !== member.id)
        .map((line) => `[@${nameOf(line.speaker)}] ${line.text}`);
      expect(carriedLines(core.submitted, member.session), member.id).toEqual(expected);
      expect(record.delivered()[member.session], member.id).toBe(sent);
    }
  });

  it("a send whose submit core refused leaves no owner line, so repeated refused sends leave none", async () => {
    const core = mockCore([IDLE("s-1")]);
    core.ports.commands.execute = async () => {
      throw new Error("agents.session.send refused");
    };
    const record = roomRecord();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(send(core, [MEMBERS[0]], record, "same message")).rejects.toThrow("member reviewer: agents.session.send refused");
    }
    expect(record.lines).toEqual([]);
    expect(record.delivered()).toEqual({});
  });

  it("a send whose submit core accepted keeps the owner line and appends the failure line", async () => {
    const core = mockCore([IDLE("s-1")], { vanishOn: "s-1" });
    const record = roomRecord();
    await expect(send(core, [MEMBERS[0]], record, "hello")).rejects.toThrow("member reviewer: session s-1 ended");
    expect(record.lines).toMatchObject([
      { speaker: "owner", text: "hello" },
      { speaker: "clubhouse", text: "the relay failed: member reviewer: session s-1 ended" },
    ]);
  });

  it("a send that fails after a reply keeps the owner line, the replies that arrived and the failure line", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord();
    const relay = send(core, MEMBERS, record, "@claude hello");
    relay.catch(() => {});
    await core.submits(2);
    core.reply("s-1");
    await settle();
    core.vanish("s-2");
    await expect(relay).rejects.toThrow("member writer: session s-2 ended");
    expect(record.lines.map((line) => line.speaker)).toEqual(["owner", "reviewer", "clubhouse"]);
  });

  it("records each reply without an index sentence (docs/spec/room.md#replies)", async () => {
    const core = mockCore([IDLE("s-1")]);
    const record = roomRecord();
    await send(core, [MEMBERS[0]], record, "hello");
    expect(record.lines.map((line) => [line.speaker, line.index])).toEqual([["owner", null], ["reviewer", null], ["clubhouse", null]]);
  });
});

describe("the conversation of the members (docs/spec/room.md#conversation)", () => {
  it("types a line into each member that a reply mentions, with the lines it has not been sent, until no member has a waiting line", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { manual: true });
    const record = roomRecord();
    const relay = send(core, THREE, record, "@claude start");
    await core.submits(2);
    expect(sessions(core)).toEqual(["s-1", "s-3"]);
    core.reply("s-1", "@Codex and @tester, your view?");
    // Codex starts at once; the leader still works, so the reply goes into its turn (C197).
    await core.submits(4);
    expect(core.submitted.slice(2).sort((a, b) => a.session.localeCompare(b.session))).toEqual([
      { session: "s-2", text: LINE("[@owner] @claude start | [@Claude] @Codex and @tester, your view?") },
      { session: "s-3", text: `${STEER_TEXT} | [@Claude] @Codex and @tester, your view?` },
    ]);
    core.reply("s-3", "fine");
    await core.submits(5);
    expect(core.submitted[4]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Tester] fine` });
    core.reply("s-2", "@Claude I disagree");
    // Claude, mentioned without a waiting line, and the leader, which receives every reply of a worker, take turns at once.
    await core.submits(7);
    expect(core.submitted.slice(5).sort((a, b) => a.session.localeCompare(b.session))).toEqual([
      { session: "s-1", text: LINE("[@Tester] fine | [@Codex] @Claude I disagree") },
      { session: "s-3", text: LINE("[@Codex] @Claude I disagree") },
    ]);
    core.reply("s-1", "agreed");
    await core.submits(8);
    expect(core.submitted[7]).toEqual({ session: "s-3", text: `${STEER_TEXT} | [@Claude] agreed` });
    core.reply("s-3", "done");
    const replies = await relay;
    expect(replies.map((reply) => [reply.id, reply.text])).toEqual([
      ["reviewer", "@Codex and @tester, your view?"],
      ["tester", "fine"],
      ["writer", "@Claude I disagree"],
      ["reviewer", "agreed"],
      ["tester", "done"],
    ]);
    expect(core.submitted).toHaveLength(8);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });

  it("ignores a mention of the speaker itself and of a name outside the members of the relay", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = send(core, MEMBERS, roomRecord(), "@claude go");
    await core.submits(2);
    core.reply("s-1", "@claude thinks, @nobody knows, @Tester is away");
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Claude] @claude thinks, @nobody knows, @Tester is away` });
    core.reply("s-2");
    expect((await relay).map((reply) => reply.id)).toEqual(["reviewer", "writer"]);
    expect(core.submitted).toHaveLength(3);
  });

  // C196 (docs/spec/room.md#conversation): the room has no turn limit; a conversation ends when no member has a waiting line, or by a stop.
  it("runs a long conversation without a turn limit until no member has a waiting line", async () => {
    const pings = (from: number) => Array.from({ length: 30 }, (_, index) => `@codex ${from + index * 2}`);
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], {
      script: { "s-1": [...pings(1), "done"], "s-2": Array.from({ length: 31 }, (_, index) => `@claude ${index * 2 + 2}`) },
    });
    const record = roomRecord();
    const replies = await send(core, MEMBERS, record, "@claude ping", "writer");
    expect(replies.length).toBeGreaterThan(30);
    expect(record.lines.some((line) => line.text.includes("limit"))).toBe(false);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
    expect(core.status.read().waiting).toEqual([]);
  });

  it("types no line after the owner stops it, drops the waiting lines, records the stop and resolves with the replies", async () => {
    const stops = new Set<() => void>();
    let stopped = false;
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord();
    const relay = send(core, MEMBERS, record, "@claude hi", "writer", {
      stopped: () => stopped,
      stopping: (listener) => (stops.add(listener), () => void stops.delete(listener)),
    });
    await core.submits(2);
    core.reply("s-1", "@codex next");
    await core.submits(3);
    stopped = true;
    for (const listener of [...stops]) listener();
    expect((await relay).map((reply) => reply.id)).toEqual(["reviewer"]);
    // A reply after the stop gives no record line.
    core.reply("s-2", "late");
    await settle();
    expect(core.submitted).toHaveLength(3);
    expect(record.lines.filter((line) => line.speaker === "clubhouse").map((line) => line.text)).toEqual(["the conversation ended: the owner stopped it"]);
    expect(record.lines.some((line) => line.text === "late")).toBe(false);
    expect(core.status.read().waiting).toEqual([]);
  });
});

describe("the turn line (docs/spec/room.md#room-protocol)", () => {
  // C218: the rule of the turn says that the member replies in plain text, that the reply goes to the room and how it addresses.
  it("states no roles, no token and the plain text reply rule (C140, C218)", async () => {
    const core = mockCore([IDLE("s-1")]);
    await send(core, [MEMBERS[0]], roomRecord(), "hi");
    expect(core.submitted[0].text).toBe(
      "[@clubhouse] 네 차례야. 아래는 네가 아직 못 본 기록이야. | [@owner] hi | [@clubhouse] reply in plain text; your reply goes to the room; address with @name, a message to the owner with @owner:",
    );
  });
});

describe("the times of the record (docs/spec/room.md#timing)", () => {
  it("records the time of each line and the time from the first line of the turn to the reply", async () => {
    let clock = 0;
    const core = mockCore([IDLE("s-1")]);
    const record = createRoomRecord([], {}, (speaker) => (speaker === "reviewer" ? "Claude" : speaker), () => {}, {}, () => (clock += 100));
    record.append("owner", "hi");
    await relayMessage(core.ports, [MEMBERS[0]], "hi", record, open("reviewer"));
    const reply = record.lines.find((line) => line.speaker === "reviewer")!;
    expect(record.lines[0].at).toBe(100);
    expect(reply.elapsedMs).toBe(100);
    expect(reply.at).toBeGreaterThan(record.lines[0].at!);
  });
});

describe("an owner line during a relay (docs/spec/room.md#owner-follow-up)", () => {
  it("goes into the turn of each member with a waiting line once, as an owner instruction", async () => {
    const followers = new Set<() => void>();
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord();
    const relay = send(core, MEMBERS, record, "@claude build it", "writer", { followUps: (listener) => (followers.add(listener), () => void followers.delete(listener)) });
    await core.submits(2);
    record.append("owner", "also add a README");
    for (const listener of [...followers]) listener();
    await core.submits(4);
    expect(core.submitted.slice(2).sort((a, b) => a.session.localeCompare(b.session))).toEqual([
      { session: "s-1", text: `${OWNER_INJECT_TEXT} | [@owner] also add a README` },
      { session: "s-2", text: `${OWNER_INJECT_TEXT} | [@owner] also add a README` },
    ]);
    core.reply("s-1");
    await core.submits(5);
    expect(core.submitted[4]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Claude] answer of s-1` });
    core.reply("s-2");
    await relay;
    const counts = core.submitted.map((entry) => entry.text.split("also add a README").length - 1);
    expect(counts).toEqual([0, 0, 1, 1, 0]);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
    expect(followers.size).toBe(0);
  });

  it("starts a member of the relay without a waiting line at once", async () => {
    const followers = new Set<() => void>();
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord();
    const relay = send(core, MEMBERS, record, "@claude build it", "writer", { followUps: (listener) => (followers.add(listener), () => void followers.delete(listener)) });
    await core.submits(2);
    core.reply("s-2", "planned");
    // Claude works and receives the reply of the leader in its turn.
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-1", text: `${STEER_TEXT} | [@Codex] planned` });
    await settle();
    record.append("owner", "also add a README");
    for (const listener of [...followers]) listener();
    await core.submits(5);
    expect(core.submitted.slice(3).sort((a, b) => a.session.localeCompare(b.session))).toEqual([
      { session: "s-1", text: `${OWNER_INJECT_TEXT} | [@owner] also add a README` },
      { session: "s-2", text: LINE("[@owner] also add a README") },
    ]);
    core.reply("s-2", "noted");
    await core.submits(6);
    core.reply("s-1", "built, readme added");
    // The leader takes a turn for the reply of Claude.
    await core.submits(7);
    expect(core.submitted[6].session).toBe("s-2");
    core.reply("s-2", "end");
    await relay;
    expect(core.submitted).toHaveLength(7);
  });

  it("goes into a working session with agents.session.sendnow when it declares sendNow, else with agents.session.send", async () => {
    for (const sendNow of [true, false]) {
      const followers = new Set<() => void>();
      const core = mockCore([{ ...IDLE("s-l"), ...(sendNow ? { input: { steer: "\r", sendNow: "\x18\x13" } } : {}) }, IDLE("s-1"), IDLE("s-2")], { manual: true });
      const record = leaderRecord();
      const relay = lead(core, record, "build it", { followUps: (listener) => (followers.add(listener), () => void followers.delete(listener)) });
      await core.submits(1);
      record.append("owner", "use port 4000");
      for (const listener of [...followers]) listener();
      await core.submits(2);
      expect(core.submitted[1]).toEqual({ session: "s-l", text: `${OWNER_INJECT_TEXT} | [@owner] use port 4000` });
      expect(core.commands[1]).toBe(sendNow ? "agents.session.sendnow" : "agents.session.send");
      core.reply("s-l", "done on 4000");
      await relay;
      expect(core.submitted).toHaveLength(2);
    }
  });
});

// The question mark of C241 replaces the status continue of an answer at the end of a conversation (review 5 §2.4): a member whose last
// reply of the relay asks the owner with a section `@owner?:` holds the conversation for the owner (docs/spec/room.md#settling).
describe("the end line of a conversation that waits for the owner", () => {
  it("ends with the line that waits for the owner and names each member whose last reply asks the owner", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 @W2 pick the engine");
    await core.submits(3);
    core.reply("s-1", "@owner?: may I use the paid engine?");
    core.reply("s-2", "@owner: done");
    await settle();
    // The lines of W1 and W2 went into the running turn of the leader, which ends with one reply.
    core.reply("s-l", "@owner?: which release date?");
    await relay;
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation waits for the owner to answer @Lead, @W1" });
  });

  it("settles when the question of a member was answered by a later owner line, or a reply only addresses the owner", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const followUps = new Set<() => void>();
    const relay = lead(core, record, "@W1 go", { followUps: (listener) => (followUps.add(listener), () => void followUps.delete(listener)) });
    await core.submits(2);
    core.reply("s-1", "@owner?: may I?");
    await settle();
    record.append("owner", "yes");
    for (const listener of [...followUps]) listener();
    await settle();
    core.reply("s-l", "@owner: ok");
    await settle();
    // Every turn that is still open ends with a reply that mentions no worker, so the conversation ends.
    let ended = false;
    void relay.finally(() => (ended = true));
    for (let round = 0; round < 10 && !ended; round += 1) {
      for (const session of ["s-1", "s-l"]) if (core.harvester.awaiting(session)) core.reply(session, "@owner: fine");
      await settle();
    }
    await relay;
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });
});

describe("a relay with a leader (docs/spec/room.md#leader)", () => {
  it("starts the leader alone, starts the workers that a leader reply mentions together, and appends each reply when it is read", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "build a game");
    await core.submits(1);
    expect(core.submitted[0].session).toBe("s-l");
    core.reply("s-l", "@W1 build the server | @W2 build the client");
    await core.submits(3);
    expect(sessions(core, 1)).toEqual(["s-1", "s-2"]);
    // A worker receives the owner line and the leader line that mentions it, and nothing else.
    expect(core.submitted[1].text).toContain("[@owner] build a game");
    core.reply("s-2", "client done");
    // The reply joins the record when it is read, and the leader reads it in a turn while W1 still works.
    await core.submits(4);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "w2", text: "client done" });
    expect(core.submitted[3]).toEqual({ session: "s-l", text: LINE("[@w2] client done") });
    core.reply("s-l", "client merged");
    await settle();
    core.reply("s-1", "server done");
    await core.submits(5);
    expect(core.submitted[4]).toEqual({ session: "s-l", text: LINE("[@w1] server done") });
    core.reply("s-l", "merged");
    await relay;
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
    // The replies of the workers mention no worker, so no worker received the line of the other.
    expect(core.submitted.filter((entry) => entry.session === "s-1").map((entry) => entry.text).join(" ")).not.toContain("client done");
  });

  it("an owner line during the turn of the leader goes into that turn, and the leader takes no turn after it", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "plan it");
    await core.submits(1);
    // A room line that the leader has not been sent goes into its turn (C197).
    record.append("clubhouse", "a room line");
    await core.submits(2);
    expect(core.submitted[1]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@clubhouse] a room line` });
    core.reply("s-l", "thinking");
    await relay;
    expect(core.submitted).toHaveLength(2);
  });

  it("gives the leader a line for a report of a worker, which a reply does not carry (docs/spec/room.md#work-reports)", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 build it");
    await core.submits(2);
    core.reply("s-l", "planned");
    await settle();
    record.append("w1", "(report) changed src/api.ts");
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-l", text: LINE("[@w1] (report) changed src/api.ts") });
    core.reply("s-l", "noted");
    await settle();
    core.reply("s-1", "built");
    await core.submits(4);
    expect(core.submitted[3]).toEqual({ session: "s-l", text: LINE("[@w1] built") });
    core.reply("s-l", "end");
    await relay;
    expect(core.submitted).toHaveLength(4);
  });
});

// C95 (docs/spec/room.md#mentions): `@all` addresses every checked member; only the owner and the leader start turns with it.
describe("@all", () => {
  it("an @all line calls every checked worker once and no unchecked member", async () => {
    const record = leaderRecord();
    record.append("w1", "@all: the server is up");
    record.append("w1", "@all: the server is up again");
    expect(await record.calls("s-2", "w2")).toEqual([0, 1]);
    expect(await record.calls("s-l", "lead")).toEqual([0, 1]);
    expect(await record.calls("s-9", "gone")).toEqual([]);
  });

  it("an owner @W2 @all starts W2, then the other workers, then the leader, at once", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "@W2 first, then @all");
    await core.submits(3);
    expect(sessions(core)).toEqual(["s-2", "s-1", "s-l"]);
    core.reply("s-2", "two");
    core.reply("s-1", "one");
    await core.submits(4);
    expect(core.submitted[3]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] two | [@w1] one` });
    core.reply("s-l", "planned");
    await relay;
    expect(core.submitted).toHaveLength(4);
  });

  it("a leader reply with @all starts every worker at once", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "go");
    await core.submits(1);
    core.reply("s-l", "@all build your part");
    await core.submits(3);
    expect(sessions(core, 1)).toEqual(["s-1", "s-2"]);
    core.reply("s-1", "one");
    await core.submits(4);
    expect(core.submitted[3].session).toBe("s-l");
    core.reply("s-2", "two");
    // The reply of W2 arrives during the turn of the leader, so it goes into that turn (C197).
    await core.submits(5);
    expect(core.submitted[4]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] two` });
    core.reply("s-l", "both merged");
    await relay;
    expect(core.submitted).toHaveLength(5);
  });

  it("a worker reply with @all: starts no worker, and the other worker reads it in its next line", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "go");
    await core.submits(1);
    core.reply("s-l", "@W1 build the server");
    await core.submits(2);
    core.reply("s-1", "@all: the server is up");
    await core.submits(3);
    expect(core.submitted[2].session).toBe("s-l");
    core.reply("s-l", "@W2 build the client");
    await core.submits(4);
    expect(core.submitted[3].session).toBe("s-2");
    expect(core.submitted[3].text).toContain("the server is up");
    core.reply("s-2", "client");
    await core.submits(5);
    core.reply("s-l", "end");
    await relay;
  });
});

// C192 (docs/spec/room.md#relay-rules): the members converse at the same time, and only the relay rules type a line into a member.
describe("relay rules", () => {
  it("an owner message types the same owner line into the mentioned workers in mention order and the leader together", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "@W2 and @W1 report");
    await core.submits(3);
    expect(sessions(core)).toEqual(["s-2", "s-1", "s-l"]);
    for (const entry of core.submitted) expect(entry.text).toBe(LINE("[@owner] @W2 and @W1 report"));
    core.reply("s-1", "one");
    await settle();
    core.reply("s-2", "two");
    await settle();
    core.reply("s-l", "planned");
    expect((await relay).map((reply) => reply.text)).toEqual(["one", "two", "planned"]);
  });

  it("a reply that mentions a working member goes into its turn, without waiting for other members (C197)", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "@W1 build the server and @W2 the client");
    await core.submits(3);
    core.reply("s-1", "@W2 the server listens on 8080");
    await core.submits(5);
    expect(core.submitted.slice(3).sort((a, b) => a.session.localeCompare(b.session))).toEqual([
      { session: "s-2", text: `${STEER_TEXT} | [@w1] @W2 the server listens on 8080` },
      { session: "s-l", text: `${STEER_TEXT} | [@w1] @W2 the server listens on 8080` },
    ]);
    core.reply("s-2", "client half done");
    await core.submits(6);
    expect(core.submitted[5]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] client half done` });
    // A leader reply that mentions W2 twice, while W2 has no waiting line, gives W2 one line.
    core.reply("s-l", "@W2 use 8080 | @W2 and add tests");
    await core.submits(7);
    expect(core.submitted[6]).toEqual({ session: "s-2", text: LINE("[@lead] @W2 use 8080 | @W2 and add tests") });
    core.reply("s-2", "tests added");
    await core.submits(8);
    expect(core.submitted[7].session).toBe("s-l");
    core.reply("s-l", "end");
    await relay;
    expect(core.bound.record!.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });

  it("a failed member types no further line, lets the other turns end, and rejects with the first failure in time order", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 and @W2 go");
    relay.catch(() => {});
    await core.submits(3);
    // W2 fails first, W1 after it, although W1 comes first in the group.
    core.vanish("s-2");
    await settle();
    core.reply("s-l", "@W2 retry");
    await settle();
    expect(record.lines.at(-1)).toMatchObject({ speaker: "lead", text: "@W2 retry" });
    core.vanish("s-1");
    await expect(relay).rejects.toThrow("member w2: session s-2 ended");
    expect(core.submitted).toHaveLength(3);
  });

  it("types nothing into a blocked session until core.sessions shows it not blocked", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "@W1 build it");
    await core.submits(2);
    core.setState("s-l", "blocked");
    core.reply("s-1", "@Lead built");
    await settle();
    expect(core.submitted).toHaveLength(2);
    expect(core.status.read().waiting).toContainEqual({ member: "lead", session: "s-l", step: "turn", program: "blocked" });
    core.setState("s-l", "working");
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w1] @Lead built` });
    core.reply("s-l", "ok");
    await relay;
    expect(core.submitted).toHaveLength(3);
  });

  it("reads a line that core accepted after the turn ended as the start of the next turn, so no line is lost", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const execute = core.ports.commands.execute;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    core.ports.commands.execute = async (name, params) => {
      if (String(params.text).startsWith(STEER_TEXT)) await gate;
      return execute(name, params);
    };
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 build it");
    await core.submits(2);
    core.reply("s-1", "@Lead built");
    await settle();
    core.reply("s-l", "ok");
    await settle();
    release();
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w1] @Lead built` });
    // The leader takes the line as a new turn, and its reply ends the conversation.
    core.reply("s-l", "merged");
    await relay;
    expect(record.lines.filter((line) => line.speaker === "lead").map((line) => line.text)).toEqual(["ok", "merged"]);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });
});
