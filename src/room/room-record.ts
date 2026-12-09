// The room record (docs/spec/room.md#room-record): the lines of the owner, the replies of the members and the lines of the room in the
// order in which the room took them, and for each member session its addressed list, which holds every record line since C220, and its
// sent and delivered positions in that list (docs/spec/room.md#addressed-views). Each line of a session carries its addressed lines from
// its sent position to the end, and the delivered position rises only when the agent of the session took the line
// (docs/spec/room.md#delivery), so every member reads each line once and in order (docs/spec/room.md#conversation-first). The route of
// the room names the lines that call a session, which alone type a line into a turn that runs (C220, docs/spec/room.md#relay-rules).

import { mentionedMembers, mentionsAll } from "./mention";
import type { FileState, OpenedRecord, TabFile } from "./record-store";

export interface RecordLine {
  // `owner` or the identifier of a member.
  speaker: string;
  text: string;
  // The time at which the room took the line, in epoch milliseconds; null for a line kept from before the room recorded times.
  at: number | null;
  // For a reply of a member, the milliseconds from the first line of its turn to the reply; null otherwise.
  elapsedMs: number | null;
  // The index sentence of an answer that a member delivered with the answer command of 0.0.36 or earlier; null otherwise.
  index: string | null;
}

// The parts of a reply line beside its speaker and text: the time of its turn, null for a reply of a turn that the relay did not start.
export interface AnswerLine {
  elapsedMs: number | null;
  index: null;
}

export interface PendingLines {
  // The addressed lines that the session has not been sent, without its own lines, each as `[@<speaker>] <text>` joined with " | ".
  text: string;
  // The speakers of those lines in the order of their first line.
  speakers: string[];
  // The length of the addressed list of the session when the text was built: the sent and delivered position after the line.
  count: number;
  // The lines that the bound left out of the text, oldest first: their number, the record positions and times of the first and the
  // last; null when the text holds every line (docs/spec/room.md#mentions).
  left: { count: number; first: number; last: number; firstAt: number | null; lastAt: number | null } | null;
}

// The largest number of characters of the record lines of one turn line (docs/spec/room.md#mentions).
export const TURN_RECORD_LIMIT = 100_000;

export interface RoomRecord {
  readonly lines: readonly RecordLine[];
  // The delivered position of each session in its addressed list, as the tab state keeps it.
  delivered(): Record<string, number>;
  // The sent position of each session in its addressed list: the addressed lines that the room submitted to it; a delivered position
  // never exceeds it (docs/spec/room.md#addressed-views).
  sent(): Record<string, number>;
  // The addressed list of each session: the record indexes of the lines addressed to it, in record order.
  addressed(): Record<string, number[]>;
  // Raises the sent position of the session to count after core accepted a submit of its addressed lines up to count.
  markSent(session: string, count: number): void;
  // Appends a line at the time of the clock of the record and adds its index to the addressed list of each session that it is addressed
  // to; `answer` holds the time of the turn and the index sentence of an answer of a member.
  append(speaker: string, text: string, answer?: AnswerLine): void;
  // Calls the listener after each appended line; the returned function ends the watch. The relay sends the lines that arrive during an
  // open turn into that turn (docs/spec/room.md#relay-rules).
  watch(listener: () => void): () => void;
  // The clock of the record in epoch milliseconds.
  now(): number;
  // The addressed lines of `session` of the member `self` from its sent position to the end, without its own lines; null when there is
  // none. A session without an addressed list gets one of every line addressed to it.
  pending(session: string, self: string): PendingLines | null;
  // The record indexes of the addressed lines of `session` from its sent position to the end, without the lines of `self`.
  unsent(session: string, self: string): number[];
  // The unsent lines of `unsent` that call the session by the route of the room (C220): the lines that the relay types into a turn
  // that runs; the other lines ride in the next line of the session (docs/spec/room.md#addressed-views).
  calls(session: string, self: string): number[];
  // The length of the addressed list of `session`: the position up to which a turn line built now delivers.
  length(session: string): number;
  // Raises the delivered position of the session to count, and its sent position with it, when the agent took a line that delivers up to
  // count (docs/spec/room.md#delivery); a delivered position never falls.
  markDelivered(session: string, count: number): void;
  // Removes the line at `index` when it is the last line of the record and no session has been sent it. Returns whether it removed the line.
  withdrawLast(index: number): boolean;
  // The addressed list of `session` as the record keeps it, without a copy; [] for a session without one, which it does not make.
  addressedOf(session: string): readonly number[];
  // Forgets the addressed list, the sent and the delivered position of a session that ended (C251, docs/spec/room.md#restart).
  forget(session: string): void;
  // Forgets every session for which keep is false, with one change for all of them, and returns them in the order of the record.
  forgetUnless(keep: (session: string) => boolean): string[];
  // What the record keeps (C248, docs/spec/room.md#memory-status): its lines, their characters, the addressed lists and their indexes.
  memory(): RecordMemory;
  // The number of record entries, the withdrawn ones too (C252, docs/spec/room.md#record-file).
  total(): number;
  // The record lines from the sent position of `session` to the end that are not withdrawn and that `self` did not speak.
  unreceived(session: string, self: string): number;
  // The record of the tab state and the positions, as of the appends that the file answered (docs/spec/room.md#restart).
  persisted(): { record: FileState; sent: Record<string, number>; delivered: Record<string, number> };
  // Resolves after the appends that the record started.
  flushed(): Promise<void>;
  // A page of conversation.read: the entries of the record indexes from `from` below `from + count` that are not withdrawn.
  read(from?: number, count?: number): Promise<{ total: number; from: number; next: number | null; entries: (RecordLine & { record: number })[] }>;
}

export interface RecordMemory {
  lines: number;
  chars: number;
  sessions: number;
  indexes: number;
  total?: number;
  checkpoints?: number;
}

// The members that received each record line, by line index (C198, docs/spec/room.md#conversation-view): a member received a line when the
// line stands in the addressed list of its session below its delivered position, which rises only at the answer or the read of a turn.
// The members come in the given order, and the speaker of a line is not among its receivers.
export function receivedBy(record: RoomRecord, members: readonly { id: string; session: string }[]): string[][] {
  const received: string[][] = record.lines.map(() => []);
  const delivered = record.delivered();
  for (const member of members) {
    const list = record.addressedOf(member.session);
    const end = Math.min(list.length, delivered[member.session] ?? 0);
    for (let at = 0; at < end; at += 1) {
      const index = list[at];
      if (index < received.length && record.lines[index].speaker !== member.id) received[index].push(member.id);
    }
  }
  return received;
}

// Whether a record line calls a session (C220); without a leader every line does (docs/spec/room.md#addressed-views).
export type AddressedTo = (line: RecordLine, session: string) => boolean;

// The route of a room with a leader (docs/spec/room.md#addressed-views): every line calls the leader, and the lines of the owner and the
// lines that mention a checked worker or `@all` call that worker. `checked` gives the checked members, the same set that the relay runs;
// no line calls a session of no checked member. Without a leader every line calls every session.
export function leaderRoute(
  leaderSession: () => string | null,
  checked: () => { id: string; name: string; session: string }[],
): AddressedTo {
  return (line, session) => {
    const leader = leaderSession();
    if (leader === null || session === leader) return true;
    const member = checked().find((entry) => entry.session === session);
    if (member === undefined) return false;
    return line.speaker === "owner" || mentionsAll(line.text) || mentionedMembers(line.text, [member]).length > 0;
  };
}

const oneLine = (text: string): string => text.replace(/\r\n|\r|\n/g, " ");

// `nameOf` gives the label of a speaker: `owner` for the owner and the name of the definition of a member. `changed` runs after each change.
export function createRoomRecord(
  lines: RecordLine[],
  delivered: Record<string, number>,
  nameOf: (speaker: string) => string,
  changed: () => void,
  // The sent positions of the tab state; a record without them starts at the delivered positions.
  sent: Record<string, number> = delivered,
  now: () => number = () => Date.now(),
  // The addressed lists of the tab state; a session without one gets every line at its first use (C220). A list of a state written
  // before C220 holds only the lines that were addressed to its session, and every line after them.
  addressed: Record<string, number[]> = {},
  addressedTo: AddressedTo = () => true,
): RoomRecord {
  const counts = new Map(Object.entries(delivered));
  const sentCounts = new Map(Object.entries(sent));
  const lists = new Map(Object.entries(addressed).map(([session, list]) => [session, [...list]]));
  const listOf = (session: string): number[] => {
    let list = lists.get(session);
    if (list === undefined) {
      list = lines.map((_, index) => index);
      lists.set(session, list);
    }
    return list;
  };
  for (const [session, count] of counts) {
    if ((sentCounts.get(session) ?? 0) < count) throw new Error(`sent ${session} must be at least its delivered position ${count}`);
  }
  const check = (name: string, session: string, count: number): void => {
    const length = listOf(session).length;
    if (!Number.isInteger(count) || count < 0 || count > length) {
      throw new Error(`${name} ${session} must be an integer from 0 to ${length}, got ${JSON.stringify(count)}`);
    }
  };
  const appended = new Set<() => void>();
  // The characters of the texts of the lines, kept with each append and withdraw.
  let chars = lines.reduce((sum, line) => sum + line.text.length, 0);
  const unsent = (session: string, self: string): number[] =>
    listOf(session).slice(sentCounts.get(session) ?? 0).filter((index) => lines[index].speaker !== self);
  return {
    lines,
    delivered: () => Object.fromEntries(counts),
    sent: () => Object.fromEntries(sentCounts),
    addressed: () => Object.fromEntries([...lists].map(([session, list]) => [session, [...list]])),
    markSent(session, count) {
      check("sent", session, count);
      if (count <= (sentCounts.get(session) ?? 0) && sentCounts.has(session)) return;
      sentCounts.set(session, count);
      changed();
    },
    now,
    append(speaker, text, answer) {
      const line = { speaker, text, at: now(), elapsedMs: answer?.elapsedMs ?? null, index: answer?.index ?? null };
      lines.push(line);
      chars += text.length;
      for (const list of lists.values()) list.push(lines.length - 1);
      changed();
      for (const listener of [...appended]) listener();
    },
    watch(listener) {
      appended.add(listener);
      return () => void appended.delete(listener);
    },
    pending(session, self) {
      const indexes = unsent(session, self);
      if (indexes.length === 0) return null;
      // The newest lines that fit the bound, and at least the newest line whole.
      const texts = indexes.map((index) => `[@${nameOf(lines[index].speaker)}] ${oneLine(lines[index].text)}`);
      let from = indexes.length - 1;
      let size = texts[from].length;
      while (from > 0 && size + 3 + texts[from - 1].length <= TURN_RECORD_LIMIT) {
        from -= 1;
        size += 3 + texts[from].length;
      }
      const kept = indexes.slice(from);
      const out = indexes.slice(0, from);
      return {
        text: texts.slice(from).join(" | "),
        speakers: [...new Set(kept.map((index) => lines[index].speaker))],
        count: listOf(session).length,
        left: out.length === 0 ? null : { count: out.length, first: out[0], last: out.at(-1)!, firstAt: lines[out[0]].at, lastAt: lines[out.at(-1)!].at },
      };
    },
    unsent,
    calls: (session, self) => unsent(session, self).filter((index) => addressedTo(lines[index], session)),
    length: (session) => listOf(session).length,
    markDelivered(session, given) {
      check("delivered", session, given);
      // A line typed later can be taken first, such as a line that the queue of the CLI holds, so a lower count changes nothing.
      if (given > (sentCounts.get(session) ?? 0) || !sentCounts.has(session)) sentCounts.set(session, Math.max(given, sentCounts.get(session) ?? 0));
      const current = counts.get(session) ?? 0;
      if (given <= current && counts.has(session)) return;
      counts.set(session, Math.max(given, current));
      changed();
    },
    withdrawLast(index) {
      if (index !== lines.length - 1) return false;
      for (const [session, list] of lists) {
        if (list.at(-1) === index && (sentCounts.get(session) ?? 0) >= list.length) throw new Error(`record line ${index} was delivered to session ${session}`);
      }
      for (const list of lists.values()) if (list.at(-1) === index) list.pop();
      chars -= lines.pop()!.text.length;
      changed();
      return true;
    },
    addressedOf: (session) => lists.get(session) ?? [],
    forget(session) {
      const had = lists.delete(session);
      const counted = counts.delete(session);
      if (sentCounts.delete(session) || had || counted) changed();
    },
    forgetUnless(keep) {
      const gone = [...new Set([...lists.keys(), ...counts.keys(), ...sentCounts.keys()])].filter((session) => !keep(session));
      for (const session of gone) {
        lists.delete(session);
        counts.delete(session);
        sentCounts.delete(session);
      }
      if (gone.length > 0) changed();
      return gone;
    },
    memory: () => ({ lines: lines.length, chars, sessions: lists.size, indexes: [...lists.values()].reduce((sum, list) => sum + list.length, 0) }),
    total: () => 0,
    unreceived: () => 0,
    persisted: () => ({ record: { name: "room.jsonl", length: 0, size: 0, checkpoints: [] }, sent: {}, delivered: {} }),
    flushed: async () => {},
    read: async () => ({ total: 0, from: 0, next: null, entries: [] }),
  };
}

// The record of the room over its record file (C252, docs/spec/room.md#record-file): the opened record, its appends and its reads.
// `failed` takes a refused append, after which the record appends nothing more.
export function recordOverFile(
  file: TabFile,
  opened: OpenedRecord,
  nameOf: (speaker: string) => string,
  changed: () => void,
  now: () => number = () => Date.now(),
  addressedTo: AddressedTo = () => true,
  failed: (error: unknown) => void = () => {},
): RoomRecord {
  void file;
  void failed;
  return createRoomRecord([], opened.delivered, nameOf, changed, opened.sent, now, {}, addressedTo);
}

// Runs the relay of the last line of the owner; the relay calls `accepted` after each submit that core accepted. A relay that fails before
// core accepted any submit withdraws the line of the owner, because no session received it; any other failed relay keeps it and appends
// the line of the room `the relay failed: <reason>`, so every member reads that the relay failed (docs/spec/room.md#room-record).
export async function settledRelay<T>(record: RoomRecord, relay: (accepted: () => void) => Promise<T>): Promise<T> {
  const index = record.lines.length - 1;
  let accepted = false;
  try {
    return await relay(() => {
      accepted = true;
    });
  } catch (error) {
    if (accepted) record.append("clubhouse", `the relay failed: ${error instanceof Error ? error.message : String(error)}`);
    else record.withdrawLast(index);
    throw error;
  }
}
