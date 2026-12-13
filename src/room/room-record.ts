// The room record (docs/spec/room.md#room-record): the lines of the owner, the replies of the members and the lines of the room in the
// order in which the room took them, kept in the record file room.jsonl of the room tab (C252, docs/spec/room.md#record-file), and for
// each member session its sent and delivered record indexes (docs/spec/room.md#addressed-views). Each line of a session carries the
// entries from its sent index to the end, without the withdrawn entries and its own lines, and the delivered index rises only when the
// agent of the session took the line (docs/spec/room.md#delivery), so every member reads each line once and in order
// (docs/spec/room.md#conversation-first). The route of the room names the lines that call a session, which alone type a line into a turn
// that runs (C220, docs/spec/room.md#relay-rules). The page keeps the newest page of entries; the older entries are read from the file.

import { mentionedMembers, mentionsAll } from "./mention";
import { cutReply, ENTRY_SCALARS, movedRecord, nextCheckpoints, PAGE_ENTRIES, recordLine, scalarCount, type FileEntry } from "./record-file";
import { memoryTabFile, readEntries, type FileState, type IndexedEntry, type OpenedRecord, type SpeakerCounts, type TabFile } from "./record-store";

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

// A record line with its record index, its place among the entry lines of the record file (docs/spec/room.md#record-file).
export interface KeptLine extends RecordLine {
  record: number;
}

// The parts of a reply line beside its speaker and text: the time of its turn, null for a reply of a turn that the relay did not start.
export interface AnswerLine {
  elapsedMs: number | null;
  index: null;
}

export interface PendingLines {
  // The record lines that the session has not been sent, without its own lines and the withdrawn ones, each as `[@<speaker>] <text>`
  // joined with " | ".
  text: string;
  // The speakers of those lines in the order of their first line.
  speakers: string[];
  // The number of record entries when the text was built: the sent and delivered index after the line.
  count: number;
  // The lines that the bound left out of the text, oldest first: their number, the record indexes and times of the first and the
  // last; null when the text holds every line (docs/spec/room.md#mentions).
  left: { count: number; first: number; last: number; firstAt: number | null; lastAt: number | null } | null;
}

// The largest number of characters of the record lines of one turn line (docs/spec/room.md#mentions).
export const TURN_RECORD_LIMIT = 100_000;

// A page of conversation.read (docs/spec/room.md#record-file).
export interface RecordPage {
  total: number;
  from: number;
  next: number | null;
  entries: KeptLine[];
}

export interface RoomRecord {
  /** Ends the appends to the record file, whose tab is gone: a later line stays in memory only (docs/spec/room.md#restart). */
  close(): void;
  // The kept entries without the withdrawn ones, in record order: the newest page (docs/spec/room.md#record-file).
  readonly lines: readonly KeptLine[];
  // The delivered record index of each session, as the tab state keeps it.
  delivered(): Record<string, number>;
  // The sent record index of each session: the entries that the room submitted to it; a delivered index never exceeds it
  // (docs/spec/room.md#addressed-views).
  sent(): Record<string, number>;
  // Raises the sent index of the session to count after core accepted a submit of the entries below count.
  markSent(session: string, count: number): void;
  // Appends a line at the time of the clock of the record, as a line of the record file, and returns its record index; `answer` holds
  // the time of the turn of an answer of a member. A reply over ENTRY_SCALARS keeps its first ones and is followed by the line of the room
  // that says so, and a line of the room over it keeps its first ones (C252, docs/spec/room.md#record-file).
  append(speaker: string, text: string, answer?: AnswerLine): number;
  // Calls the listener after each appended line; the returned function ends the watch. The relay sends the lines that arrive during an
  // open turn into that turn (docs/spec/room.md#relay-rules).
  watch(listener: () => void): () => void;
  // The clock of the record in epoch milliseconds.
  now(): number;
  // The lines of `session` of the member `self` from its sent index to the end, without its own lines and the withdrawn ones; null when
  // there is none. The lines before the kept page are read from the file (docs/spec/room.md#record-file).
  pending(session: string, self: string): Promise<PendingLines | null>;
  // The record indexes of the lines of `session` from its sent index to the end, without the lines of `self` and the withdrawn ones.
  unsent(session: string, self: string): Promise<number[]>;
  // The unsent lines of `unsent` that call the session by the route of the room (C220): the lines that the relay types into a turn
  // that runs; the other lines ride in the next line of the session (docs/spec/room.md#addressed-views).
  calls(session: string, self: string): Promise<number[]>;
  // The number of the lines of `unsent`, from the counts of the record (docs/spec/room.md#conversation-status).
  unreceived(session: string, self: string): number;
  // Raises the delivered index of the session to count, and its sent index with it, when the agent took a line that delivers up to count
  // (docs/spec/room.md#delivery); a delivered index never falls.
  markDelivered(session: string, count: number): void;
  // Withdraws the entry at `index` when it is the last entry of the record and no session has been sent it: appends `{withdrawn: index}`
  // (docs/spec/room.md#record-file). Returns whether it withdrew the entry.
  withdrawLast(index: number): boolean;
  // Forgets the sent and the delivered index of a session that ended (C251, docs/spec/room.md#restart).
  forget(session: string): void;
  // Forgets every session for which keep is false, with one change for all of them, and returns them in the order of the record.
  forgetUnless(keep: (session: string) => boolean): string[];
  // What the record keeps (C248, docs/spec/room.md#memory-status).
  memory(): RecordMemory;
  // The number of record entries, the withdrawn ones too (C252, docs/spec/room.md#record-file).
  total(): number;
  // The record of the tab state and the positions, as of the appends that the file answered, so the state counts no entry that the file
  // does not hold (docs/spec/room.md#restart).
  persisted(): { record: FileState; sent: Record<string, number>; delivered: Record<string, number> };
  // Resolves after the appends that the record started.
  flushed(): Promise<void>;
  // A page of conversation.read: the entries of the record indexes from `from` below `from + count` that are not withdrawn.
  read(from?: number, count?: number): Promise<RecordPage>;
  // The entries that the view shows: the earlier pages that the person scrolled to, then the kept page, in record order.
  shown(): readonly KeptLine[];
  // Reads the page before the first shown entry for the view and answers the number of its entries; 0 at the start of the record.
  earlier(): Promise<number>;
  // Drops the earlier pages when the view returns to the newest entries.
  dropEarlier(): void;
}

export interface RecordMemory {
  // The kept entries and the characters of their texts.
  lines: number;
  chars: number;
  // The record entries in the file and the checkpoints that the room keeps.
  total: number;
  checkpoints: number;
  // The sessions whose positions the room keeps.
  sessions: number;
}

// The members that received each kept line, by its place in `lines` (C198, docs/spec/room.md#conversation-view): a member received a
// line when its record index is below the delivered index of its session, which rises only at the answer or the read of a turn. The
// members come in the given order, and the speaker of a line is not among its receivers.
export function receivedBy(record: RoomRecord, members: readonly { id: string; session: string }[]): string[][] {
  const delivered = record.delivered();
  return record.lines.map((line) =>
    members.filter((member) => line.record < (delivered[member.session] ?? 0) && line.speaker !== member.id).map((member) => member.id));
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
const keptLine = (one: IndexedEntry): KeptLine => ({ ...one.entry, record: one.record });
const zero = (): SpeakerCounts => ({ size: 0, by: {} });
const counted = (counts: SpeakerCounts, speaker: string, step: number): void => {
  counts.size += step;
  counts.by[speaker] = (counts.by[speaker] ?? 0) + step;
  if (counts.by[speaker] === 0) delete counts.by[speaker];
};

// The record of lines that start at record index 0, over a record file in memory, with the sent and delivered record indexes: the record
// of a test and of a page without a tab file. `nameOf` gives the label of a speaker: `owner` for the owner and the name of the definition
// of a member. `changed` runs after each change.
export function createRoomRecord(
  lines: RecordLine[],
  delivered: Record<string, number>,
  nameOf: (speaker: string) => string,
  changed: () => void,
  // The sent indexes of the tab state; a record without them starts at the delivered indexes.
  sent: Record<string, number> = delivered,
  now: () => number = () => Date.now(),
  addressedTo: AddressedTo = () => true,
): RoomRecord {
  const entries: FileEntry[] = lines.map(({ speaker, text, at, elapsedMs, index }) => ({ speaker, text, at, elapsedMs, index }));
  const moved = movedRecord({ conversation: entries, addressed: {}, sent: {}, delivered: {} });
  const counts = zero();
  const before: Record<string, SpeakerCounts> = {};
  entries.forEach((entry, index) => {
    for (const [session, position] of Object.entries(sent)) if (position === index) before[session] = { size: counts.size, by: { ...counts.by } };
    counted(counts, entry.speaker, 1);
  });
  for (const [session, position] of Object.entries(sent)) if (position >= entries.length) before[session] = { size: counts.size, by: { ...counts.by } };
  const opened: OpenedRecord = {
    state: { ...moved.record, counts, sentCounts: before },
    page: entries.map((entry, record) => ({ record, entry })).slice(-PAGE_ENTRIES),
    withdrawn: [],
    sent,
    delivered,
    write: false,
  };
  return recordOverFile(memoryTabFile(moved.text), opened, nameOf, changed, now, addressedTo);
}

// The record of the room over its record file (C252, docs/spec/room.md#record-file): the opened record, its appends one after the other
// in the order in which the room took the lines, and its reads. `failed` takes a refused append, after which the record appends nothing
// more to the file, so no later line stands at another record index than the record gave it.
export function recordOverFile(
  file: TabFile,
  opened: OpenedRecord,
  nameOf: (speaker: string) => string,
  changed: () => void,
  now: () => number = () => Date.now(),
  addressedTo: AddressedTo = () => true,
  failed: (error: unknown) => void = () => {},
): RoomRecord {
  // The record of the answered appends with the counts of their entries, and the number of entries that the room took.
  let state: FileState = {
    ...opened.state,
    checkpoints: opened.state.checkpoints.map((point) => ({ ...point })),
    counts: { size: opened.state.counts.size, by: { ...opened.state.counts.by } },
    sentCounts: {},
  };
  let total = opened.state.length;
  const withdrawn = new Set(opened.withdrawn);
  // The newest page without the withdrawn entries, changed in place so a reader keeps the same array.
  const kept: KeptLine[] = opened.page.filter((one) => !withdrawn.has(one.record)).map(keptLine);
  // The earlier pages that the view reads while the person scrolls up, right before the kept page, so the shown entries are one range;
  // an entry that leaves the kept page joins them while they are shown (docs/spec/room.md#record-file).
  let earlierLines: KeptLine[] = [];
  let shownFrom: number | null = null;
  const keptStart = (): number => Math.max(0, total - PAGE_ENTRIES);
  let chars = kept.reduce((sum, line) => sum + line.text.length, 0);
  // The counts of the entries that are not withdrawn: of the record, and of the part before the sent index of each session.
  const counts: SpeakerCounts = { size: opened.state.counts.size, by: { ...opened.state.counts.by } };
  const before = new Map(Object.entries(opened.state.sentCounts).map(([session, one]) => [session, { size: one.size, by: { ...one.by } }]));
  const deliveredCounts = new Map(Object.entries(opened.delivered));
  const sentCounts = new Map(Object.entries(opened.sent));
  // The sent index that the counts of `before` stand for, which the state writes with them; it lags the sent index only while the file
  // gives the counts of a sent index more than a page back.
  const beforeAt = new Map([...sentCounts].filter(([session]) => before.has(session)));
  for (const [session, count] of deliveredCounts) {
    if ((sentCounts.get(session) ?? 0) < count) throw new Error(`sent ${session} must be at least its delivered index ${count}`);
  }
  const check = (name: string, session: string, count: number): void => {
    if (!Number.isInteger(count) || count < 0 || count > total) {
      throw new Error(`${name} ${session} must be an integer from 0 to ${total}, got ${JSON.stringify(count)}`);
    }
  };
  const appended = new Set<() => void>();
  let tail: Promise<void> = Promise.resolve();
  let refused = false;
  const write = (line: string, entry: number | null, speaker: string, step: number): void => {
    tail = tail.then(async () => {
      if (refused) return;
      try {
        const answer = await file.append(line);
        if (answer.offset !== state.size) throw new Error(`room record: ${state.name} answered an append at ${answer.offset}, the record counts ${state.size} bytes`);
        state = {
          ...state,
          length: entry === null ? state.length : entry + 1,
          size: answer.size,
          checkpoints: entry === null ? state.checkpoints : nextCheckpoints(state.checkpoints, entry, answer.offset, answer.size),
        };
        counted(state.counts, speaker, step);
      } catch (error) {
        refused = true;
        failed(error);
        return;
      }
      changed();
    });
  };
  // The entries from record index `from` below `to` that are not withdrawn: the kept ones from memory and the others from the file, after
  // the appends that the record started.
  const entriesOf = async (from: number, to: number): Promise<KeptLine[]> => {
    const start = keptStart();
    const older: KeptLine[] = [];
    if (from < Math.min(to, start)) {
      await tail;
      const read = await readEntries(file, state.checkpoints, state.size, from, Math.min(to, start));
      const gone = new Set([...read.withdrawn, ...withdrawn]);
      for (const one of read.entries) if (!gone.has(one.record)) older.push(keptLine(one));
    }
    return [...older, ...kept.filter((line) => line.record >= from && line.record < to)];
  };
  // The counts of the entries from record index `from` to the end that are not withdrawn.
  const countsFrom = async (from: number): Promise<SpeakerCounts> => {
    const part = zero();
    for (const line of await entriesOf(from, total)) counted(part, line.speaker, 1);
    return part;
  };
  // The counts before the sent index of a session: the counts of the record without those from the index, which the kept page holds
  // unless more than a page of entries arrived since the line was built; then the file gives them and the change follows.
  const recount = (session: string, count: number): void => {
    const subtract = (part: SpeakerCounts): SpeakerCounts => {
      const one = { size: counts.size, by: { ...counts.by } };
      for (const [speaker, number] of Object.entries(part.by)) counted(one, speaker, -number);
      return one;
    };
    if (count >= keptStart()) {
      const part = zero();
      for (const line of kept) if (line.record >= count) counted(part, line.speaker, 1);
      before.set(session, subtract(part));
      beforeAt.set(session, count);
      return;
    }
    void countsFrom(count).then((part) => {
      if (sentCounts.get(session) !== count) return;
      before.set(session, subtract(part));
      beforeAt.set(session, count);
      changed();
    }).catch((error: unknown) => failed(error));
  };
  const unreceived = (session: string, self: string): number => {
    const part = before.get(session) ?? zero();
    return counts.size - part.size - ((counts.by[self] ?? 0) - (part.by[self] ?? 0));
  };
  const unsentLines = async (session: string, self: string): Promise<KeptLine[]> =>
    (await entriesOf(sentCounts.get(session) ?? 0, total)).filter((line) => line.speaker !== self);
  const label = (line: KeptLine): string => `[@${nameOf(line.speaker)}] ${oneLine(line.text)}`;
  const room: RoomRecord = {
    close: () => void (refused = true),
    lines: kept,
    delivered: () => Object.fromEntries(deliveredCounts),
    sent: () => Object.fromEntries(sentCounts),
    markSent(session, count) {
      check("sent", session, count);
      if (count <= (sentCounts.get(session) ?? 0) && sentCounts.has(session)) return;
      sentCounts.set(session, count);
      recount(session, count);
      changed();
    },
    now,
    append(speaker, given, answer) {
      const cut = answer === undefined ? null : cutReply(nameOf(speaker), given);
      const text = cut?.text ?? (speaker === "clubhouse" && scalarCount(given) > ENTRY_SCALARS ? Array.from(given).slice(0, ENTRY_SCALARS).join("") : given);
      const record = total;
      const line: KeptLine = { speaker, text, at: now(), elapsedMs: answer?.elapsedMs ?? null, index: answer?.index ?? null, record };
      total += 1;
      kept.push(line);
      chars += text.length;
      while (kept.length > 0 && kept[0].record < keptStart()) {
        const left = kept.shift()!;
        if (shownFrom === null) chars -= left.text.length;
        else earlierLines.push(left);
      }
      counted(counts, speaker, 1);
      write(recordLine({ speaker, text, at: line.at, elapsedMs: line.elapsedMs, index: line.index }), record, speaker, 1);
      changed();
      for (const listener of [...appended]) listener();
      if (cut !== null) room.append("clubhouse", cut.note);
      return record;
    },
    watch(listener) {
      appended.add(listener);
      return () => void appended.delete(listener);
    },
    async pending(session, self) {
      // A line holds only entries that the file answered, so the state that follows its submit counts every entry that it sent and a
      // restart sends none of them again (decision of 2026-12-09).
      for (let seen = tail; ; seen = tail) {
        await seen;
        if (seen === tail) break;
      }
      if (refused) return null;
      const from = sentCounts.get(session) ?? 0;
      const count = total;
      // The newest lines that fit the bound, and at least the newest line whole; `out` is the newest line left out.
      const taken: KeptLine[] = [];
      let size = 0;
      let out: KeptLine | null = null;
      const take = (line: KeptLine): boolean => {
        if (line.speaker === self || line.record < from) return true;
        const length = label(line).length;
        if (taken.length > 0 && size + 3 + length > TURN_RECORD_LIMIT) {
          out = line;
          return false;
        }
        size += (taken.length > 0 ? 3 : 0) + length;
        taken.push(line);
        return true;
      };
      let full = false;
      for (let at = kept.length - 1; at >= 0 && !full; at -= 1) full = !take(kept[at]);
      // The lines before the kept page, read back from it by the checkpoints.
      let end = keptStart();
      while (!full && end > from) {
        const start = Math.max(from, state.checkpoints.filter((point) => point.index < end).at(-1)?.index ?? 0);
        const older = await entriesOf(start, end);
        for (let at = older.length - 1; at >= 0 && !full; at -= 1) full = !take(older[at]);
        end = start;
      }
      if (taken.length === 0) return null;
      taken.reverse();
      const left = unreceived(session, self) - taken.length;
      let first: KeptLine | null = null;
      if (left > 0) {
        for (let start = from; first === null && start < count; ) {
          const next = state.checkpoints.find((point) => point.index > start)?.index ?? count;
          first = (await entriesOf(start, next)).find((line) => line.speaker !== self) ?? null;
          start = next;
        }
      }
      const last = out as KeptLine | null;
      return {
        text: taken.map(label).join(" | "),
        speakers: [...new Set(taken.map((line) => line.speaker))],
        count,
        left: left <= 0 || first === null || last === null ? null : { count: left, first: first.record, last: last.record, firstAt: first.at, lastAt: last.at },
      };
    },
    unsent: async (session, self) => (await unsentLines(session, self)).map((line) => line.record),
    calls: async (session, self) => (await unsentLines(session, self)).filter((line) => addressedTo(line, session)).map((line) => line.record),
    unreceived,
    markDelivered(session, given) {
      check("delivered", session, given);
      // A line typed later can be taken first, such as a line that the queue of the CLI holds, so a lower count changes nothing.
      if (given > (sentCounts.get(session) ?? 0) || !sentCounts.has(session)) {
        sentCounts.set(session, Math.max(given, sentCounts.get(session) ?? 0));
        recount(session, sentCounts.get(session)!);
      }
      const current = deliveredCounts.get(session) ?? 0;
      if (given <= current && deliveredCounts.has(session)) return;
      deliveredCounts.set(session, Math.max(given, current));
      changed();
    },
    withdrawLast(index) {
      if (index !== total - 1 || withdrawn.has(index)) return false;
      for (const [session, count] of sentCounts) if (count > index) throw new Error(`record line ${index} was delivered to session ${session}`);
      const at = kept.findIndex((line) => line.record === index);
      withdrawn.add(index);
      // The last entry is the newest kept line.
      const [line] = kept.splice(at, 1);
      chars -= line.text.length;
      counted(counts, line.speaker, -1);
      write(recordLine({ withdrawn: index }), null, line.speaker, -1);
      changed();
      return true;
    },
    forget(session) {
      const had = deliveredCounts.delete(session);
      before.delete(session);
      beforeAt.delete(session);
      if (sentCounts.delete(session) || had) changed();
    },
    forgetUnless(keep) {
      const gone = [...new Set([...deliveredCounts.keys(), ...sentCounts.keys()])].filter((session) => !keep(session));
      for (const session of gone) {
        deliveredCounts.delete(session);
        sentCounts.delete(session);
        before.delete(session);
        beforeAt.delete(session);
      }
      if (gone.length > 0) changed();
      return gone;
    },
    memory: () => ({
      lines: earlierLines.length + kept.length,
      chars,
      total,
      checkpoints: state.checkpoints.length,
      sessions: new Set([...deliveredCounts.keys(), ...sentCounts.keys()]).size,
    }),
    total: () => total,
    // The sent index of each session with the counts that stand for it, and the delivered index within it.
    persisted: () => {
      const sent = Object.fromEntries(beforeAt);
      const delivered = Object.fromEntries([...deliveredCounts].filter(([session]) => beforeAt.has(session))
        .map(([session, count]) => [session, Math.min(count, beforeAt.get(session)!)]));
      const sentCounts = Object.fromEntries([...beforeAt.keys()].map((session) => [session, { size: before.get(session)!.size, by: { ...before.get(session)!.by } }]));
      return {
        record: { ...state, checkpoints: state.checkpoints.map((point) => ({ ...point })), counts: { size: state.counts.size, by: { ...state.counts.by } }, sentCounts },
        sent,
        delivered,
      };
    },
    flushed: () => tail,
    async read(from = 0, count = PAGE_ENTRIES) {
      if (!Number.isInteger(from) || from < 0) throw new Error(`conversation.read from must be a non-negative integer, got ${JSON.stringify(from)}`);
      if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error(`conversation.read count must be an integer from 1 to 1000, got ${JSON.stringify(count)}`);
      if (from > total) throw new Error(`from ${from} is past the record of ${total} entries`);
      const to = Math.min(from + count, total);
      return { total, from, next: to < total ? to : null, entries: (await entriesOf(from, to)).map((line) => ({ ...line })) };
    },
    shown: () => (shownFrom === null ? kept : [...earlierLines, ...kept]),
    async earlier() {
      const top = shownFrom ?? keptStart();
      if (top === 0) return 0;
      const from = Math.max(0, top - PAGE_ENTRIES);
      const read = await entriesOf(from, top);
      earlierLines = [...read, ...earlierLines];
      chars += read.reduce((sum, line) => sum + line.text.length, 0);
      shownFrom = from;
      return top - from;
    },
    dropEarlier() {
      if (shownFrom === null) return;
      chars -= earlierLines.reduce((sum, line) => sum + line.text.length, 0);
      earlierLines = [];
      shownFrom = null;
    },
  };
  return room;
}

// Runs the relay of the last line of the owner; the relay calls `accepted` after each submit that core accepted. A relay that fails before
// core accepted any submit withdraws the line of the owner, because no session received it; any other failed relay keeps it and appends
// the line of the room `the relay failed: <reason>`, so every member reads that the relay failed (docs/spec/room.md#room-record).
export async function settledRelay<T>(record: RoomRecord, relay: (accepted: () => void) => Promise<T>): Promise<T> {
  const index = record.total() - 1;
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
