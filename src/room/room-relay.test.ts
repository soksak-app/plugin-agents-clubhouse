// The message relay of the room (C5) over the members' owned sessions: each member receives every room record line that it has not
// received (docs/spec/room.md#room-record), the turns of different members run at the same time (docs/spec/room.md#relay-rules), and each
// member delivers its answer with the declared answer command (docs/spec/room.md#answer). The mock core answers with the declared shapes and moves a session through idle, working and idle
// as core would; the member of a session runs the answer command during its turn, before its program reports idle.
import { formatISO } from "date-fns";
import { describe, expect, it } from "vitest";
import { EMPTY_TURN_TEXT, STEER_TEXT, TURN_RULE, TurnStopped, relayMessage, type ConversationBound, type RelayGroupMember, type RelayPorts } from "./room-relay";
import { createRoomRecord, leaderRoute, settledRelay, type RoomRecord } from "./room-record";
import { createSubmitQueue } from "./submit-queue";
import { createAnswerChannel } from "./answer";
import { createConversationStatus } from "./conversation-status";
import { OWNER_INJECT_TEXT } from "./work-reports";

// A session of the mock core: its program state and the input that core.sessions lists (core F1972), `{steer}` by default.
interface MockSession { session: string; program: { state: "idle" | "working" | "blocked" } | null; input?: { steer: string; sendNow?: string } }

function mockCore(
  initial: MockSession[],
  options: { stuckOn?: string; vanishOn?: string; manual?: boolean; replies?: Record<string, string | null>; script?: Record<string, string[]>; restored?: { turn: string; session: string; member: string; count: number }[] } = {},
) {
  let sessions: MockSession[] = initial.map((entry) => ({ input: { steer: "\r" }, ...entry }));
  const listeners = new Set<(value: unknown) => void>();
  const submitted: { session: string; text: string }[] = [];
  // The command of each accepted line, in the order of submitted.
  const commands: string[] = [];
  const waiters: { count: number; resolve: () => void }[] = [];
  let next = 0;
  // The record whose delivered numbers the answers raise; send binds it.
  const bound: { record: RoomRecord | null } = { record: null };
  const answers = createAnswerChannel({
    newTurn: () => `t-${++next}`,
    restored: options.restored,
    delivered: (session, count) => bound.record?.markDelivered(session, count),
    restoredAnswer: () => {},
    changed: () => {},
  });
  // The open turn token of each session, which the relayed line carries.
  const turns = new Map<string, string>();
  // Resolves when the given number of lines has been submitted, so a test reads the submits of parallel turns without a timer.
  const submits = (count: number) => new Promise<void>((resolve) => (submitted.length >= count ? resolve() : waiters.push({ count, resolve })));
  const publish = () => { for (const listener of [...listeners]) listener(sessions.map((entry) => ({ ...entry }))); };
  const setState = (session: string, state: "idle" | "working" | "blocked") => {
    sessions = sessions.map((entry) => (entry.session === session ? { ...entry, program: { state } } : entry));
    publish();
  };
  // The member runs the answer command, unless its reply is null, and then its program reports idle.
  const finish = (session: string) => {
    const scripted = options.script?.[session]?.shift();
    const reply = scripted ?? (options.replies && session in options.replies ? options.replies[session] : `answer of ${session}`);
    if (reply !== null) answers.deliver({ status: "settled", turn: turns.get(session)!, text: reply, index: `index of ${session}` });
    setState(session, "idle");
  };
  // The conversation status of the room is the tracker of the awaited members (docs/spec/room.md#conversation-status).
  const status = createConversationStatus([], () => sessions.map((entry) => ({ ...entry })), () => []);
  const ports: RelayPorts = {
    waiting: status.waiting,
    commands: {
      execute: async (name, params) => {
        const session = params.session as string;
        if (name === "core.session.send" || name === "core.session.sendnow") {
          const text = params.text as string;
          if (name === "core.session.sendnow" && sessions.find((entry) => entry.session === session)?.input?.sendNow === undefined) {
            throw new Error(`session ${session} declares no sendNow input`);
          }
          const token = /\[@clubhouse\] turn (\S+)$/.exec(text);
          if (token) turns.set(session, token[1]);
          submitted.push({ session, text });
          commands.push(name);
          for (const waiter of waiters) if (submitted.length >= waiter.count) waiter.resolve();
          // A line without a token arrives during the open turn of the session, which the member answers in that turn (C197).
          if (!token) return {};
          setState(session, "working");
          if (options.vanishOn === session) {
            sessions = sessions.filter((entry) => entry.session !== session);
            publish();
          } else if (options.stuckOn !== session && !options.manual) {
            // The turn ends in the next macrotask, after every microtask of the submit.
            setImmediate(() => finish(session));
          }
          return {};
        }
        throw new Error(`unexpected command ${name}`);
      },
    },
    answers,
    // A test of a member without an open session replaces it (docs/spec/room.md#receivers).
    open: async (member) => {
      throw new Error(`unexpected open of ${member.id}`);
    },
    // Replaced below by the submit queue over these ports, so a test that replaces execute changes the submits too.
    lines: null as never,
    surface: "room-1",
    persisted: () => Promise.resolve(),
    sessions: () => sessions.map((entry) => ({ ...entry })),
    watchSessions: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  ports.lines = createSubmitQueue(ports);
  // The member runs the answer command with the status; its program state stays as it is (docs/spec/room.md#turn-end).
  const answer = (session: string, status: "continue" | "settled", text = `answer of ${session}`) =>
    answers.deliver({ status, turn: turns.get(session)!, text, index: `index of ${session}` });
  // The session leaves core.sessions, as when its tab closes.
  const vanish = (session: string) => {
    sessions = sessions.filter((entry) => entry.session !== session);
    publish();
  };
  return { ports, submitted, commands, submits, finish, status, bound, setState, answer, vanish };
}

// A conversation bound that never ends a relay early, without its leader; `open` names the leader of the group.
const OPEN: Omit<ConversationBound, "leader"> = { stopped: () => false, accepted: () => {} };
const open = (leader: string): ConversationBound => ({ ...OPEN, leader });

const WORKING_ALL = (session: string): MockSession => ({ session, program: { state: "working" } });

const IDLE = (session: string): MockSession => ({ session, program: { state: "idle" } });

const MEMBERS = [{ id: "reviewer", name: "Claude", session: "s-1" }, { id: "writer", name: "Codex", session: "s-2" }];
const THREE = [...MEMBERS, { id: "tester", name: "Tester", session: "s-3" }];
const nameOf = (speaker: string): string => (speaker === "owner" ? "owner" : (THREE.find((member) => member.id === speaker)?.name ?? speaker));

// The record of a room after message.send accepted the message: the line of the owner is its last line.
function roomRecord(...messages: string[]): RoomRecord {
  const record = createRoomRecord([], {}, nameOf, () => {});
  for (const message of messages) record.append("owner", message);
  return record;
}

// Accepts the message as message.send does, then relays it; the leader is the last member unless one is given.
function send(
  core: { ports: RelayPorts; bound: { record: RoomRecord | null } },
  members: RelayGroupMember[],
  record: RoomRecord,
  message: string,
  leader = members.at(-1)!.id,
) {
  core.bound.record = record;
  record.append("owner", message);
  return settledRelay(record, (accepted) => relayMessage(core.ports, members, message, record, { ...OPEN, accepted, leader }));
}

// The record lines that the lines of a session carried, in order: each turn line without its preface, its turn rule and its token, and
// each line during a turn without its preface (C197).
function carriedLines(submitted: { session: string; text: string }[], session: string): string[] {
  return submitted
    .filter((entry) => entry.session === session)
    .flatMap((entry) => {
      const parts = entry.text.split(" | ");
      return /\| \[@clubhouse\] turn \S+$/.test(entry.text) ? parts.slice(1, -2) : parts.slice(1);
    });
}

describe("delivery by typing (C206)", () => {
  it("types the turn line of a member that holds a token kept from before a restart at once, instead of waiting for that token", async () => {
    const core = mockCore([IDLE("s-1")], { restored: [{ turn: "kept-1", session: "s-1", member: "reviewer", count: 0 }] });
    const relay = relayMessage(core.ports, [MEMBERS[0]], "BETA", roomRecord("BETA"), open("reviewer"));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-1"]);
    expect(core.submitted[0].text).toContain("[@owner] BETA");
    expect((await relay).map((answer) => answer.text)).toEqual(["answer of s-1"]);
  });
});

describe("relayMessage one member at a time", () => {
  it("answers a reply of 451 lines, much taller than the member tab, whole and unchanged", async () => {
    const reply = Array.from({ length: 451 }, (_, index) => `row ${index}`).join("\n");
    const core = mockCore([IDLE("s-1")], { replies: { "s-1": reply } });
    const answers = await relayMessage(core.ports, [MEMBERS[0]], "hello", roomRecord("hello"), open("reviewer"));
    expect(answers).toMatchObject([{ id: "reviewer", text: reply, status: "settled" }]);
  });

  it("keeps the turn open when the program reports idle without an answer, and conversation.stop ends it (docs/spec/room.md#turn-end)", async () => {
    const stops = new Set<() => void>();
    let stopped = false;
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { replies: { "s-1": null } });
    const record = roomRecord("hi");
    const relay = relayMessage(core.ports, MEMBERS, "hi", record, {
      stopped: () => stopped,
      accepted: () => {},
      stopping: (listener) => (stops.add(listener), () => void stops.delete(listener)),
      leader: "reviewer",
    });
    await core.submits(1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(core.status.read().waiting).toEqual([{ member: "reviewer", session: "s-1", step: "answer", program: "idle" }]);
    stopped = true;
    for (const listener of [...stops]) listener();
    expect(await relay).toEqual([]);
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-1"]);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation ended: the owner stopped it" });
    expect(core.status.read().waiting).toEqual([]);
  });

  it("closes the turn after the answer, so a later answer of the same session is refused", async () => {
    const core = mockCore([IDLE("s-1")]);
    await relayMessage(core.ports, [MEMBERS[0]], "hi", roomRecord("hi"), open("reviewer"));
    expect(() => core.ports.answers.deliver({ status: "settled", turn: "t-1", text: "again", index: "again" })).toThrow("turn t-1 is not an open turn of this room");
  });

  it("waits for a blocked member to leave the block, shows the wait with the step turn, and then relays (docs/spec/room.md#turn-end)", async () => {
    const core = mockCore([{ session: "s-1", program: { state: "blocked" } }]);
    const relay = relayMessage(core.ports, [MEMBERS[0]], "hi", roomRecord("hi"), open("reviewer"));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(core.submitted).toEqual([]);
    expect(core.status.read().waiting).toEqual([{ member: "reviewer", session: "s-1", step: "turn", program: "blocked" }]);
    core.setState("s-1", "idle");
    expect((await relay).map((answer) => answer.text)).toEqual(["answer of s-1"]);
    expect(core.status.read().waiting).toEqual([]);
  });

  it("conversation.stop ends the wait for a blocked member and records the stop", async () => {
    const stops = new Set<() => void>();
    let stopped = false;
    const core = mockCore([{ session: "s-1", program: { state: "blocked" } }]);
    const record = roomRecord("hi");
    const relay = relayMessage(core.ports, [MEMBERS[0]], "hi", record, {
      stopped: () => stopped,
      accepted: () => {},
      stopping: (listener) => (stops.add(listener), () => void stops.delete(listener)),
      leader: "reviewer",
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    stopped = true;
    for (const listener of [...stops]) listener();
    expect(await relay).toEqual([]);
    expect(core.submitted).toEqual([]);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation ended: the owner stopped it" });
    expect(core.status.read().waiting).toEqual([]);
  });

  it("fails with the reason when the session leaves core.sessions during its turn", async () => {
    const core = mockCore([IDLE("s-1")], { vanishOn: "s-1" });
    await expect(relayMessage(core.ports, [MEMBERS[0]], "hi", roomRecord("hi"), open("reviewer"))).rejects.toThrow("session s-1 is not open");
  });

  it("rejects with the member and the refusal of core when a submit is refused", async () => {
    const core = mockCore([IDLE("s-1")]);
    core.ports.commands.execute = async () => { throw new Error("core.session.send text must not contain CR or LF"); };
    await expect(relayMessage(core.ports, [MEMBERS[0]], "hi", roomRecord("hi"), open("reviewer"))).rejects.toThrow(
      "member reviewer: core.session.send text must not contain CR or LF",
    );
  });
});

describe("relayMessage waiting (docs/spec/room.md#conversation-status)", () => {
  it("names each member at the answer step from its submit until its answer arrives", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { manual: true });
    const relay = relayMessage(core.ports, THREE, "@all hi", roomRecord("@all hi"), open("tester"));
    await core.submits(3);
    expect(core.status.read().waiting).toEqual([
      { member: "reviewer", session: "s-1", step: "answer", program: "working" },
      { member: "writer", session: "s-2", step: "answer", program: "working" },
      { member: "tester", session: "s-3", step: "answer", program: "working" },
    ]);
    core.finish("s-1");
    // The turn of s-1 ends in the continuations of the answer; the next macrotask runs after them.
    await new Promise((resolve) => setImmediate(resolve));
    expect(core.status.read().waiting.map((entry) => entry.member)).toEqual(["writer", "tester"]);
    core.finish("s-2");
    await new Promise((resolve) => setImmediate(resolve));
    // The leader received the answers that arrived during its turn in that turn (C197), so its answer ends the last wait.
    expect(core.status.read().waiting).toEqual([{ member: "tester", session: "s-3", step: "answer", program: "working" }]);
    core.finish("s-3");
    await relay;
    expect(core.status.read().waiting).toEqual([]);
  });

  it("ends the wait of a failed turn", async () => {
    const core = mockCore([IDLE("s-1")], { vanishOn: "s-1" });
    await expect(relayMessage(core.ports, [MEMBERS[0]], "hi", roomRecord("hi"), open("reviewer"))).rejects.toThrow("member reviewer");
    expect(core.status.read().waiting).toEqual([]);
  });
});

describe("relayMessage (docs/spec/room.md#receivers)", () => {
  const LINE = (records: string, token: string) =>
    `[@clubhouse] 네 차례야. 아래는 네가 아직 못 본 기록이야. | ${records} | [@clubhouse] ${TURN_RULE} | [@clubhouse] turn ${token}`;

  it("a message without a mention goes to the leader alone", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")]);
    const answers = await relayMessage(core.ports, MEMBERS, "hello", roomRecord("hello"), open("writer"));
    expect(core.submitted).toEqual([{ session: "s-2", text: LINE("[@owner] hello", "t-1") }]);
    expect(answers.map((answer) => answer.id)).toEqual(["writer"]);
  });

  it("the mentioned workers and the leader start at once in mention order, and the leader receives their answers during its turn", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")]);
    await relayMessage(core.ports, THREE, "@codex first, then @claude", roomRecord("@codex first, then @claude"), open("tester"));
    expect(core.submitted).toEqual([
      { session: "s-2", text: LINE("[@owner] @codex first, then @claude", "t-1") },
      { session: "s-1", text: LINE("[@owner] @codex first, then @claude", "t-2") },
      { session: "s-3", text: LINE("[@owner] @codex first, then @claude", "t-3") },
      // Without a leader every line is addressed to every member, so Claude, which still works, receives the answer of Codex too.
      { session: "s-1", text: `${STEER_TEXT} | [@Codex] answer of s-2` },
      { session: "s-3", text: `${STEER_TEXT} | [@Codex] answer of s-2` },
      { session: "s-3", text: `${STEER_TEXT} | [@Claude] answer of s-1` },
    ]);
  });

  it("a mention of the leader starts the leader once, with the other mentioned members", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")]);
    await relayMessage(core.ports, THREE, "@tester and @claude", roomRecord("@tester and @claude"), open("tester"));
    // The second turn of the leader reads the answer of Claude.
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-1", "s-3", "s-3"]);
  });

  it("an earlier answer of several lines reaches the leader as one line", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { replies: { "s-1": "one\ntwo" } });
    await relayMessage(core.ports, MEMBERS, "@claude hello", roomRecord("@claude hello"), open("writer"));
    expect(core.submitted[2]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Claude] one two` });
  });

  it("an owner @all: a failed turn lets the other open turns end and rejects with its failure", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { vanishOn: "s-1" });
    await expect(relayMessage(core.ports, THREE, "@all hi", roomRecord("@all hi"), open("tester"))).rejects.toThrow("member reviewer:");
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-1", "s-2", "s-3"]);
  });

  it("an owner @all: types into a working member at once and waits for a blocked member to leave the block", async () => {
    const core = mockCore([{ session: "s-1", program: { state: "blocked" } }, { session: "s-2", program: { state: "working" } }, IDLE("s-3")]);
    const relay = relayMessage(core.ports, THREE, "@all hi", roomRecord("@all hi"), open("tester"));
    await core.submits(2);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(core.submitted.map((entry) => entry.session).slice(0, 2)).toEqual(["s-2", "s-3"]);
    expect(core.submitted.map((entry) => entry.session)).not.toContain("s-1");
    core.setState("s-1", "idle");
    const ids = (await relay).map((answer) => answer.id);
    expect(new Set(ids)).toEqual(new Set(["reviewer", "writer", "tester"]));
  });

  // C142 (docs/spec/room.md#receivers): a member opens its session at its first turn, before its turn line.
  it("opens the session of the leader without one before its turn line, and submits the line to the opened session", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")]);
    const opened: string[] = [];
    core.ports.open = async (member) => {
      opened.push(member.id);
      return "s-2";
    };
    const group = [MEMBERS[0], { ...MEMBERS[1], session: null }];
    const answers = await relayMessage(core.ports, group, "hello", roomRecord("hello"), open("writer"));
    expect(opened).toEqual(["writer"]);
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-2"]);
    expect(answers.map((answer) => answer.id)).toEqual(["writer"]);
  });

  it("opens the session of a worker that an answer of the leader mentions only when its turn starts", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { script: { "s-3": ["@claude look", "done"] } });
    const opened: string[] = [];
    core.ports.open = async (member) => {
      opened.push(`${member.id} after ${core.submitted.length} submits`);
      return "s-1";
    };
    const group = [{ ...THREE[0], session: null }, { ...THREE[1], session: null }, THREE[2]];
    await relayMessage(core.ports, group, "plan it", roomRecord("plan it"), open("tester"));
    expect(opened).toEqual(["reviewer after 1 submits"]);
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-3", "s-1", "s-3"]);
  });

  it("rejects with the reason of the open and submits nothing when a member does not start, so the owner line is withdrawn", async () => {
    const core = mockCore([IDLE("s-1")]);
    core.ports.open = async (member) => {
      throw new Error(`member ${member.id}: the account claude has no login; log in to it in the settings of the agents plugin and send again`);
    };
    const record = roomRecord();
    await expect(send(core, [MEMBERS[0], { ...MEMBERS[1], session: null }], record, "hi")).rejects.toThrow("member writer: the account claude has no login; log in to it in the settings of the agents plugin and send again");
    expect(core.submitted).toEqual([]);
    expect(record.lines).toEqual([]);
  });
});

// C151 (docs/spec/room.md#commands): a stop during the open of a member ends the conversation as a stop, not as a failure.
describe("a stop while a member opens", () => {
  it("ends the conversation with the stop line when the open rejects with TurnStopped", async () => {
    const core = mockCore([IDLE("s-1")]);
    core.ports.open = async () => {
      throw new TurnStopped();
    };
    const record = roomRecord("hi");
    const answers = await relayMessage(core.ports, [{ ...MEMBERS[0], session: null }], "hi", record, open("reviewer"));
    expect(answers).toEqual([]);
    expect(core.submitted).toEqual([]);
    expect(record.lines.map((line) => line.text).at(-1)).toBe("the conversation ended: the owner stopped it");
  });
});

// C143-2 (docs/spec/room.md#mentions): a turn line whose unreceived lines exceed the bound names the left-out lines and where to read them.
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
      `[@clubhouse] 네 차례야. 아래는 네가 아직 못 본 기록이야. | [@clubhouse] 1 earlier lines for you, entries 0 to 0 of the conversation from ${time} to ${time}, are not in this line; read them with sok status soksak-plugin-agents-clubhouse.conversation --surface room-1 | [@owner] ${long} | [@owner] now this | [@clubhouse] ${TURN_RULE} | [@clubhouse] turn t-1`,
    );
  });
});

describe("the room record across turns (docs/spec/room.md#room-record)", () => {
  it("each member receives every line that it did not speak once and in record order, in its turn lines and in the lines during its turns", async () => {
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
      // Each answer raised delivered to sent.
      expect(record.delivered()[member.session], member.id).toBe(sent);
    }
    // Each message starts the three members, and no member takes a turn after its own: the answers of the others are sent into its turn.
    expect(core.submitted.filter((entry) => /turn t-\d+$/.test(entry.text))).toHaveLength(6);
  });

  it("the owner mentions B in the group A, B, C with the leader C: B and C start at once, and C receives the answer of B during its turn (docs/spec/room.md#mentions)", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")]);
    const record = roomRecord();
    await send(core, THREE, record, "@Codex 정리해 줘.");
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-2", "s-3", "s-3"]);
    expect(core.submitted[2].text).toBe(`${STEER_TEXT} | [@Codex] answer of s-2`);
  });

  it("a send whose submit core refused leaves no owner line, so repeated refused sends leave none", async () => {
    const core = mockCore([IDLE("s-1")]);
    core.ports.commands.execute = async () => { throw new Error("core.session.send refused"); };
    const record = roomRecord();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(send(core, [MEMBERS[0]], record, "same message")).rejects.toThrow("member reviewer: core.session.send refused");
    }
    expect(record.lines).toMatchObject([]);
    expect(record.delivered()).toEqual({});
  });

  it("a send whose submit core accepted keeps the owner line and appends the failure line, and the delivered number stays without an answer", async () => {
    const core = mockCore([IDLE("s-1")], { vanishOn: "s-1" });
    const record = roomRecord();
    await expect(send(core, [MEMBERS[0]], record, "hello")).rejects.toThrow("member reviewer: session s-1 is not open");
    expect(record.lines).toMatchObject([
      { speaker: "owner", text: "hello" },
      { speaker: "clubhouse", text: "the relay failed: member reviewer: session s-1 is not open" },
    ]);
    expect(record.delivered()).toEqual({});
  });

  it("a send that fails after an answer keeps the owner line, the answers that arrived and the failure line", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { vanishOn: "s-2" });
    const record = roomRecord();
    await expect(send(core, MEMBERS, record, "@claude hello")).rejects.toThrow("member writer");
    expect(record.lines.map((line) => line.speaker)).toEqual(["owner", "reviewer", "clubhouse"]);
  });

  it("records each answer with the index sentence that the member delivered (docs/spec/room.md#index-sentence)", async () => {
    const core = mockCore([IDLE("s-1")]);
    const record = roomRecord();
    await send(core, [MEMBERS[0]], record, "hello");
    expect(record.lines.map((line) => [line.speaker, line.index])).toEqual([["owner", null], ["reviewer", "index of s-1"], ["clubhouse", null]]);
  });
});

describe("the conversation of the members (docs/spec/room.md#conversation)", () => {
  it("relays to each member that an answer mentions, with the lines it has not received, until no answer mentions", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2"), IDLE("s-3")], { manual: true });
    const record = roomRecord();
    const relay = send(core, THREE, record, "@claude start");
    const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
    // Claude and the leader Tester take the turns of the message at once.
    await core.submits(2);
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-1", "s-3"]);
    core.answer("s-1", "continue", "@Codex and @tester, your view?");
    // Codex starts at once; the leader still works, so the answer is sent into its open turn (C197).
    await core.submits(4);
    expect(core.submitted[2]).toEqual({ session: "s-3", text: `${STEER_TEXT} | [@Claude] @Codex and @tester, your view?` });
    expect(core.submitted[3].text).toBe(`[@clubhouse] 네 차례야. 아래는 네가 아직 못 본 기록이야. | [@owner] @claude start | [@Claude] @Codex and @tester, your view? | [@clubhouse] ${TURN_RULE} | [@clubhouse] turn t-3`);
    await tick();
    core.answer("s-3", "settled", "fine");
    await core.submits(5);
    expect(core.submitted[4]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Tester] fine` });
    await tick();
    core.answer("s-2", "settled", "@Claude I disagree");
    // Claude, mentioned without an open turn, and the leader, with a line it has not received, take turns at once.
    await core.submits(7);
    expect(core.submitted[5].text).toBe(`[@clubhouse] 네 차례야. 아래는 네가 아직 못 본 기록이야. | [@Tester] fine | [@Codex] @Claude I disagree | [@clubhouse] ${TURN_RULE} | [@clubhouse] turn t-4`);
    expect(core.submitted[6].text).toBe(`[@clubhouse] 네 차례야. 아래는 네가 아직 못 본 기록이야. | [@Codex] @Claude I disagree | [@clubhouse] ${TURN_RULE} | [@clubhouse] turn t-5`);
    core.answer("s-1", "settled", "agreed");
    await core.submits(8);
    expect(core.submitted[7]).toEqual({ session: "s-3", text: `${STEER_TEXT} | [@Claude] agreed` });
    await tick();
    core.answer("s-3", "settled", "done");
    const answers = await relay;
    expect(answers.map((answer) => [answer.id, answer.text])).toEqual([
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
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { script: { "s-1": ["@claude thinks, @nobody knows, @Tester is away"] } });
    const answers = await send(core, MEMBERS, roomRecord(), "@claude go");
    // Claude and the leader Codex take the turns of the message; the answer of Claude starts no turn, and the leader receives it during its turn.
    expect(answers.map((answer) => answer.id)).toEqual(["reviewer", "writer"]);
    expect(core.submitted).toHaveLength(3);
    expect(core.submitted[2]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Claude] @claude thinks, @nobody knows, @Tester is away` });
  });

  it("sends an answer that mentions a working member into its open turn, and gives it no turn after that turn (C197)", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = send(core, MEMBERS, roomRecord(), "@claude everyone");
    await core.submits(2);
    core.answer("s-1", "continue", "@codex your turn");
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Claude] @codex your turn` });
    await new Promise<void>((resolve) => setImmediate(resolve));
    core.answer("s-2", "settled", "done");
    expect((await relay).map((answer) => answer.id)).toEqual(["reviewer", "writer"]);
    expect(core.submitted).toHaveLength(3);
  });

  // C196 (docs/spec/room.md#conversation): the room has no turn limit; a conversation ends by settling, by waiting for the owner or by a stop.
  it("runs a long conversation without a turn limit until it settles", async () => {
    const pings = (from: number) => Array.from({ length: 30 }, (_, index) => `@codex ${from + index * 2}`);
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], {
      script: { "s-1": [...pings(1), "done"], "s-2": Array.from({ length: 31 }, (_, index) => `@claude ${index * 2 + 2}`) },
    });
    const record = roomRecord();
    record.append("owner", "@claude ping");
    const answers = await settledRelay(record, (accepted) =>
      relayMessage(core.ports, MEMBERS, "@claude ping", record, { stopped: () => false, accepted, leader: "writer" }),
    );
    expect(answers.length).toBeGreaterThan(60);
    expect(record.lines.some((line) => line.text.includes("limit"))).toBe(false);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
    expect(core.status.read().waiting).toEqual([]);
  });



  it("starts no turn after the owner stops it, lets the open turns end, records the stop, and resolves with the answers", async () => {
    let stopped = false;
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { script: { "s-1": ["@codex next"] } });
    const record = roomRecord("@claude hi");
    const relay = relayMessage(core.ports, MEMBERS, "@claude hi", record, { stopped: () => stopped, accepted: () => {}, leader: "writer" });
    await core.submits(2);
    stopped = true;
    const answers = await relay;
    expect(answers.map((answer) => answer.id)).toEqual(["reviewer", "writer"]);
    expect(core.submitted).toHaveLength(2);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation ended: the owner stopped it" });
    expect(core.status.read().waiting).toEqual([]);
  });

  it("records that the conversation settled when it ended by itself (docs/spec/room.md#settling)", async () => {
    const core = mockCore([IDLE("s-1")]);
    const record = roomRecord("hi");
    await relayMessage(core.ports, [MEMBERS[0]], "hi", record, { stopped: () => false, accepted: () => {}, leader: "reviewer" });
    expect(record.lines.map((line) => line.text)).toEqual(["hi", "answer of s-1", "the conversation settled"]);
  });

});

describe("the turn line names no roles (C140, docs/spec/room.md#group)", () => {
  it("states no roles, because the role of each member is the role of its definition", async () => {
    const core = mockCore([IDLE("s-1")]);
    await send(core, [MEMBERS[0]], roomRecord(), "hi");
    expect(core.submitted[0].text).toBe("[@clubhouse] 네 차례야. 아래는 네가 아직 못 본 기록이야. | [@owner] hi | [@clubhouse] answer through the room only: reply to the speakers, put a message to the owner in @owner:, end every step with the single text . and nothing else, also while background work runs | [@clubhouse] turn t-1");
  });
});

describe("the turn rule (docs/spec/room.md#room-protocol)", () => {
  it("each turn line states that the member says everything through the room", async () => {
    const core = mockCore([IDLE("s-1")]);
    await send(core, [MEMBERS[0]], roomRecord(), "hi");
    expect(core.submitted[0].text).toContain(`[@clubhouse] ${TURN_RULE} | [@clubhouse] turn t-1`);
    expect(TURN_RULE).toBe("answer through the room only: reply to the speakers, put a message to the owner in @owner:, end every step with the single text . and nothing else, also while background work runs");
  });
});

describe("the times of the record (docs/spec/room.md#timing)", () => {
  it("records the time of each line and the time from the submit of the turn line to the answer", async () => {
    let clock = 0;
    const core = mockCore([IDLE("s-1")]);
    const record = createRoomRecord([], {}, (speaker) => (speaker === "reviewer" ? "Claude" : speaker), () => {}, {}, () => (clock += 100));
    record.append("owner", "hi");
    await relayMessage(core.ports, [MEMBERS[0]], "hi", record, open("reviewer"));
    const answer = record.lines.find((line) => line.speaker === "reviewer")!;
    expect(record.lines[0].at).toBe(100);
    expect(answer.elapsedMs).toBe(100);
    expect(answer.at).toBeGreaterThan(record.lines[0].at!);
  });
});

describe("an owner line during a relay (docs/spec/room.md#owner-follow-up)", () => {
  it("is sent into the open turn of each member once, as an owner instruction, and takes no turn after it (C197)", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord("@claude build it");
    core.bound.record = record;
    const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
    const relay = relayMessage(core.ports, MEMBERS, "@claude build it", record, open("writer"));
    await core.submits(2);
    record.append("owner", "also add a README");
    await core.submits(4);
    expect(core.submitted.slice(2)).toEqual([
      { session: "s-1", text: `${OWNER_INJECT_TEXT} | [@owner] also add a README` },
      { session: "s-2", text: `${OWNER_INJECT_TEXT} | [@owner] also add a README` },
    ]);
    await tick();
    core.finish("s-1");
    await core.submits(5);
    expect(core.submitted[4]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Claude] answer of s-1` });
    await tick();
    core.finish("s-2");
    await relay;
    const counts = core.submitted.map((entry) => entry.text.split("also add a README").length - 1);
    expect(counts).toEqual([0, 0, 1, 1, 0]);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });

  it("starts the turn of an idle member of the relay at once when the owner sends a line during the relay", async () => {
    const followers = new Set<() => void>();
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord("@claude build it");
    core.bound.record = record;
    const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
    const relay = relayMessage(core.ports, MEMBERS, "@claude build it", record, {
      ...open("writer"),
      followUps: (listener) => (followers.add(listener), () => void followers.delete(listener)),
    });
    await core.submits(2);
    core.answer("s-2", "settled", "planned");
    // Claude works on its open turn and receives the answer of the leader in it.
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-1", text: `${STEER_TEXT} | [@Codex] planned` });
    await tick();
    // The leader has no open turn while Claude works; the owner line starts its turn without waiting for Claude, and is sent into
    // the open turn of Claude.
    record.append("owner", "also add a README");
    for (const listener of [...followers]) listener();
    await core.submits(5);
    expect(core.submitted[3]).toEqual({ session: "s-1", text: `${OWNER_INJECT_TEXT} | [@owner] also add a README` });
    expect(core.submitted[4].session).toBe("s-2");
    expect(core.submitted[4].text).toContain("[@owner] also add a README");
    expect(core.ports.answers.has("s-1")).toBe(true);
    await tick();
    core.answer("s-2", "settled", "noted");
    await core.submits(6);
    expect(core.submitted[5]).toEqual({ session: "s-1", text: `${STEER_TEXT} | [@Codex] noted` });
    await tick();
    core.answer("s-1", "settled", "built, readme added");
    // The leader takes a turn for the answer of Claude.
    await core.submits(7);
    expect(core.submitted[6].session).toBe("s-2");
    core.answer("s-2", "settled", "end");
    await relay;
    expect(core.submitted).toHaveLength(7);
    expect(followers.size).toBe(0);
  });
});

describe("a turn without new lines (docs/spec/room.md#room-record)", () => {
  it("runs when the member has received every line, carries no record line, and its status settles the conversation", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")]);
    const record = roomRecord("@claude build it");
    core.bound.record = record;
    // The lines were injected while the sessions worked, so every line is sent before the turns.
    for (const member of MEMBERS) record.markSent(member.session, record.lines.length);
    const answers = await relayMessage(core.ports, MEMBERS, "@claude build it", record, open("writer"));
    // The leader receives the answer of Claude during its turn.
    expect(answers.map((answer) => answer.id)).toEqual(["reviewer", "writer"]);
    expect(core.submitted[0].text).toBe(`[@clubhouse] ${EMPTY_TURN_TEXT} | [@clubhouse] ${TURN_RULE} | [@clubhouse] turn t-1`);
    for (const entry of core.submitted) expect(entry.text).not.toContain("build it");
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });
});

// The turn lines of a conversation (docs/spec/room.md#conversation-first): the record reaches a member only in the line of its turn, a
// turn ends on its answer (docs/spec/room.md#turn-end), and no line is lost before the conversation settles.
describe("conversation first", () => {
  const WORKING = (session: string): MockSession => ({ session, program: { state: "working" } });
  const tokenLine = /\| \[@clubhouse\] turn \S+$/;

  it("submits only turn lines, each starting with the turn preface, and lines into an open turn, each starting with their preface (C197)", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { script: { "s-1": ["first of s-1"], "s-2": ["first of s-2"] } });
    const record = roomRecord("@claude build it");
    core.bound.record = record;
    await relayMessage(core.ports, MEMBERS, "@claude build it", record, open("writer"));
    expect(core.submitted.length).toBeGreaterThan(0);
    for (const entry of core.submitted) {
      if (entry.text.startsWith(STEER_TEXT)) continue;
      expect(entry.text).toMatch(tokenLine);
      expect(entry.text.startsWith("[@clubhouse] 네 차례야.")).toBe(true);
    }
    expect(core.submitted.filter((entry) => entry.text.startsWith(STEER_TEXT))).toEqual([{ session: "s-2", text: `${STEER_TEXT} | [@Claude] first of s-1` }]);
  });

  it("ends a turn on its answer while the session stays working, and types the next turn line into the working session", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord("@claude build it");
    core.bound.record = record;
    const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
    const relay = relayMessage(core.ports, MEMBERS, "@claude build it", record, open("writer"));
    await core.submits(2);
    core.answer("s-2", "settled", "@claude go on");
    // The leader mentions Claude, whose turn is open, so the answer is sent into that turn (C197).
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-1", text: `${STEER_TEXT} | [@Codex] @claude go on` });
    await tick();
    core.answer("s-1", "continue");
    // The leader takes a turn for the answer of Claude.
    await core.submits(4);
    expect(core.submitted[3].session).toBe("s-2");
    core.answer("s-2", "settled", "@claude one more");
    // The turn of Claude ended on its answer while its program still reports working, and its next turn line is typed into it.
    await core.submits(5);
    expect(core.submitted[4].session).toBe("s-1");
    expect(core.submitted[4].text).toContain("[@Codex] @claude one more");
    expect(core.ports.sessions()).toContainEqual(expect.objectContaining({ session: "s-1", program: { state: "working" } }));
    core.answer("s-1", "settled");
    await core.submits(6);
    core.answer("s-2", "settled");
    await relay;
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });

  // C114 (docs/spec/room.md#settling): a round in which no member has an unreceived line waits for the owner.
  it("waits for the owner instead of a round of empty turns when a member continues and nobody has an unreceived line", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord("check it");
    core.bound.record = record;
    const relay = relayMessage(core.ports, [MEMBERS[0]], "check it", record, open("reviewer"));
    await core.submits(1);
    core.answer("s-1", "continue", "@owner: which branch?");
    await relay;
    expect(core.submitted).toHaveLength(1);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation waits for the owner: @Claude continue" });
  });

  it("types no line into a blocked session until core.sessions shows it not blocked", async () => {
    const core = mockCore([IDLE("s-1"), { session: "s-2", program: { state: "blocked" } }], { manual: true });
    const record = roomRecord("@claude build it");
    core.bound.record = record;
    const relay = relayMessage(core.ports, MEMBERS, "@claude build it", record, open("writer"));
    await core.submits(1);
    core.answer("s-1", "settled");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-1"]);
    expect(core.status.read().waiting).toMatchObject([{ member: "writer", step: "turn" }]);
    core.setState("s-2", "working");
    await core.submits(2);
    expect(core.submitted[1].session).toBe("s-2");
    core.answer("s-2", "settled");
    await relay;
  });

  it("gives a member with an unreceived report one more turn before the conversation settles", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord("@claude build it");
    core.bound.record = record;
    const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
    const relay = relayMessage(core.ports, MEMBERS, "@claude build it", record, open("writer"));
    await core.submits(2);
    core.answer("s-1", "settled");
    // The leader receives the answer of Claude during its turn.
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-2", text: `${STEER_TEXT} | [@Claude] answer of s-1` });
    await tick();
    record.append("writer", "(report) changed src/api.ts");
    core.answer("s-2", "settled");
    // Claude, without an open turn, takes a turn for the report.
    await core.submits(4);
    expect(core.submitted[3].session).toBe("s-1");
    expect(core.submitted[3].text).toContain("[@Codex] (report) changed src/api.ts");
    core.answer("s-1", "settled");
    // The leader takes a turn for the answer of s-1 that it has not received.
    await core.submits(5);
    expect(core.submitted[4].session).toBe("s-2");
    core.answer("s-2", "settled");
    await relay;
    expect(core.submitted).toHaveLength(5);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });

  it("delivers each record line once to each member over a whole conversation", async () => {
    const core = mockCore([WORKING("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord("@claude build it");
    core.bound.record = record;
    const relay = relayMessage(core.ports, MEMBERS, "@claude build it", record, open("writer"));
    const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
    await core.submits(2);
    core.answer("s-1", "continue", "plan of s-1");
    await core.submits(3);
    await tick();
    record.append("writer", "(report) step of s-2");
    core.answer("s-2", "continue", "plan of s-2");
    await core.submits(4);
    core.answer("s-1", "settled", "done of s-1");
    await core.submits(5);
    core.answer("s-2", "settled", "done of s-2");
    await relay;
    for (const member of MEMBERS) {
      const received = core.submitted.filter((entry) => entry.session === member.session).map((entry) => entry.text).join(" | ");
      for (const line of record.lines) {
        if (line.speaker === member.id) continue;
        expect(received.split(line.text).length - 1, `${member.id}: ${line.text}`).toBeLessThanOrEqual(1);
      }
    }
    const linesOfS1 = core.submitted.filter((entry) => entry.session === "s-1").map((entry) => entry.text).join(" | ");
    for (const text of ["build it", "plan of s-2", "(report) step of s-2"]) expect(linesOfS1).toContain(text);
    expect(core.submitted.filter((entry) => entry.session === "s-2").map((entry) => entry.text).join(" | ")).toContain("plan of s-1");
  });
});


describe("a relay with a leader (docs/spec/room.md#leader)", () => {
  const TEAM = [{ id: "lead", name: "Lead", session: "s-l" }, { id: "w1", name: "W1", session: "s-1" }, { id: "w2", name: "W2", session: "s-2" }];
  const leaderRecord = () => {
    const record = createRoomRecord([], {}, (speaker) => speaker, () => {}, {}, () => 0, {},
      leaderRoute(() => "s-l", () => TEAM));
    return record;
  };

  it("starts the leader alone, starts the workers that one leader answer mentions together, and appends each answer on arrival", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    core.bound.record = record;
    record.append("owner", "build a game");
    const relay = relayMessage(core.ports, TEAM, "build a game", record, { ...OPEN, leader: "lead" });
    await core.submits(1);
    expect(core.submitted[0].session).toBe("s-l");
    core.answer("s-l", "continue", "@W1 build the server | @W2 build the client");
    await core.submits(3);
    expect(core.submitted.slice(1).map((entry) => entry.session)).toEqual(["s-1", "s-2"]);
    // A worker receives the owner line and the leader line that mentions it, and nothing else.
    expect(core.submitted[1].text).toContain("[@owner] build a game");
    core.answer("s-2", "settled", "client done");
    // The answer joins the record when it arrives, and the leader reads it in a turn while the turn of W1 still runs.
    await core.submits(4);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "w2", text: "client done" });
    expect(core.submitted[3].session).toBe("s-l");
    expect(core.submitted[3].text).toContain("client done");
    core.answer("s-l", "settled", "client merged");
    await new Promise<void>((resolve) => setImmediate(resolve));
    core.answer("s-1", "settled", "server done");
    await core.submits(5);
    expect(core.submitted[4].session).toBe("s-l");
    expect(core.submitted[4].text).toContain("server done");
    core.answer("s-l", "settled", "merged");
    await relay;
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
    // The answers of the workers mention no worker, so no worker received the line of the other.
    expect(core.submitted.filter((entry) => entry.session === "s-1").map((entry) => entry.text).join(" ")).not.toContain("client done");
  });

  // C114 (docs/spec/room.md#settling): a turn needs a line that the member has not received.
  it("gives the leader another turn when it continues with unreceived lines", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    core.bound.record = record;
    record.append("owner", "plan it");
    const relay = relayMessage(core.ports, TEAM, "plan it", record, { ...OPEN, leader: "lead" });
    await core.submits(1);
    record.append("owner", "also add tests");
    core.answer("s-l", "continue", "thinking");
    await core.submits(2);
    expect(core.submitted[1].session).toBe("s-l");
    core.answer("s-l", "settled", "done");
    await relay;
    expect(core.submitted).toHaveLength(2);
  });

  it("waits for the owner instead of an empty turn when the leader continues with nothing unreceived", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    core.bound.record = record;
    record.append("owner", "summon codex-dev");
    const relay = relayMessage(core.ports, TEAM, "summon codex-dev", record, { ...OPEN, leader: "lead" });
    await core.submits(1);
    core.answer("s-l", "continue", "@owner: codex-dev is not a definition; name another one");
    await relay;
    expect(core.submitted).toHaveLength(1);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation waits for the owner: @Lead continue" });
  });

  // C144 (docs/spec/room.md#settling): the status of the leader counts like that of every member.
  it("waits for the owner when the leader settles and a worker continues, because no answer alone settles the conversation", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    core.bound.record = record;
    record.append("owner", "build the server");
    const relay = relayMessage(core.ports, TEAM, "build the server", record, { ...OPEN, leader: "lead" });
    await core.submits(1);
    core.answer("s-l", "continue", "@W1 build the server");
    await core.submits(2);
    core.answer("s-1", "continue", "@Lead which port?");
    await core.submits(3);
    core.answer("s-l", "settled", "port 8080 is fine; I am done here");
    await relay;
    expect(core.submitted).toHaveLength(3);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation waits for the owner: @W1 continue" });
  });
});

// C95 (docs/spec/room.md#mentions): `@all` addresses every checked member; only the owner and the leader start turns with it.
describe("@all", () => {
  const TEAM = [{ id: "lead", name: "Lead", session: "s-l" }, { id: "w1", name: "W1", session: "s-1" }, { id: "w2", name: "W2", session: "s-2" }];
  const leaderRecord = () => createRoomRecord([], {}, (speaker) => speaker, () => {}, {}, () => 0, {}, leaderRoute(() => "s-l", () => TEAM));
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const lead = (core: ReturnType<typeof mockCore>, record: RoomRecord, message: string, bound: Partial<ConversationBound> = {}) => {
    core.bound.record = record;
    record.append("owner", message);
    return relayMessage(core.ports, TEAM, message, record, { ...OPEN, leader: "lead", ...bound });
  };

  it("an @all line enters the list of every checked worker once and of no unchecked member", () => {
    const record = leaderRecord();
    record.append("w1", "@all: the server is up");
    record.append("w1", "@all: the server is up again");
    expect(record.unsent("s-2", "w2")).toEqual([0, 1]);
    expect(record.unsent("s-l", "lead")).toEqual([0, 1]);
    expect(record.unsent("s-9", "gone")).toEqual([]);
  });

  it("an owner @all starts every worker and the leader at once", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@all report");
    await core.submits(3);
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-1", "s-2", "s-l"]);
    core.answer("s-1", "settled", "one");
    core.answer("s-2", "settled", "two");
    // Both answers are sent into the open turn of the leader, in one line built after both arrived (C197).
    await core.submits(4);
    expect(core.submitted[3]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w1] one | [@w2] two` });
    await tick();
    core.answer("s-l", "settled", "planned");
    await relay;
    expect(core.submitted).toHaveLength(4);
  });

  it("an owner @W2 @all starts W2, then the other workers, then the leader, at once", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W2 first, then @all");
    await core.submits(3);
    expect(core.submitted.map((entry) => entry.session)).toEqual(["s-2", "s-1", "s-l"]);
    core.answer("s-2", "settled", "two");
    core.answer("s-1", "settled", "one");
    await core.submits(4);
    expect(core.submitted[3]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] two | [@w1] one` });
    await tick();
    core.answer("s-l", "settled", "planned");
    await relay;
  });

  it("a leader answer with @all starts every worker at once", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "go");
    await core.submits(1);
    core.answer("s-l", "continue", "@all build your part");
    await core.submits(3);
    expect(core.submitted.slice(1).map((entry) => entry.session)).toEqual(["s-1", "s-2"]);
    core.answer("s-1", "settled", "one");
    // The leader takes a turn for the answer of W1 while W2 works.
    await core.submits(4);
    expect(core.submitted[3].session).toBe("s-l");
    core.answer("s-2", "settled", "two");
    // The answer of W2 arrives during that turn, so it is sent into that turn (C197).
    await core.submits(5);
    expect(core.submitted[4]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] two` });
    await tick();
    core.answer("s-l", "settled", "both merged");
    await relay;
    expect(core.submitted).toHaveLength(5);
  });

  it("a worker answer with @all: starts no turn, and the other worker reads it in its next turn", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "go");
    await core.submits(1);
    core.answer("s-l", "continue", "@W1 build the server");
    await core.submits(2);
    core.answer("s-1", "settled", "@all: the server is up");
    await core.submits(3);
    expect(core.submitted[2].session).toBe("s-l");
    core.answer("s-l", "continue", "@W2 build the client");
    await core.submits(4);
    expect(core.submitted[3].session).toBe("s-2");
    expect(core.submitted[3].text).toContain("the server is up");
    core.answer("s-2", "settled", "client");
    await core.submits(5);
    core.answer("s-l", "settled", "end");
    await relay;
  });

  it("two parallel workers that continue without mentioning each other give the leader a turn, or a line during its turn, for each answer it has not received", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "go");
    await core.submits(1);
    core.answer("s-l", "continue", "@W1 a | @W2 b");
    await core.submits(3);
    core.answer("s-1", "continue", "working on a");
    await core.submits(4);
    expect(core.submitted[3].session).toBe("s-l");
    core.answer("s-2", "continue", "working on b");
    await core.submits(5);
    expect(core.submitted[4]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] working on b` });
    await tick();
    core.answer("s-l", "settled", "fine");
    await relay;
    expect(core.submitted).toHaveLength(5);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation waits for the owner: @W1, @W2 continue" });
  });

  it("a worker answer that mentions the leader is sent into the open turn of the leader, and gives it no pending turn (C197)", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 and @W2 go");
    await core.submits(3);
    core.answer("s-1", "continue", "@Lead which port?");
    await core.submits(4);
    expect(core.submitted[3]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w1] @Lead which port?` });
    await tick();
    core.answer("s-l", "settled", "@W1 port 8080");
    await core.submits(5);
    expect(core.submitted[4].session).toBe("s-1");
    core.answer("s-1", "settled", "ok");
    await core.submits(6);
    expect(core.submitted[5].session).toBe("s-l");
    core.answer("s-l", "settled", "fine");
    await tick();
    core.answer("s-2", "settled", "b done");
    await core.submits(7);
    expect(core.submitted[6].session).toBe("s-l");
    core.answer("s-l", "settled", "end");
    await relay;
    expect(core.submitted).toHaveLength(7);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });
});

// A reload of the room page before the tab state that holds a new token is written (C91-1): the member must never hold a token that
// the room cannot restore, so the room submits the turn line only after that write completed.
describe("the token is written before its turn line", () => {
  it("submits the turn line only after the tab state write of its token completed", async () => {
    const core = mockCore([IDLE("s-1")], { manual: true });
    let release: () => void = () => {};
    const tokensAtWrite: number[] = [];
    core.ports.persisted = () => {
      tokensAtWrite.push(core.ports.answers.tokens().length);
      return new Promise<void>((resolve) => (release = resolve));
    };
    const record = roomRecord("go");
    core.bound.record = record;
    const relay = relayMessage(core.ports, [MEMBERS[0]], "go", record, open("reviewer"));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(core.submitted).toHaveLength(0);
    expect(tokensAtWrite).toEqual([1]);
    release();
    await core.submits(1);
    core.answer("s-1", "settled");
    await relay;
  });
});

// C192 (docs/spec/room.md#relay-rules): the members converse at the same time. A member has at most one open turn, an answer starts
// the members that it mentions at once or right after their open turn, and a member of the relay with unreceived lines takes a turn
// whenever it has no open turn.
describe("relay rules", () => {
  const TEAM = [{ id: "lead", name: "Lead", session: "s-l" }, { id: "w1", name: "W1", session: "s-1" }, { id: "w2", name: "W2", session: "s-2" }];
  const leaderRecord = () => createRoomRecord([], {}, (speaker) => speaker, () => {}, {}, () => 0, {}, leaderRoute(() => "s-l", () => TEAM));
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const lead = (core: ReturnType<typeof mockCore>, record: RoomRecord, message: string, bound: Partial<ConversationBound> = {}) => {
    core.bound.record = record;
    record.append("owner", message);
    return relayMessage(core.ports, TEAM, message, record, { ...OPEN, leader: "lead", ...bound });
  };
  const sessions = (core: ReturnType<typeof mockCore>, from = 0) => core.submitted.slice(from).map((entry) => entry.session);

  it("an owner message starts the mentioned workers in mention order and the leader together", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "@W2 and @W1 report");
    await core.submits(3);
    expect(sessions(core)).toEqual(["s-2", "s-1", "s-l"]);
    // Every turn line of the message holds the owner line alone: no member waits for the answer of another.
    for (const entry of core.submitted) expect(entry.text).toContain("[@owner] @W2 and @W1 report | [@clubhouse] answer through");
    core.answer("s-1", "settled", "one");
    core.answer("s-2", "settled", "two");
    // The answers that arrive during the turn of the leader are sent into that turn (C197).
    await core.submits(4);
    expect(core.submitted[3]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w1] one | [@w2] two` });
    await tick();
    core.answer("s-l", "settled", "planned");
    await relay;
    expect(core.submitted).toHaveLength(4);
  });

  it("appends each answer to the record when it arrives", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 and @W2 report");
    await core.submits(3);
    core.answer("s-2", "settled", "two");
    await tick();
    core.answer("s-1", "settled", "one");
    await tick();
    expect(record.lines.map((line) => line.speaker)).toEqual(["owner", "w2", "w1"]);
    expect(core.submitted.slice(3).map((entry) => entry.text)).toEqual([`${STEER_TEXT} | [@w2] two`, `${STEER_TEXT} | [@w1] one`]);
    core.answer("s-l", "settled", "planned");
    const answers = await relay;
    expect(answers.map((answer) => answer.text)).toEqual(["two", "one", "planned"]);
  });

  it("a leader answer that mentions a worker starts it at once while another worker works", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "@W1 build the server");
    await core.submits(2);
    expect(sessions(core)).toEqual(["s-1", "s-l"]);
    core.answer("s-l", "continue", "@W2 build the client");
    await core.submits(3);
    // W2 starts while the turn of W1 is still open.
    expect(core.submitted[2].session).toBe("s-2");
    expect(core.ports.answers.has("s-1")).toBe(true);
    core.answer("s-2", "settled", "client done");
    await core.submits(4);
    // The leader takes a turn for the answer of W2 while W1 still works.
    expect(core.submitted[3]).toMatchObject({ session: "s-l" });
    expect(core.submitted[3].text).toContain("client done");
    expect(core.ports.answers.has("s-1")).toBe(true);
    core.answer("s-l", "settled", "client merged");
    await tick();
    core.answer("s-1", "settled", "server done");
    await core.submits(5);
    expect(core.submitted[4].session).toBe("s-l");
    core.answer("s-l", "settled", "merged");
    await relay;
    expect(core.bound.record!.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });

  it("an answer that mentions a working member is sent into its open turn, without waiting for other members (C197)", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const relay = lead(core, leaderRecord(), "@W1 build the server and @W2 the client");
    await core.submits(3);
    core.answer("s-1", "settled", "@W2 the server listens on 8080");
    // W2 and the leader still work, so the answer is sent into both open turns.
    await core.submits(5);
    expect(core.submitted.slice(3).sort((a, b) => a.session.localeCompare(b.session))).toEqual([
      { session: "s-2", text: `${STEER_TEXT} | [@w1] @W2 the server listens on 8080` },
      { session: "s-l", text: `${STEER_TEXT} | [@w1] @W2 the server listens on 8080` },
    ]);
    await tick();
    core.answer("s-2", "continue", "client half done");
    await core.submits(6);
    expect(core.submitted[5]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] client half done` });
    await tick();
    // A leader answer that mentions W2 twice, while W2 has no open turn, gives W2 one turn.
    core.answer("s-l", "continue", "@W2 use 8080 | @W2 and add tests");
    await core.submits(7);
    expect(core.submitted[6].session).toBe("s-2");
    expect(core.submitted[6].text).toContain("[@lead] @W2 use 8080 | @W2 and add tests");
    core.answer("s-2", "settled", "tests added");
    await core.submits(8);
    expect(core.submitted[7].session).toBe("s-l");
    core.answer("s-l", "settled", "end");
    await relay;
    expect(sessions(core).filter((session) => session === "s-2")).toHaveLength(3);
    expect(core.submitted.filter((entry) => entry.session === "s-2" && /turn t-\d+$/.test(entry.text))).toHaveLength(2);
  });

  it("the catch-up turns of two workers run at the same time", async () => {
    const followers = new Set<() => void>();
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 and @W2 report", { followUps: (listener) => (followers.add(listener), () => void followers.delete(listener)) });
    await core.submits(3);
    core.answer("s-1", "settled", "one");
    core.answer("s-2", "settled", "two");
    await core.submits(4);
    await tick();
    expect(sessions(core)).toEqual(["s-1", "s-2", "s-l", "s-l"]);
    // An owner line during the turn of the leader is sent into that turn and starts both workers, which have no open turn, at once.
    record.append("owner", "also add tests");
    for (const listener of [...followers]) listener();
    await core.submits(7);
    expect(core.submitted[4]).toEqual({ session: "s-l", text: `${OWNER_INJECT_TEXT} | [@owner] also add tests` });
    expect(sessions(core, 5)).toEqual(["s-1", "s-2"]);
    for (const entry of core.submitted.slice(5)) expect(entry.text).toContain("[@owner] also add tests");
    await tick();
    core.answer("s-2", "settled", "tests of two");
    core.answer("s-1", "settled", "tests of one");
    await core.submits(8);
    expect(core.submitted[7]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] tests of two | [@w1] tests of one` });
    await tick();
    core.answer("s-l", "settled", "planned");
    await relay;
    expect(core.submitted).toHaveLength(8);
    expect(followers.size).toBe(0);
  });

  it("ends with the line that waits for the owner when no turn is open, none starts and a member continues", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 and @W2 go");
    await core.submits(3);
    core.answer("s-1", "continue", "one");
    core.answer("s-2", "continue", "two");
    await core.submits(4);
    await new Promise<void>((resolve) => setImmediate(resolve));
    core.answer("s-l", "settled", "planned");
    await relay;
    expect(core.submitted).toHaveLength(4);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation waits for the owner: @W1, @W2 continue" });
  });

  it("conversation.stop ends every open turn without an answer, starts no turn and appends one stop line", async () => {
    const stops = new Set<() => void>();
    let stopped = false;
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 and @W2 go", {
      stopped: () => stopped,
      stopping: (listener) => (stops.add(listener), () => void stops.delete(listener)),
    });
    await core.submits(3);
    core.answer("s-l", "continue", "@W1 and @W2 hurry");
    await tick();
    stopped = true;
    for (const listener of [...stops]) listener();
    expect((await relay).map((answer) => answer.id)).toEqual(["lead"]);
    // The answer of the leader was sent into the open turns of the workers before the stop; no turn started.
    expect(core.submitted.slice(3)).toEqual([
      { session: "s-1", text: `${STEER_TEXT} | [@lead] @W1 and @W2 hurry` },
      { session: "s-2", text: `${STEER_TEXT} | [@lead] @W1 and @W2 hurry` },
    ]);
    expect(record.lines.filter((line) => line.speaker === "clubhouse").map((line) => line.text)).toEqual(["the conversation ended: the owner stopped it"]);
    expect(core.ports.answers.tokens()).toEqual([]);
    expect(core.status.read().waiting).toEqual([]);
  });

  it("a failed turn starts no turn, lets the open turns run to their end, and rejects with the first failure in time order", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 and @W2 go");
    relay.catch(() => {});
    await core.submits(3);
    // W2 fails first, W1 after it, although W1 comes first in the group.
    core.vanish("s-2");
    await tick();
    core.answer("s-l", "continue", "@W2 retry");
    await tick();
    expect(record.lines.at(-1)).toMatchObject({ speaker: "lead", text: "@W2 retry" });
    core.vanish("s-1");
    await expect(relay).rejects.toThrow("member w2: session s-2 is not open");
    expect(core.submitted).toHaveLength(3);
  });
});

// C198 (docs/spec/room.md#answer): read closes a turn without a record line, raises delivered like an answer and keeps the last status of
// the member.
describe("a turn that ends with read (C198)", () => {
  it("appends no line, raises delivered to sent, and keeps the last status of the member", async () => {
    const core = mockCore([IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = roomRecord();
    const relay = send(core, MEMBERS, record, "@claude go");
    await core.submits(2);
    core.answer("s-2", "continue", "planning");
    await new Promise<void>((resolve) => setImmediate(resolve));
    core.answer("s-1", "continue", "@codex I need the port");
    // The leader has no open turn, so the mention gives it a turn, which it ends with read.
    await core.submits(4);
    expect(core.submitted[3].session).toBe("s-2");
    const turn = /turn (\S+)$/.exec(core.submitted[3].text)![1];
    expect(core.ports.answers.read({ turn })).toMatchObject({ turn });
    const answers = await relay;
    expect(answers.map((answer) => answer.id)).toEqual(["writer", "reviewer"]);
    expect(record.lines.map((line) => line.speaker)).toEqual(["owner", "writer", "reviewer", "clubhouse"]);
    expect(record.delivered()["s-2"]).toBe(record.sent()["s-2"]);
    expect(record.delivered()["s-2"]).toBe(record.length("s-2") - 1);
    // The read keeps continue, the last status of the leader.
    expect(record.lines.at(-1)).toMatchObject({ text: "the conversation waits for the owner: @Claude, @Codex continue" });
  });
});

// C197 (docs/spec/room.md#relay-rules, docs/spec/room.md#conversation-first): a record line addressed to a member with an open turn is sent
// into that turn at once with core.session.send (steer), after the lines that the member has not been sent, and the member answers it in the
// answer of that turn; an owner line goes with core.session.sendnow to a session that declares sendNow (docs/spec/room.md#owner-follow-up).
describe("lines during an open turn (C197)", () => {
  const TEAM = [{ id: "lead", name: "Lead", session: "s-l" }, { id: "w1", name: "W1", session: "s-1" }, { id: "w2", name: "W2", session: "s-2" }];
  const leaderRecord = () => createRoomRecord([], {}, (speaker) => speaker, () => {}, {}, () => 0, {}, leaderRoute(() => "s-l", () => TEAM));
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const lead = (core: ReturnType<typeof mockCore>, record: RoomRecord, message: string, bound: Partial<ConversationBound> = {}) => {
    core.bound.record = record;
    record.append("owner", message);
    return relayMessage(core.ports, TEAM, message, record, { ...OPEN, leader: "lead", ...bound });
  };

  it("states the preface of a line sent during a turn", () => {
    expect(STEER_TEXT).toBe("[@clubhouse] 작업 중에 온 줄이야. 지금 답에서 함께 답해.");
  });

  it("sends a worker answer that mentions the leader into the open turn of the leader at once, and gives the leader no turn for it", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 build it");
    await core.submits(2);
    core.answer("s-1", "settled", "@Lead built on port 8080");
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w1] @Lead built on port 8080` });
    expect(core.commands).toEqual(["core.session.send", "core.session.send", "core.session.send"]);
    await tick();
    // The line raises sent as a turn line does; delivered rises with the answer of the open turn.
    expect(record.sent()["s-l"]).toBe(record.length("s-l"));
    expect(record.delivered()["s-l"] ?? 0).toBeLessThan(record.length("s-l"));
    core.answer("s-l", "settled", "fine, merged");
    await relay;
    expect(core.submitted).toHaveLength(3);
    expect(record.delivered()["s-l"]).toBe(record.sent()["s-l"]);
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });

  it("sends each addressed line that arrives during the turn once and in record order, and none that is not addressed", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 and @W2 go");
    await core.submits(3);
    core.answer("s-1", "continue", "@W2 use 8080");
    await core.submits(5);
    const lines = core.submitted.slice(3).sort((a, b) => a.session.localeCompare(b.session));
    expect(lines).toEqual([
      { session: "s-2", text: `${STEER_TEXT} | [@w1] @W2 use 8080` },
      { session: "s-l", text: `${STEER_TEXT} | [@w1] @W2 use 8080` },
    ]);
    // Core accepts the lines before the members answer.
    await tick();
    core.answer("s-2", "settled", "client done");
    await core.submits(6);
    await tick();
    expect(core.submitted[5]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w2] client done` });
    core.answer("s-l", "settled", "ok");
    await relay;
    // W1 continues and nobody has an unreceived line: one line per addressed line, and no turn after the open turns.
    expect(core.submitted).toHaveLength(6);
    for (const session of ["s-l", "s-1", "s-2"]) expect(record.delivered()[session]).toBe(record.sent()[session]);
  });

  it("sends an owner line during an open turn with core.session.sendnow to a session that declares sendNow, else with core.session.send", async () => {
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
      expect(core.commands[1]).toBe(sendNow ? "core.session.sendnow" : "core.session.send");
      await new Promise<void>((resolve) => setImmediate(resolve));
      core.answer("s-l", "settled", "done on 4000");
      await relay;
      expect(core.submitted).toHaveLength(2);
    }
  });

  it("sends nothing into a blocked session until core.sessions shows it not blocked", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 build it");
    await core.submits(2);
    core.setState("s-l", "blocked");
    core.answer("s-1", "settled", "@Lead built");
    await tick();
    expect(core.submitted).toHaveLength(2);
    core.setState("s-l", "working");
    await core.submits(3);
    expect(core.submitted[2]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w1] @Lead built` });
    await tick();
    core.answer("s-l", "settled", "ok");
    await relay;
    expect(core.submitted).toHaveLength(3);
  });

  it("carries a line that arrives before the turn line in the turn line, not in a line of its own", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    let release: () => void = () => {};
    core.ports.persisted = () => new Promise<void>((resolve) => (release = resolve));
    const record = leaderRecord();
    const relay = lead(core, record, "go");
    await tick();
    record.append("clubhouse", "a room line");
    release();
    await core.submits(1);
    await tick();
    expect(core.submitted).toHaveLength(1);
    expect(core.submitted[0].text).toContain("[@owner] go | [@clubhouse] a room line");
    core.answer("s-l", "settled", "ok");
    await relay;
  });

  it("keeps a line whose send core accepted after the answer of the turn unsent, so the next turn line carries it", async () => {
    const core = mockCore([IDLE("s-l"), IDLE("s-1"), IDLE("s-2")], { manual: true });
    const execute = core.ports.commands.execute;
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    core.ports.commands.execute = async (name, params) => {
      if (String(params.text).startsWith(STEER_TEXT)) await gate;
      return execute(name, params);
    };
    const record = leaderRecord();
    const relay = lead(core, record, "@W1 build it");
    await core.submits(2);
    core.answer("s-1", "settled", "@Lead built");
    await tick();
    core.answer("s-l", "settled", "ok");
    await tick();
    open();
    await core.submits(4);
    expect(core.submitted[2]).toEqual({ session: "s-l", text: `${STEER_TEXT} | [@w1] @Lead built` });
    expect(core.submitted[3].session).toBe("s-l");
    expect(core.submitted[3].text).toContain("[@w1] @Lead built");
    core.answer("s-l", "settled", "merged");
    await relay;
    expect(record.lines.at(-1)).toMatchObject({ speaker: "clubhouse", text: "the conversation settled" });
  });
});
