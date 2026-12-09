// The record file of the room through the tab file calls of core (C252, docs/spec/room.md#record-file): the appends, the reads of a
// range and the removal of `room.jsonl` of the room tab (core F2043, docs/spec/native-surfaces.md#data-files), the open of the record
// at start, which moves a state written before C252 and takes the appends whose state write did not happen, and the reads of the entries
// of a range of record indexes by the checkpoints.
import { movedRecord, nextCheckpoints, PAGE_ENTRIES, readLines, readRanges, READ_BYTES, RECORD_FILE, type Checkpoint, type FileEntry, type ReadLines } from "./record-file";

// A tab file of the room tab: the answers of `runtime.dataFile.append`, `runtime.dataFile.read` and `runtime.dataFile.remove` with
// `tab: true`.
export interface TabFile {
  append(text: string): Promise<{ offset: number; size: number }>;
  read(from: number, to: number): Promise<{ text: string; size: number }>;
  remove(): Promise<void>;
}

// The record of the tab state: the file name, the number of record entries, the size of the file after the last append whose state the
// room wrote, and the checkpoints (docs/spec/room.md#restart).
export interface FileState {
  name: string;
  length: number;
  size: number;
  checkpoints: Checkpoint[];
}

// An entry of the record with its record index.
export interface IndexedEntry {
  record: number;
  entry: FileEntry;
}

// The counts of the entries of a part of the record that are not withdrawn: all of them and those of each speaker.
export interface SpeakerCounts {
  size: number;
  by: Record<string, number>;
}

// The record as the room opens it: the file state after the move and the catch-up, the newest page, the withdrawn record indexes that the
// reads named, the counts of the whole record and of the part before the sent position of each session, the positions as record indexes,
// and whether the state needs a write because the open moved or caught up the record.
export interface OpenedRecord {
  state: FileState;
  page: IndexedEntry[];
  withdrawn: number[];
  counts: SpeakerCounts;
  before: Record<string, SpeakerCounts>;
  sent: Record<string, number>;
  delivered: Record<string, number>;
  write: boolean;
}

// The stored part of the tab state that the open reads: the record of a state of C252, or the conversation and the addressed lists of a
// state written before it, and the positions.
export interface StoredPositions {
  record?: FileState;
  conversation: FileEntry[];
  addressed: Record<string, number[]>;
  sent: Record<string, number>;
  delivered: Record<string, number>;
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const byteLength = (text: string): number => new TextEncoder().encode(text).length;

// The tab file `name` of the view through its view calls; an answer of another form is refused with `<call> answered <answer>`.
export function viewTabFile(request: (method: string, params: unknown) => Promise<unknown>, name: string = RECORD_FILE): TabFile {
  const refused = (method: string, answer: unknown): never => {
    throw new Error(`${method} answered ${JSON.stringify(answer)}`);
  };
  return {
    async append(text) {
      const method = "runtime.dataFile.append";
      const answer = (await request(method, { name, text, tab: true })) as { offset?: unknown; size?: unknown } | null;
      if (typeof answer !== "object" || answer === null || !isCount(answer.offset) || !isCount(answer.size)) return refused(method, answer);
      return { offset: answer.offset, size: answer.size };
    },
    async read(from, to) {
      const method = "runtime.dataFile.read";
      const answer = (await request(method, { name, from, to, tab: true })) as { text?: unknown; size?: unknown } | null;
      if (typeof answer !== "object" || answer === null || typeof answer.text !== "string" || !isCount(answer.size)) return refused(method, answer);
      return { text: answer.text, size: answer.size };
    },
    async remove() {
      await request("runtime.dataFile.remove", { name, tab: true });
    },
  };
}

// A tab file in memory, which answers as core does: the byte offsets of UTF-8, and the refusals of a range outside the file, longer than
// a read or cutting a character (core docs/spec/native-surfaces.md#data-files).
export function memoryTabFile(initial = "", name: string = RECORD_FILE): TabFile & { text(): string } {
  let bytes = new TextEncoder().encode(initial);
  return {
    async append(text) {
      const added = new TextEncoder().encode(text);
      const offset = bytes.length;
      const next = new Uint8Array(offset + added.length);
      next.set(bytes);
      next.set(added, offset);
      bytes = next;
      return { offset, size: bytes.length };
    },
    async read(from, to) {
      if (from > to || to > bytes.length) throw new Error(`data file ${name}: range ${from} to ${to} is outside 0 to ${bytes.length}`);
      if (to - from > READ_BYTES) throw new Error(`data file ${name}: range ${from} to ${to} is longer than ${READ_BYTES} bytes`);
      try {
        return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(from, to)), size: bytes.length };
      } catch {
        throw new Error(`data file ${name}: bytes ${from} to ${to} are not UTF-8`);
      }
    },
    async remove() {
      bytes = new Uint8Array(0);
    },
    text: () => new TextDecoder().decode(bytes),
  };
}

// Reads the entries of the record indexes from `from` below `to` and the withdrawals in the ranges that hold them. A withdrawal follows
// the line of its entry, because the room withdraws only its last entry, so a range that ends at a checkpoint or at the end of the file
// holds the withdrawal of each of its entries. The line numbers of a refusal count the lines from the checkpoint of the first read as if no
// withdrawal stood before it.
export async function readEntries(file: TabFile, checkpoints: readonly Checkpoint[], size: number, from: number, to: number): Promise<ReadLines> {
  const read: ReadLines = { entries: [], withdrawn: [], next: from };
  if (from >= to) return read;
  let next = checkpoints.filter((checkpoint) => checkpoint.index <= from).at(-1)?.index ?? 0;
  let line = next + 1;
  for (const range of readRanges(checkpoints, size, from, to)) {
    const { text } = await file.read(range.from, range.to);
    const lines = readLines(text, next, line);
    line += text.split("\n").length - 1;
    next = lines.next;
    read.withdrawn.push(...lines.withdrawn);
    for (const one of lines.entries) if (one.record >= from && one.record < to) read.entries.push(one);
  }
  read.next = Math.min(next, to);
  return read;
}

// The text of the whole lines from `from`, at most READ_BYTES, of a file of `size` bytes: a read that would cut a character is taken
// again up to 3 bytes shorter, because a character of UTF-8 holds at most 4 bytes.
async function wholeLines(file: TabFile, from: number, size: number): Promise<string> {
  let end = Math.min(size, from + READ_BYTES);
  for (let shorter = 0; ; shorter += 1) {
    try {
      const { text } = await file.read(from, end);
      const cut = text.lastIndexOf("\n");
      // A line holds at most READ_BYTES bytes, so a read of READ_BYTES holds a line break; a last line without one is refused by its read.
      return cut < 0 ? text : text.slice(0, cut + 1);
    } catch (error) {
      if (shorter === 3 || end - 1 <= from || !String((error as Error)?.message).endsWith("are not UTF-8")) throw error;
      end -= 1;
    }
  }
}

const emptyCounts = (): SpeakerCounts => ({ size: 0, by: {} });
const copyCounts = (counts: SpeakerCounts): SpeakerCounts => ({ size: counts.size, by: { ...counts.by } });
const add = (counts: SpeakerCounts, speaker: string, step: number): void => {
  counts.size += step;
  counts.by[speaker] = (counts.by[speaker] ?? 0) + step;
  if (counts.by[speaker] === 0) delete counts.by[speaker];
};

// Opens the record of the room tab (docs/spec/room.md#record-file): moves a state written before C252 (remove, one append, the positions
// turned into record indexes), refuses a file smaller than the stored size, takes the whole lines after the stored size, whose state write
// did not happen, and reads the whole file once for the newest page, the withdrawn entries of that page and the counts of the conversation
// status. A tab without a state opens the lines that its file holds, which are appends before the first state write.
export async function openRecord(file: TabFile, stored: StoredPositions | null): Promise<OpenedRecord> {
  let state: FileState = { name: RECORD_FILE, length: 0, size: 0, checkpoints: [] };
  let sent: Record<string, number> = {};
  let delivered: Record<string, number> = {};
  let write = false;
  if (stored !== null && stored.record === undefined) {
    const moved = movedRecord({ conversation: stored.conversation, addressed: stored.addressed, sent: stored.sent, delivered: stored.delivered });
    await file.remove();
    if (moved.text !== "") {
      const answer = await file.append(moved.text);
      if (answer.offset !== 0 || answer.size !== moved.record.size) {
        throw new Error(`room record: the move of the stored record answered ${answer.offset} to ${answer.size}, not 0 to ${moved.record.size}`);
      }
    }
    state = { ...moved.record, checkpoints: moved.record.checkpoints.map((point) => ({ ...point })) };
    ({ sent, delivered } = moved);
    write = true;
  } else if (stored !== null && stored.record !== undefined) {
    state = { ...stored.record, checkpoints: stored.record.checkpoints.map((point) => ({ ...point })) };
    sent = { ...stored.sent };
    delivered = { ...stored.delivered };
  }
  const { size } = await file.read(0, 0);
  if (size < state.size) throw new Error(`room record: ${state.name} has ${size} bytes, the state counts ${state.size}`);
  // The scan: the speaker of each entry while the open runs, the counts, and the counts before each sent position.
  const speakers: string[] = [];
  const counts = emptyCounts();
  const before: Record<string, SpeakerCounts> = {};
  const withdrawn: number[] = [];
  const page: IndexedEntry[] = [];
  const positions = Object.entries(sent);
  const snapshot = (index: number): void => {
    for (const [session, position] of positions) if (position === index) before[session] = copyCounts(counts);
  };
  let line = 1;
  const take = (text: string): ReadLines => {
    const lines = readLines(text, speakers.length, line);
    line += text.split("\n").length - 1;
    for (const one of lines.entries) {
      snapshot(one.record);
      speakers.push(one.entry.speaker);
      add(counts, one.entry.speaker, 1);
      page.push(one);
      if (page.length > PAGE_ENTRIES) page.shift();
    }
    for (const index of lines.withdrawn) {
      withdrawn.push(index);
      add(counts, speakers[index], -1);
      // A withdrawal follows the line of its entry, so a position above it took its count already.
      for (const [session, position] of positions) if (position > index && before[session] !== undefined) add(before[session], speakers[index], -1);
    }
    return lines;
  };
  for (const range of readRanges(state.checkpoints, state.size, 0, state.length)) take((await file.read(range.from, range.to)).text);
  if (speakers.length !== state.length) {
    throw new Error(`room record: ${state.name} holds ${speakers.length} entries in its ${state.size} bytes, the state counts ${state.length}`);
  }
  // The lines after the stored size: each whole line, with the checkpoints of its entries.
  let at = state.size;
  while (at < size) {
    const text = await wholeLines(file, at, size);
    let offset = at;
    for (const one of text.split("\n").slice(0, -1)) {
      const bytes = byteLength(`${one}\n`);
      const index = speakers.length;
      take(`${one}\n`);
      if (speakers.length > index) state.checkpoints = nextCheckpoints(state.checkpoints, index, offset, offset + bytes);
      offset += bytes;
    }
    if (offset === at) take(text);
    at = offset;
    write = true;
  }
  state = { ...state, length: speakers.length, size };
  snapshot(speakers.length);
  const first = page[0]?.record ?? 0;
  return { state, page, withdrawn: withdrawn.filter((index) => index >= first), counts, before, sent, delivered, write };
}
