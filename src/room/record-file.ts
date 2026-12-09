// The record file of the room (C252, docs/spec/room.md#record-file): the append-only tab file `room.jsonl` of the room tab, one JSON
// object per line, an entry of the room record or a withdrawal, with checkpoints that let the room read one page of it.

// An entry line of the record file: an entry of the room record (docs/spec/room.md#room-record).
export interface FileEntry {
  speaker: string;
  text: string;
  at: number | null;
  elapsedMs: number | null;
  index: string | null;
}

// A line of the record file: an entry, or the withdrawal of the entry at a record index.
export type FileLine = FileEntry | { withdrawn: number };

// The byte offset of the line of the entry at a record index.
export interface Checkpoint {
  index: number;
  offset: number;
}

// The entries of a read part of the file, each with its record index, the withdrawn record indexes it names, and the record index
// after its last entry.
export interface ReadLines {
  entries: { record: number; entry: FileEntry }[];
  withdrawn: number[];
  next: number;
}

// A byte range of the file that one read takes.
export interface ByteRange {
  from: number;
  to: number;
}

// The state of a room written before C252, which the move turns into the record file (docs/spec/room.md#record-file).
export interface StoredRecord {
  conversation: FileEntry[];
  addressed: Record<string, number[]>;
  sent: Record<string, number>;
  delivered: Record<string, number>;
}

// The record file after the move: its text, the `record` of the tab state, and the positions as record indexes.
export interface MovedRecord {
  text: string;
  record: { name: string; length: number; size: number; checkpoints: Checkpoint[] };
  sent: Record<string, number>;
  delivered: Record<string, number>;
}

export const RECORD_FILE = "room.jsonl";
// The entries of a page, the default page of conversation.read and of agents.session.read.
export const PAGE_ENTRIES = 300;
// A checkpoint stands at each record index that is a multiple of this, half a page.
export const CHECKPOINT_ENTRIES = 150;
// The bound of one read of a data file (core docs/spec/native-surfaces.md#data-files).
export const READ_BYTES = 1048576;
// The Unicode scalar values that the text of an entry holds at most, counted by the unit of core docs/spec/text-limits.md (F2048).
export const ENTRY_SCALARS = 100000;
// The bytes that bound a line of the file apart from its text: a speaker of at most 64 characters, two integers of at most 16 digits,
// an index of null, the names of the fields and the line break.
export const ENVELOPE_BYTES = 1024;
// The bytes that a line of the file holds at most: a scalar value takes at most 6 bytes in JSON, a control character as `\u00XX`.
export const LINE_BYTES = 6 * ENTRY_SCALARS + ENVELOPE_BYTES;

// The text of one line of the file: the JSON of the line and a line break.
export function recordLine(line: FileLine): string {
  if ("withdrawn" in line) return `${JSON.stringify({ withdrawn: line.withdrawn })}\n`;
  const { speaker, text, at, elapsedMs, index } = line;
  return `${JSON.stringify({ speaker, text, at, elapsedMs, index })}\n`;
}

const ENTRY_FIELDS = ["speaker", "text", "at", "elapsedMs", "index"];
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

// The line of a parsed object: an entry, a withdrawal of the record index below next, or the reason of its refusal.
function fileLine(value: unknown, next: number): FileLine | string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return "the line is no JSON object";
  const fields = value as Record<string, unknown>;
  const names = Object.keys(fields);
  if (names.length === 1 && names[0] === "withdrawn") {
    const withdrawn = fields.withdrawn;
    if (!isCount(withdrawn) || withdrawn >= next) return `the withdrawal of ${JSON.stringify(withdrawn)} names no earlier entry`;
    return { withdrawn };
  }
  const { speaker, text, at, elapsedMs, index } = fields;
  if (names.length !== ENTRY_FIELDS.length || !ENTRY_FIELDS.every((name) => names.includes(name))
    || typeof speaker !== "string" || typeof text !== "string"
    || (at !== null && typeof at !== "number") || (elapsedMs !== null && typeof elapsedMs !== "number")
    || (index !== null && typeof index !== "string")) {
    return "the line is neither {speaker, text, at, elapsedMs, index} nor {withdrawn}";
  }
  return { speaker, text, at, elapsedMs, index } as FileEntry;
}

// Reads text, whole lines of the file whose first line holds the entry at record index `first` and is line `lineNumber` of the file,
// counted from 1; a line of another form is refused with `room record: line <n>: <reason>`.
export function readLines(text: string, first: number, lineNumber: number): ReadLines {
  const lines = text.split("\n");
  // Each line ends with its line break, so the text ends with one and the last piece is empty.
  const last = lines.pop();
  const read: ReadLines = { entries: [], withdrawn: [], next: first };
  lines.forEach((line, at) => {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch (error) {
      throw new Error(`room record: line ${lineNumber + at}: ${(error as Error).message}`);
    }
    const parsed = fileLine(value, read.next);
    if (typeof parsed === "string") throw new Error(`room record: line ${lineNumber + at}: ${parsed}`);
    if ("withdrawn" in parsed) {
      read.withdrawn.push(parsed.withdrawn);
      return;
    }
    read.entries.push({ record: read.next, entry: parsed });
    read.next += 1;
  });
  if (last !== "") throw new Error(`room record: line ${lineNumber + lines.length}: the line has no line break`);
  return read;
}

// The checkpoints after the room appended the entry at record index `index` whose line starts at byte `offset` and ends at byte `end`:
// a checkpoint stands at a multiple of CHECKPOINT_ENTRIES and at a line that would end more than READ_BYTES after the previous one.
export function nextCheckpoints(checkpoints: readonly Checkpoint[], index: number, offset: number, end: number): Checkpoint[] {
  const previous = checkpoints.at(-1);
  const stands = previous === undefined || index % CHECKPOINT_ENTRIES === 0 || end - previous.offset > READ_BYTES;
  return stands && previous?.index !== index ? [...checkpoints, { index, offset }] : [...checkpoints];
}

// The Unicode scalar values of a text.
export function scalarCount(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

// Refuses the text of a command (message.send, report, claim, release) over ENTRY_SCALARS with
// `<command>: the text holds <n> Unicode scalar values, over the limit of 100000`.
export function checkEntryText(command: string, text: string): void {
  const count = scalarCount(text);
  if (count > ENTRY_SCALARS) {
    throw new Error(`${command}: the text holds ${count} Unicode scalar values, over the limit of ${ENTRY_SCALARS}`);
  }
}

// A reply of a member over ENTRY_SCALARS: its first ENTRY_SCALARS scalar values, and the room line that says so; null for a reply within.
export function cutReply(name: string, text: string): { text: string; note: string } | null {
  const count = scalarCount(text);
  if (count <= ENTRY_SCALARS) return null;
  return {
    text: Array.from(text).slice(0, ENTRY_SCALARS).join(""),
    note: `the reply of ${name} holds ${count} Unicode scalar values; the record keeps the first ${ENTRY_SCALARS}, and the whole reply is in the tab of ${name}`,
  };
}

const CUT_NOTE = /^the reply of (\S+) holds (\d+) Unicode scalar values; the record keeps the first (\d+), and the whole reply is in the tab of (\S+)$/;

// The text that the view draws for the text of an entry in a language: the room line of a cut reply in that language, else the text.
export function drawnText(text: string, lang: string): string {
  const cut = CUT_NOTE.exec(text);
  if (cut === null || cut[1] !== cut[4] || !lang.startsWith("ko")) return text;
  const [, name, count, kept] = cut;
  return `${name}의 답은 ${count}자라 앞의 ${kept}자만 남겼습니다. 전문은 ${name} 탭에 있습니다`;
}

// The byte ranges that read the entries from record index `from` below `to` of a file of `size` bytes, each at most READ_BYTES and each
// starting and ending at a checkpoint or at the end of the file.
export function readRanges(checkpoints: readonly Checkpoint[], size: number, from: number, to: number): ByteRange[] {
  const start = checkpoints.filter((checkpoint) => checkpoint.index <= from).at(-1)?.offset ?? 0;
  const end = checkpoints.find((checkpoint) => checkpoint.index >= to)?.offset ?? size;
  // The ends that a read may take: the checkpoints inside the range and its end.
  const ends = [...checkpoints.map((checkpoint) => checkpoint.offset).filter((offset) => offset > start && offset < end), end];
  const ranges: ByteRange[] = [];
  let at = start;
  while (at < end) {
    const within = ends.filter((offset) => offset > at && offset - at <= READ_BYTES);
    // default: a line holds at most READ_BYTES, so the checkpoints leave no gap over a read; the next end is taken all the same.
    const next = within.at(-1) ?? ends.find((offset) => offset > at) ?? end;
    ranges.push({ from: at, to: next });
    at = next;
  }
  return ranges;
}

// Moves a state written before C252 into the record file: the lines of the stored entries, and each position of sent and delivered in
// the addressed list of its session turned into a record index.
export function movedRecord(stored: StoredRecord): MovedRecord {
  const length = stored.conversation.length;
  let text = "";
  let size = 0;
  let checkpoints: Checkpoint[] = [];
  stored.conversation.forEach((entry, index) => {
    const line = recordLine(entry);
    const bytes = new TextEncoder().encode(line).length;
    checkpoints = nextCheckpoints(checkpoints, index, size, size + bytes);
    text += line;
    size += bytes;
  });
  // A position at the end of the list, or of a session without a list, is the end of the record.
  const indexes = (positions: Record<string, number>): Record<string, number> => Object.fromEntries(
    Object.entries(positions).map(([session, position]) => {
      const list = stored.addressed[session] ?? [];
      return [session, position < list.length ? list[position] : length];
    }),
  );
  return {
    text,
    record: { name: RECORD_FILE, length, size, checkpoints },
    sent: indexes(stored.sent),
    delivered: indexes(stored.delivered),
  };
}
