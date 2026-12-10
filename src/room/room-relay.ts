// The message relay of the room (C5, docs/spec/room.md) over the members' owned sessions. The mentions of a message and the leader of the
// group decide which members receive it (docs/spec/room.md#receivers). Each relayed line carries the token of
// its turn, and the member delivers its answer with the declared answer command (docs/spec/room.md#answer); the turn ends when the
// answer arrives (docs/spec/room.md#turn-end). Each turn line carries every line of the room record that its member has not received, and a
// line that arrives during an open turn is sent into that turn at once (docs/spec/room.md#conversation-first). The turns of different
// members run at the same time (docs/spec/room.md#relay-rules).
import { formatISO } from "date-fns";
import { declaresSendNow, sessionProgram, type SessionCommandPort } from "./session-channel";
import { OWNER_INJECT_TEXT } from "./work-reports";
import { mentionedMembers, mentionsAll } from "./mention";
import type { AnswerChannel, AnswerStatus } from "./answer";
import type { SubmitQueue } from "./submit-queue";
import type { PendingLines, RoomRecord } from "./room-record";
import type { BeginWaiting } from "./conversation-status";

export interface RelayMember {
  id: string;
  // The owned session of the member (the summon relation of C3).
  session: string;
}

export interface NamedRelayMember extends RelayMember {
  // The name of the definition of the member, which a mention may use.
  name: string;
}

// A member of the group of the room: its open session that received the room protocol, or null until its first turn opens one
// (docs/spec/room.md#receivers).
export interface RelayGroupMember {
  id: string;
  name: string;
  session: string | null;
}

// The rule of each turn line (docs/spec/room.md#room-protocol): the room cannot read the terminal of a member.
// The preface of a turn line, before the record lines that the member has not received, and the room line of a turn of a member that
// has received every record line, which still runs and takes an answer with a status (docs/spec/room.md#relay-rules).
export const TURN_TEXT = "네 차례야. 아래는 네가 아직 못 본 기록이야.";
export const EMPTY_TURN_TEXT = "네 차례야. 네가 아직 못 본 기록은 없어.";
// The preface of a line that the room sends into an open turn, before the record lines that arrived during the turn; the member answers
// them in the answer of that turn (C197, docs/spec/room.md#relay-rules).
export const STEER_TEXT = "[@clubhouse] 작업 중에 온 줄이야. 지금 답에서 함께 답해.";
// A member that writes a note while its background agents run spends tokens on text that nobody reads, so the rule names that case
// (docs/spec/room.md#room-protocol).
export const TURN_RULE = "answer through the room only: reply to the speakers, put a message to the owner in @owner:, end every step with the single text . and nothing else, also while background work runs";

export interface MemberAnswer {
  id: string;
  text: string;
  // The state that the answer declares (docs/spec/room.md#settling).
  status: AnswerStatus;
  // The milliseconds from the submit of the turn line to the arrival of the answer (docs/spec/room.md#timing).
  elapsedMs: number;
  // The index sentence of the answer (docs/spec/room.md#index-sentence).
  index: string;
  // The position of the record line of the answer, once the room appended it.
  line?: number;
}

// Appends the answer to the record and keeps the index of its line.
function appendAnswer(record: RoomRecord, answer: MemberAnswer): void {
  record.append(answer.id, answer.text, { elapsedMs: answer.elapsedMs, index: answer.index });
  answer.line = record.lines.length - 1;
}

export interface RelayPorts extends SessionCommandPort {
  // The open turns of the members and the handler of the answer command.
  answers: AnswerChannel;
  // The submit queue of each member session.
  lines: SubmitQueue;
  // The surface of the room, which the answer command of a member names.
  surface: string;
  // The current value of core.sessions, the list of open sessions.
  sessions(): unknown;
  // Calls the listener with each new value of core.sessions; the returned function ends the watch.
  watchSessions(listener: (value: unknown) => void): () => void;
  // Names a member whose turn the room waits for in the conversation status (docs/spec/room.md#conversation-status).
  waiting: BeginWaiting;
  // Resolves when the last write of the tab state has completed, and rejects with its failure (docs/spec/room.md#restart).
  persisted(): Promise<void>;
  // Opens the session of a member without one: summons it, arranges its tab and submits the room protocol, and resolves with the
  // session; it rejects with the reason when the member does not start (docs/spec/room.md#receivers).
  open(member: { id: string; name: string }): Promise<string>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Resolves true when the session has no open turn and its program is not blocked: a session with an open token waits for its answer, and
// a blocked session waits for the next value of core.sessions that shows it not blocked, because a question of its program would take
// the line as its answer (docs/spec/room.md#turn-end). An idle or a working session takes the line at once, because the program queues
// a line typed while it works. The wait is the step `turn` of the conversation status. A stop of the owner ends the wait with false.
async function lineFree(ports: RelayPorts, member: RelayMember, stopping?: ConversationBound["stopping"]): Promise<boolean> {
  const session = member.session;
  if (ports.answers.has(session)) await ports.answers.settled(session);
  const stateOf = (value: unknown): string => {
    try {
      return sessionProgram(value, session) ?? "none";
    } catch {
      // A session that core.sessions no longer lists, or a value that the relay cannot read, ends the wait; the turn reports it.
      return "unreadable";
    }
  };
  if (stateOf(ports.sessions()) !== "blocked") return true;
  const endWait = ports.waiting(member, "turn");
  try {
    return await new Promise<boolean>((resolve) => {
      let done = false;
      const end = (free: boolean): void => {
        if (done) return;
        done = true;
        stopWatch();
        stopStop();
        resolve(free);
      };
      const stopWatch = ports.watchSessions((value) => {
        if (stateOf(value) !== "blocked") end(true);
      });
      const stopStop = stopping ? stopping(() => end(false)) : () => {};
    });
  } finally {
    endWait();
  }
}

// The room line that names the lines that the bound left out of a line, so the member reads them from the conversation status
// (docs/spec/room.md#mentions), followed by ` | `; empty when the line holds every line.
function leftNote(lines: PendingLines, surface: string): string {
  const left = lines.left;
  if (left === null) return "";
  const time = (at: number | null): string => (at === null ? "-" : formatISO(at));
  return `[@clubhouse] ${left.count} earlier lines for you, entries ${left.first} to ${left.last} of the conversation from ${time(left.firstAt)} to ${time(left.lastAt)}, are not in this line; read them with sok status soksak-plugin-agents-clubhouse.conversation --surface ${surface} | `;
}

// Sends one member its turn line, the turn preface with the record lines that it has not received or the room line of an empty turn,
// followed by the token of its turn, and resolves with its answer, or with null when the member ends the turn with read
// (docs/spec/room.md#relay-rules). The answer ends the turn and raises the
// delivered number of the session; the room reads no program state to end the turn (docs/spec/room.md#turn-end). `accepted` runs after
// core accepted the submit, and `queued` runs with the token when the turn line enters the submit queue of the session. A refused submit and a session that leaves core.sessions reject with the member identifier and the reason,
// and a stop of the owner rejects with TurnStopped.
async function relayToMember(
  ports: RelayPorts,
  member: RelayMember,
  record: RoomRecord,
  accepted: () => void,
  stopping?: ConversationBound["stopping"],
  queued: (turn: string) => void = () => {},
): Promise<MemberAnswer | null> {
  if (!(await lineFree(ports, member, stopping))) throw new TurnStopped();
  let turn;
  try {
    turn = ports.answers.open(member.session, member.id, record.length(member.session));
  } catch (error) {
    throw new Error(`member ${member.id}: ${messageOf(error)}`);
  }
  // The tab state that holds the token is written before the line is submitted, so a reload of the page never leaves the member with a
  // token that the next page cannot restore (docs/spec/room.md#restart).
  try {
    await ports.persisted();
  } catch (error) {
    turn.close();
    throw new Error(`member ${member.id}: the tab state with its turn token was not written: ${messageOf(error)}`);
  }
  const end = `[@clubhouse] ${TURN_RULE} | [@clubhouse] turn ${turn.turn}`;
  let submittedAt = 0;
  // The room waits for the answer of the member from the submit of its line until the turn ends.
  const endWait = ports.waiting(member, "answer");
  const stops: (() => void)[] = [];
  try {
    const ended = new Promise<never>((_resolve, reject) => {
      // A session that core.sessions no longer lists, or a value that the relay cannot read, ends the turn with its error.
      stops.push(ports.watchSessions((value) => {
        try {
          sessionProgram(value, member.session);
        } catch (error) {
          reject(error);
        }
      }));
      if (stopping) stops.push(stopping(() => reject(new TurnStopped())));
    });
    // The line is built at the head of the submit queue of the session, from its sent number (docs/spec/room.md#work-reports).
    const submitted = ports.lines
      .submit(member.session, () => {
        const lines = record.pending(member.session, member.id);
        const count = lines === null ? record.length(member.session) : lines.count;
        return {
          text: `[@clubhouse] ${lines === null ? EMPTY_TURN_TEXT : `${TURN_TEXT} | ${leftNote(lines, ports.surface)}${lines.text}`} | ${end}`,
          accepted: () => {
            submittedAt = record.now();
            record.markSent(member.session, count);
          },
        };
      })
      .then(() => accepted());
    queued(turn.turn);
    // The submit ends no turn: after it the turn waits for the answer.
    const submitWatch = submitted.then(() => new Promise<never>(() => {}));
    ended.catch(() => {});
    submitWatch.catch(() => {});
    const reply = await Promise.race([turn.answer, ended, submitWatch]);
    // A read ends the turn without an answer (C198).
    if (reply === null) return null;
    return { id: member.id, text: reply.text, status: reply.status as AnswerStatus, elapsedMs: record.now() - submittedAt, index: reply.index };
  } catch (error) {
    if (error instanceof TurnStopped) throw error;
    throw new Error(`member ${member.id}: ${messageOf(error)}`);
  } finally {
    for (const stop of stops) stop();
    endWait();
    turn.close();
  }
}

// The bound of the conversation of one message (docs/spec/room.md#conversation): whether the owner stopped the conversation, which has no
// turn limit. `accepted` runs after each submit of the relay that core accepted (docs/spec/room.md#room-record).
export interface ConversationBound {
  stopped(): boolean;
  accepted(): void;
  // Subscribes to the stop of the owner, which ends a turn that waits for a blocked session or for its answer; the returned function
  // ends the subscription.
  stopping?: (listener: () => void) => () => void;
  // The identifier of the leader of the group, which receives every message of the owner (docs/spec/room.md#leader).
  leader: string;
  // Subscribes to the owner lines that the owner sends during the relay, so a member of the relay without an open turn takes its turn
  // for the line at once (docs/spec/room.md#owner-follow-up); the returned function ends the subscription.
  followUps?: (listener: () => void) => () => void;
}

// The stop of the owner ended a turn that waited for a blocked session or for its answer.
export class TurnStopped extends Error {
  constructor() {
    super("the owner stopped the conversation");
  }
}

// Whether the member has record lines that it has not received other than the settled answers of this relay: each answer is a line
// that the other members have not received, so a turn for each settled answer would never end (docs/spec/room.md#settling).
function unreceivedBesidesSettled(record: RoomRecord, member: RelayMember, answers: MemberAnswer[]): boolean {
  const settled = new Set(answers.filter((answer) => answer.status === "settled").map((answer) => answer.line));
  return record.unsent(member.session, member.id).some((index) => !settled.has(index));
}

// The members whose last answer of the relay declares `continue`, in member order.
function continuing<T extends { id: string }>(answers: MemberAnswer[], members: T[]): T[] {
  const last = new Map<string, MemberAnswer["status"]>();
  for (const answer of answers) last.set(answer.id, answer.status);
  return members.filter((member) => last.get(member.id) === "continue");
}

// Runs the relay of a room with a leader by the relay rules (docs/spec/room.md#relay-rules). A member has at most one open turn, and the
// turns of different members run at the same time. The owner message starts the workers that it mentions and the leader at once. The room
// appends each answer when it arrives, and the members that the answer starts take a turn at once; a member with an open turn receives
// each line that arrives during the turn in that turn and answers it there, and takes a pending turn only for a line that it was not sent. A member of the relay without an open or pending turn takes a turn whenever it has unreceived lines:
// the leader for any line, a worker for lines other than settled answers (docs/spec/room.md#settling). When no turn is open and none
// starts, the room appends the stop line, `the conversation settled` or the line that waits for the owner; the relay has no turn limit
// (docs/spec/room.md#conversation).
async function runLeader(
  ports: RelayPorts,
  leader: RelayGroupMember,
  members: RelayGroupMember[],
  message: string,
  record: RoomRecord,
  bound: ConversationBound,
): Promise<MemberAnswer[]> {
  const workers = members.filter((member) => member.id !== leader.id);
  const answers: MemberAnswer[] = [];
  // The session of each member of the relay: its open session, or the session that its first turn opened (docs/spec/room.md#receivers).
  const opened = new Map<string, string>();
  for (const member of members) if (member.session !== null) opened.set(member.id, member.session);
  const live = (member: RelayGroupMember): NamedRelayMember | null => {
    const session = opened.get(member.id);
    return session === undefined ? null : { id: member.id, name: member.name, session };
  };
  const ready = async (member: RelayGroupMember): Promise<NamedRelayMember> => {
    const known = live(member);
    if (known !== null) return known;
    const session = await ports.open({ id: member.id, name: member.name });
    opened.set(member.id, session);
    return { id: member.id, name: member.name, session };
  };
  // The members with an open turn, the members with a pending turn in the order of their mention, and the members of the relay: each
  // member that took a turn in it.
  const open = new Set<string>();
  const pending: RelayGroupMember[] = [];
  const took = new Set<string>();
  // Whether a stop of the owner ended a turn or its open.
  let stoppedTurn = false;
  // The first failed turn in time order.
  let failure: { error: unknown } | null = null;
  let ended = false;
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  const halted = (): boolean => failure !== null || stoppedTurn || bound.stopped();
  // Starts the turn of a member: it opens the session of a member without one, submits the turn line and waits for the answer.
  // The token of the open turn of each member whose turn line entered the submit queue of its session: a line that arrives later is sent
  // into that turn (C197).
  const queuedTurns = new Map<string, string>();
  // The answers that mentioned a member during its open turn, by record index: the member answers them in that turn, and takes a pending
  // turn after it only for an answer that it was not sent.
  const carried = new Map<string, number[]>();
  // Sends the record lines that the member has not been sent into its open turn through the submit queue of its session, after its turn
  // line, with STEER_TEXT and agents.session.send, or as an owner instruction with OWNER_INJECT_TEXT, with agents.session.sendnow when the
  // session declares sendNow, when the lines hold an owner line (docs/spec/room.md#owner-follow-up). A blocked session receives nothing
  // until a value of core.sessions shows it not blocked. The sent number rises only when agents accepts the line while the turn is still
  // open, so a line that arrives after the answer stays unsent and the next turn line carries it.
  const steer = (member: RelayGroupMember): void => {
    const turn = queuedTurns.get(member.id);
    const one = live(member);
    if (turn === undefined || one === null || halted()) return;
    const session = one.session;
    const blocked = (): boolean => {
      try {
        return sessionProgram(ports.sessions(), session) === "blocked";
      } catch {
        // A session that core.sessions no longer lists ends the turn with its error.
        return true;
      }
    };
    if (record.unsent(session, member.id).length === 0 || blocked()) return;
    const current = (): boolean => queuedTurns.get(member.id) === turn && ports.answers.has(session);
    ports.lines
      .submit(session, () => {
        if (!current() || halted() || blocked()) return null;
        const lines = record.pending(session, member.id);
        if (lines === null) return null;
        const owner = record.unsent(session, member.id).some((index) => record.lines[index].speaker === "owner");
        const now = owner && declaresSendNow(ports.sessions(), session);
        return {
          text: `${owner ? OWNER_INJECT_TEXT : STEER_TEXT} | ${leftNote(lines, ports.surface)}${lines.text}`,
          input: now ? "sendnow" : "send",
          accepted: () => {
            if (current()) record.markSent(session, lines.count);
          },
        };
      })
      .catch((error: unknown) => {
        if (failure === null && !ended) failure = { error: new Error(`member ${member.id}: ${messageOf(error)}`) };
        schedule();
      });
  };
  const steerAll = (): void => {
    for (const member of members) steer(member);
  };
  const start = (member: RelayGroupMember): void => {
    open.add(member.id);
    took.add(member.id);
    void (async () => {
      let answer: MemberAnswer | null = null;
      try {
        // A member without a session opens it before the turn line of its first turn; the opens of different members run at the same time.
        const one = await ready(member);
        answer = await relayToMember(ports, one, record, bound.accepted, bound.stopping, (turn) => {
          queuedTurns.set(member.id, turn);
          // A line that arrived between the build of the turn line and its acceptance follows it.
          steer(member);
        });
      } catch (error) {
        // A stop during the open of a member or during its turn ends the conversation as a stop (C151).
        if (error instanceof TurnStopped) stoppedTurn = true;
        else if (failure === null) failure = { error };
      }
      open.delete(member.id);
      queuedTurns.delete(member.id);
      // An answer that mentioned the member during this turn and that the member was not sent gives it a pending turn.
      const mentions = carried.get(member.id) ?? [];
      carried.delete(member.id);
      const one = live(member);
      if (one !== null && mentions.some((line) => record.unsent(one.session, member.id).includes(line)) && !pending.includes(member)) {
        pending.push(member);
      }
      if (answer !== null) {
        appendAnswer(record, answer);
        answers.push(answer);
        if (!halted()) mentionsOf(answer);
      }
      schedule();
    })();
  };
  // The members that an answer starts by the mention rules (docs/spec/room.md#mentions): a leader answer starts the workers that it
  // mentions, and with `@all` every worker, the named workers first; a worker answer starts the leader when it mentions it and the workers
  // that it mentions, and its `@all` starts no turn. Each takes one pending turn.
  const mentionsOf = (answer: MemberAnswer): void => {
    const others = workers.filter((member) => member.id !== answer.id);
    const named = mentionedMembers(answer.text, others);
    const starts =
      answer.id === leader.id
        ? mentionsAll(answer.text) ? [...named, ...others.filter((member) => !named.includes(member))] : named
        : [...(mentionedMembers(answer.text, [leader]).length > 0 ? [leader] : []), ...named];
    // A member with an open turn answers the answer in that turn (C197); only a member without one takes a pending turn.
    for (const member of starts) {
      if (open.has(member.id)) carried.set(member.id, [...(carried.get(member.id) ?? []), answer.line!]);
      else if (!pending.includes(member)) pending.push(member);
    }
  };
  // Whether a member of the relay has record lines for a turn: the leader any unreceived line, a worker an unreceived line other than the
  // settled answers of this relay.
  const behind = (member: RelayGroupMember): boolean => {
    const one = live(member);
    if (one === null) return false;
    return member.id === leader.id ? record.unsent(one.session, member.id).length > 0 : unreceivedBesidesSettled(record, one, answers);
  };
  const schedule = (): void => {
    if (ended) return;
    if (!halted()) {
      for (const member of [...pending]) {
        if (open.has(member.id)) continue;
        pending.splice(pending.indexOf(member), 1);
        start(member);
      }
      for (const member of members) {
        if (!took.has(member.id) || open.has(member.id) || pending.includes(member) || !behind(member)) continue;
        start(member);
      }
    }
    if (open.size > 0) return;
    ended = true;
    if (failure === null) {
      const continues = continuing(answers, members).map((member) => `@${member.name}`).join(", ");
      if (stoppedTurn || bound.stopped()) record.append("clubhouse", "the conversation ended: the owner stopped it");
      else if (continues === "") record.append("clubhouse", "the conversation settled");
      // A turn without an unreceived line gives a member nothing to answer, so a member that continues waits for the owner.
      else record.append("clubhouse", `the conversation waits for the owner: ${continues} continue`);
    }
    finish();
  };
  // An owner `@all` adds every worker that the message does not name after the named workers (docs/spec/room.md#mentions).
  const { named, rest } = ownerTurns(message, members, leader.id);
  if (!halted()) for (const member of [...named, ...rest, leader]) start(member);
  const unfollow = bound.followUps?.(schedule) ?? (() => {});
  // Each appended line and each value of core.sessions, which can end a block, send the lines of the open turns (C197).
  const unwatch = record.watch(steerAll);
  const unwatchSessions = ports.watchSessions(steerAll);
  schedule();
  try {
    await done;
  } finally {
    unfollow();
    unwatch();
    unwatchSessions();
  }
  if (failure !== null) throw (failure as { error: unknown }).error;
  return answers;
}

// The turns that a message of the owner starts among the members (docs/spec/room.md#receivers): the mentioned workers in the order of
// their first mention, every other worker after them when the message mentions `@all`, and the leader; all of them start at once.
function ownerTurns<T extends { id: string; name: string }>(message: string, members: T[], leader: string): { named: T[]; rest: T[]; leader: T[] } {
  const workers = members.filter((member) => member.id !== leader);
  const named = mentionedMembers(message, workers);
  const rest = mentionsAll(message) ? workers.filter((member) => !named.includes(member)) : [];
  return { named, rest, leader: members.filter((member) => member.id === leader) };
}

// Relays the last message of the owner in the record to its receivers (docs/spec/room.md#receivers) and runs the conversation that their
// answers start (docs/spec/room.md#conversation). `members` are the members of the group; a member without a session opens it through
// `ports.open` when its first turn starts.
export async function relayMessage(
  ports: RelayPorts,
  members: RelayGroupMember[],
  message: string,
  record: RoomRecord,
  bound: ConversationBound,
): Promise<MemberAnswer[]> {
  const leader = members.find((member) => member.id === bound.leader);
  if (leader === undefined) throw new Error(`the leader ${bound.leader} is no member of the group`);
  return runLeader(ports, leader, members, message, record, bound);
}
