// The record file of the room (C252, docs/spec/room.md#record-file): the append-only tab file `room.jsonl` of the room tab, one JSON
// object per line, an entry of the room record or a withdrawal, with checkpoints that let the room read one page of it. Red: the
// functions below state the contract and are not implemented yet.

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

const red = (name: string): never => {
  throw new Error(`record file: ${name} is not implemented`);
};

// The text of one line of the file: the JSON of the line and a line break.
export function recordLine(line: FileLine): string {
  return red(`recordLine ${JSON.stringify(line)}`);
}

// Reads text, whole lines of the file whose first line holds the entry at record index `first` and is line `lineNumber` of the file,
// counted from 1; a line of another form is refused with `room record: line <n>: <reason>`.
export function readLines(text: string, first: number, lineNumber: number): ReadLines {
  return red(`readLines ${text.length} ${first} ${lineNumber}`);
}

// The checkpoints after the room appended the entry at record index `index` whose line starts at byte `offset` and ends at byte `end`:
// a checkpoint stands at a multiple of CHECKPOINT_ENTRIES and at a line that would end more than READ_BYTES after the previous one.
export function nextCheckpoints(checkpoints: readonly Checkpoint[], index: number, offset: number, end: number): Checkpoint[] {
  return red(`nextCheckpoints ${checkpoints.length} ${index} ${offset} ${end}`);
}

// The Unicode scalar values of a text.
export function scalarCount(text: string): number {
  return red(`scalarCount ${text.length}`);
}

// Refuses the text of a command (message.send, report, claim, release) over ENTRY_SCALARS with
// `<command>: the text holds <n> Unicode scalar values, over the limit of 100000`.
export function checkEntryText(command: string, text: string): void {
  red(`checkEntryText ${command} ${text.length}`);
}

// A reply of a member over ENTRY_SCALARS: its first ENTRY_SCALARS scalar values, and the room line that says so; null for a reply within.
export function cutReply(name: string, text: string): { text: string; note: string } | null {
  return red(`cutReply ${name} ${text.length}`);
}

// The text that the view draws for the text of an entry in a language: the room line of a cut reply in that language, else the text.
export function drawnText(text: string, lang: string): string {
  return red(`drawnText ${text.length} ${lang}`);
}

// The byte ranges that read the entries from record index `from` below `to` of a file of `size` bytes, each at most READ_BYTES and each
// starting and ending at a checkpoint or at the end of the file.
export function readRanges(checkpoints: readonly Checkpoint[], size: number, from: number, to: number): ByteRange[] {
  return red(`readRanges ${checkpoints.length} ${size} ${from} ${to}`);
}

// Moves a state written before C252 into the record file: the lines of the stored entries, and each position of sent and delivered in
// the addressed list of its session turned into a record index.
export function movedRecord(stored: StoredRecord): MovedRecord {
  return red(`movedRecord ${stored.conversation.length}`);
}
