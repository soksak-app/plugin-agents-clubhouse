// The message relay of the room (C5, docs/spec/room.md) over the members' owned sessions. The mentions of a message and the leader of the
// group decide which members receive a line (docs/spec/room.md#receivers). The room types each line into the member session at once, as
// its owner, and reads the reply of each turn from the items of the session through the agents plugin, keyed by the line that it typed
// (C206, C217, docs/spec/room.md#delivery, docs/spec/room.md#replies). Each line carries every record line addressed to its member that it
// has not been sent (docs/spec/room.md#conversation-first). The lines of different members run at the same time
// (docs/spec/room.md#relay-rules), and the conversation ends when no member has a waiting line and no line waits to be typed
// (docs/spec/room.md#conversation).
import { formatISO } from "date-fns";
import { declaresSendNow, sessionProgram, type SessionCommandPort } from "./session-channel";
import { OWNER_INJECT_TEXT } from "./work-reports";
import { mentionedMembers, mentionsAll } from "./mention";
import { answerSections } from "./sections";
import type { HarvestEvent } from "./harvest";
import type { QueuedLine, SubmitQueue } from "./submit-queue";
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

// A member of the group of the room: its open session that received the room protocol, or null until its first line opens one
// (docs/spec/room.md#receivers).
export interface RelayGroupMember {
  id: string;
  name: string;
  session: string | null;
}

// The preface of a line that starts a turn, before the record lines that the member has not been sent (docs/spec/room.md#relay-rules).
export const TURN_TEXT = "네 차례야. 아래는 네가 아직 못 본 기록이야.";
// The preface of a line that the room types while the member has a waiting line, before the record lines that arrived since; the member
// answers them in the reply of that turn (C197, docs/spec/room.md#relay-rules).
export const STEER_TEXT = "[@clubhouse] 작업 중에 온 줄이야. 지금 답에서 함께 답해.";
// The rule of each turn line (docs/spec/room.md#room-protocol): the room reads the reply from the session of the member, so the member
// writes it as the text of its turn.
export const TURN_RULE = "reply in plain text; your reply goes to the room; address with @name, a message to the owner with @owner:";

// A reply that the relay recorded.
export interface MemberReply {
  id: string;
  text: string;
  // The milliseconds from the first line of the turn to the reply, null for a turn whose first line the relay did not type
  // (docs/spec/room.md#timing).
  elapsedMs: number | null;
  // The record index of the reply.
  line: number;
}

// The replies of the member sessions as the relay follows them (docs/spec/room.md#replies).
export interface RelayHarvest {
  // Whether the session has a typed line that waits for the end of its turn.
  awaiting(session: string): boolean;
  // Ends the waiting lines of the session without a reply, as conversation.stop does.
  drop(session: string): void;
  // Calls the listener with each event of the reader; the listener returns whether it handled the event, so the room records a reply that
  // no relay handled itself. The returned function ends the watch.
  on(listener: (event: HarvestEvent) => boolean | void): () => void;
}

export interface RelayPorts extends SessionCommandPort {
  harvest: RelayHarvest;
  // The submit queue of each member session.
  lines: SubmitQueue;
  // The surface of the room, which the lines of the room name.
  surface: string;
  // The current value of core.sessions, the list of open sessions.
  sessions(): unknown;
  // Calls the listener with each new value of core.sessions; the returned function ends the watch.
  watchSessions(listener: (value: unknown) => void): () => void;
  // Names a member that the room waits for in the conversation status (docs/spec/room.md#conversation-status).
  waiting: BeginWaiting;
  // Opens the session of a member without one: summons it, arranges its tab and submits the room protocol, and resolves with the
  // session; it rejects with the reason when the member does not start (docs/spec/room.md#receivers).
  open(member: { id: string; name: string }): Promise<string>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Resolves true when the program of the session is not blocked: a blocked session waits for the next value of core.sessions that shows
// it not blocked, because a question of its program would take the line as its answer (docs/spec/room.md#turn-end). An idle or a working
// session takes the line at once (C206, docs/spec/room.md#delivery). The wait is the step `turn` of the conversation status. A stop of the
// owner ends the wait with false.
async function lineFree(ports: RelayPorts, member: RelayMember, stopping?: ConversationBound["stopping"]): Promise<boolean> {
  const session = member.session;
  const stateOf = (value: unknown): string => {
    try {
      return sessionProgram(value, session) ?? "none";
    } catch {
      // A session that core.sessions no longer lists, or a value that the relay cannot read, ends the wait; the submit reports it.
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
  return `[@clubhouse] ${left.count} earlier lines omitted: entries ${left.first} to ${left.last} of the conversation from ${time(left.firstAt)} to ${time(left.lastAt)}; read them with sok status soksak-plugin-agents-clubhouse.conversation --surface ${surface} | `;
}

// The bound of the conversation of one message (docs/spec/room.md#conversation): whether the owner stopped the conversation, which has no
// turn limit. `accepted` runs after each submit of the relay that core accepted (docs/spec/room.md#room-record).
export interface ConversationBound {
  stopped(): boolean;
  accepted(): void;
  // Subscribes to the stop of the owner, which ends the waits of the conversation; the returned function ends the subscription.
  stopping?: (listener: () => void) => () => void;
  // The identifier of the leader of the group, which receives every message of the owner (docs/spec/room.md#leader).
  leader: string;
  // Subscribes to the owner lines that the owner sends during the relay (docs/spec/room.md#owner-follow-up); the returned function ends
  // the subscription.
  followUps?: (listener: () => void) => () => void;
}

// The stop of the owner ended a wait of the relay for a blocked session or for the open of a member.
export class TurnStopped extends Error {
  constructor() {
    super("the owner stopped the conversation");
  }
}

// The members that a reply starts by the relay rules (docs/spec/room.md#mentions): a reply of the leader starts the workers that it
// mentions, and with `@all` every worker, the named workers first; a reply of a worker starts the leader, which receives every line, and
// the workers that it mentions, and its `@all` starts no turn.
function replyTargets<T extends { id: string; name: string }>(speaker: string, text: string, leader: T, workers: T[]): T[] {
  const others = workers.filter((member) => member.id !== speaker);
  const named = mentionedMembers(text, others);
  if (speaker === leader.id) return mentionsAll(text) ? [...named, ...others.filter((member) => !named.includes(member))] : named;
  return [leader, ...named];
}

// The members that a line of the owner starts (docs/spec/room.md#receivers): the mentioned workers in the order of their first mention,
// every other worker after them when the line mentions `@all`, and the leader; all of them start at once.
function ownerTargets<T extends { id: string; name: string }>(message: string, leader: T, workers: T[]): T[] {
  const named = mentionedMembers(message, workers);
  const rest = mentionsAll(message) ? workers.filter((member) => !named.includes(member)) : [];
  return [...named, ...rest, leader];
}

// The members, in group order, whose last reply of the relay asks the owner with a section `@owner?:` (C241) that no later owner line
// answered: they wait for the owner when no line waits (docs/spec/room.md#settling).
function askingOwner<T extends { id: string; name: string }>(replies: MemberReply[], members: T[], record: RoomRecord): T[] {
  const last = new Map<string, MemberReply>();
  for (const reply of replies) last.set(reply.id, reply);
  return members.filter((member) => {
    const reply = last.get(member.id);
    if (reply === undefined || !answerSections(reply.text, members).some((section) => section.asks === true)) return false;
    return !record.lines.some((line) => line.speaker === "owner" && line.record > reply.line);
  });
}

// Runs the relay of a room with a leader by the relay rules (docs/spec/room.md#relay-rules). Only these rules type a line into a member: the
// owner message and each owner line during the relay start the members that they mention and the leader, and each member of the relay
// again (docs/spec/room.md#owner-follow-up); a reply starts the members that it mentions and, from a worker, the leader; and a member with a
// waiting line receives each line addressed to it that arrives during its turn. Each line carries every addressed line that the member has
// not been sent, so a line that no rule types reaches its member in its next line. The room appends each reply when it is read, and ends
// the conversation with `the conversation settled`, with the line that waits for the owner when the last reply of a member asks the owner,
// or with the stop line after a stop, once no line waits to be typed and no member of the relay has a waiting line; the relay has no turn
// limit (docs/spec/room.md#conversation).
async function runRelay(
  ports: RelayPorts,
  leader: RelayGroupMember,
  members: RelayGroupMember[],
  message: string,
  record: RoomRecord,
  bound: ConversationBound,
): Promise<MemberReply[]> {
  const workers = members.filter((member) => member.id !== leader.id);
  const replies: MemberReply[] = [];
  // The session of each member: its open session, or the session that its first line opened (docs/spec/room.md#receivers).
  const opened = new Map<string, string>();
  for (const member of members) if (member.session !== null) opened.set(member.id, member.session);
  const memberOf = (session: string): RelayGroupMember | undefined => members.find((member) => opened.get(member.id) === session);
  const ready = async (member: RelayGroupMember): Promise<NamedRelayMember> => {
    let session = opened.get(member.id);
    if (session === undefined) {
      session = await ports.open({ id: member.id, name: member.name });
      opened.set(member.id, session);
    }
    return { id: member.id, name: member.name, session };
  };
  // The members of the relay: each member that the relay typed a line into or started.
  const took = new Set<string>();
  // The members with a line on its way to the submit queue, those that a rule started again during it, and those that a rule started
  // and that have not been typed a turn line since: a member that only has a waiting line receives lines into its turn, and a line built
  // after that turn ended stays unsent for its next line (C220, docs/spec/room.md#relay-rules).
  const typing = new Set<string>();
  const again = new Set<string>();
  const started = new Set<string>();
  // The time of the first line of the open turn of each session, and the end of the answer wait of each member.
  const since = new Map<string, number>();
  const waits = new Map<string, () => void>();
  let stoppedTurn = false;
  // The first failure in time order.
  let failure: { error: unknown } | null = null;
  let ended = false;
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => (finish = resolve));
  const stopped = (): boolean => stoppedTurn || bound.stopped();
  const halted = (): boolean => failure !== null || stopped();
  const endWait = (member: string): void => {
    waits.get(member)?.();
    waits.delete(member);
  };
  // The line of a member, built at the head of the submit queue of its session from its sent position: a turn line with TURN_TEXT and
  // the turn rule for a member without a waiting line, else a line into its turn with STEER_TEXT, or with OWNER_INJECT_TEXT and
  // agents.session.sendnow, when the session declares sendNow, for lines that hold an owner line (docs/spec/room.md#owner-follow-up). A
  // member that has been sent every addressed line receives nothing.
  const build = async (member: NamedRelayMember): Promise<QueuedLine | null> => {
    if (halted()) return null;
    const lines = await record.pending(member.session, member.id);
    if (lines === null || halted()) return null;
    const waiting = ports.harvest.awaiting(member.session);
    if (!waiting && !started.has(member.id)) return null;
    // A line into a turn that runs is typed only for a line that calls the member; the others ride in its next line (C220).
    if (waiting && !started.has(member.id) && (await record.calls(member.session, member.id)).length === 0) return null;
    const owner = lines.speakers.includes("owner");
    const text = waiting
      ? `${owner ? OWNER_INJECT_TEXT : STEER_TEXT} | ${leftNote(lines, ports.surface)}${lines.text}`
      : `[@clubhouse] ${TURN_TEXT} | ${leftNote(lines, ports.surface)}${lines.text} | [@clubhouse] ${TURN_RULE}`;
    const now = waiting && owner && declaresSendNow(ports.sessions(), member.session);
    return {
      text,
      input: now ? "sendnow" : "send",
      count: lines.count,
      accepted: () => {
        if (!waiting) started.delete(member.id);
        record.markSent(member.session, lines.count);
        bound.accepted();
        if (!since.has(member.session)) since.set(member.session, record.now());
        // The room waits for the reply of the member from its first line until its turn ends (docs/spec/room.md#conversation-status).
        if (!waits.has(member.id)) waits.set(member.id, ports.waiting(member, "answer"));
      },
    };
  };
  // Types the lines of a member that a rule starts, or with `start` false the lines addressed to a member with a waiting line: it opens
  // the session of a member without one, waits while the session is blocked and submits the line; a rule that starts the member during
  // that gives one line more after it.
  const deliver = (member: RelayGroupMember, start = true): void => {
    if (halted()) return;
    took.add(member.id);
    if (start) started.add(member.id);
    if (typing.has(member.id)) {
      again.add(member.id);
      return;
    }
    typing.add(member.id);
    void (async () => {
      try {
        do {
          again.delete(member.id);
          const one = await ready(member);
          if (!(await lineFree(ports, one, bound.stopping))) throw new TurnStopped();
          try {
            await ports.lines.submit(one.session, () => build(one));
          } catch (error) {
            throw new Error(`member ${member.id}: ${messageOf(error)}`);
          }
          // A line that core accepted after the stop waits for nothing.
          if (stopped()) ports.harvest.drop(one.session);
          // A line that arrived after the build of this line follows it into the turn that it opened (C197).
          if (ports.harvest.awaiting(one.session) && (await record.calls(one.session, member.id)).length > 0) again.add(member.id);
        } while (again.has(member.id) && !halted());
      } catch (error) {
        // A stop during the open of a member or during the wait for a blocked session ends the conversation as a stop (C151).
        if (error instanceof TurnStopped) stoppedTurn = true;
        else if (failure === null) failure = { error };
      }
      typing.delete(member.id);
      again.delete(member.id);
      started.delete(member.id);
      settle();
    })();
  };
  // Ends the conversation once no line waits to be typed and no member has a waiting line.
  const settle = (): void => {
    if (ended || typing.size > 0) return;
    for (const session of opened.values()) if (ports.harvest.awaiting(session)) return;
    ended = true;
    if (failure === null) {
      const asking = askingOwner(replies, members, record).map((member) => `@${member.name}`).join(", ");
      if (stopped()) record.append("clubhouse", "the conversation ended: the owner stopped it");
      else if (asking === "") record.append("clubhouse", "the conversation settled");
      else record.append("clubhouse", `the conversation waits for the owner to answer ${asking}`);
    }
    finish();
  };
  // A reply of the leader or a worker during the relay: the room appends it and starts the members that it names. A reply is appended
  // while `replying` holds, so the watch of the record tells it from a report, a claim or a release of a worker.
  let replying = false;
  const unlisten = ports.harvest.on((event) => {
    if (ended || (event.kind !== "reply" && event.kind !== "no-reply" && event.kind !== "ended")) return false;
    const member = memberOf(event.session);
    if (member === undefined) return false;
    const waiting = ports.harvest.awaiting(event.session);
    if (event.kind === "reply") {
      const start = since.get(event.session);
      replying = true;
      let line: number;
      try {
        line = record.append(member.id, event.text, { elapsedMs: start === undefined ? null : record.now() - start, index: null });
      } finally {
        replying = false;
      }
      replies.push({ id: member.id, text: event.text, elapsedMs: start === undefined ? null : record.now() - start, line });
      if (!halted()) for (const target of replyTargets(member.id, event.text, leader, workers)) deliver(target);
    } else if (event.kind === "ended" && failure === null) {
      failure = { error: new Error(`member ${member.id}: ${event.reason}`) };
    }
    if (waiting) {
      // A line that the member took after the reply opens its next turn.
      if (event.kind === "reply") since.set(event.session, record.now());
    } else {
      since.delete(event.session);
      endWait(member.id);
    }
    settle();
    return true;
  });
  // Each appended line goes into the turn of each member of the relay with a waiting line that it is addressed to (C197), and a report, a
  // claim or a release of a worker starts the leader, which receives every line.
  const unwatch = record.watch(() => {
    if (ended || halted()) return;
    const last = record.lines.at(-1);
    if (!replying && last !== undefined && workers.some((member) => member.id === last.speaker)) deliver(leader);
    for (const member of members) {
      const session = opened.get(member.id);
      if (session === undefined || !took.has(member.id) || !ports.harvest.awaiting(session)) continue;
      void record.calls(session, member.id).then((calls) => {
        if (calls.length > 0 && !ended && ports.harvest.awaiting(session)) deliver(member, false);
      }).catch((error: unknown) => {
        if (failure === null) failure = { error };
      });
    }
  });
  // A value of core.sessions that ends a block lets the waiting lines go on; lineFree follows it.
  // An owner line during the relay starts the members that it names, the leader and each member of the relay
  // (docs/spec/room.md#owner-follow-up).
  const unfollow =
    bound.followUps?.(() => {
      if (ended) return;
      const text = record.lines.at(-1)?.text ?? "";
      const targets = new Set([...ownerTargets(text, leader, workers), ...members.filter((member) => took.has(member.id))]);
      for (const member of targets) deliver(member);
    }) ?? (() => {});
  // A stop of the owner drops the waiting lines of the members, so their turn ends give nothing, and ends the waits.
  const unstop =
    bound.stopping?.(() => {
      stoppedTurn = true;
      for (const session of opened.values()) ports.harvest.drop(session);
      for (const member of [...waits.keys()]) endWait(member);
      settle();
    }) ?? (() => {});
  for (const member of ownerTargets(message, leader, workers)) deliver(member);
  settle();
  try {
    await done;
  } finally {
    unlisten();
    unwatch();
    unfollow();
    unstop();
    for (const member of [...waits.keys()]) endWait(member);
  }
  if (failure !== null) throw (failure as { error: unknown }).error;
  return replies;
}

// Relays the last message of the owner in the record to its receivers (docs/spec/room.md#receivers) and runs the conversation that their
// replies start (docs/spec/room.md#conversation). `members` are the members of the group; a member without a session opens it through
// `ports.open` when its first line is typed.
export async function relayMessage(
  ports: RelayPorts,
  members: RelayGroupMember[],
  message: string,
  record: RoomRecord,
  bound: ConversationBound,
): Promise<MemberReply[]> {
  const leader = members.find((member) => member.id === bound.leader);
  if (leader === undefined) throw new Error(`the leader ${bound.leader} is no member of the group`);
  return runRelay(ports, leader, members, message, record, bound);
}
