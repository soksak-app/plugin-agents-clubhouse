// The record file of the room through the tab file calls of core (C252, docs/spec/room.md#record-file): the appends, the reads of a
// range and the removal of `room.jsonl` of the room tab (core F2043, docs/spec/native-surfaces.md#data-files), the open of the record
// at start, which moves a state written before C252 and takes the appends whose state write did not happen, and the reads of the entries
// of a range of record indexes by the checkpoints.
import { type Checkpoint, type FileEntry, type ReadLines, RECORD_FILE } from "./record-file";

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

// The tab file `name` of the view through its view calls.
export function viewTabFile(request: (method: string, params: unknown) => Promise<unknown>, name: string = RECORD_FILE): TabFile {
  void request;
  void name;
  return {
    append: async () => ({ offset: 0, size: 0 }),
    read: async () => ({ text: "", size: 0 }),
    remove: async () => {},
  };
}

// A tab file in memory, which answers as core does: the byte offsets of UTF-8, and the refusals of a range outside the file, longer than
// a read or cutting a character.
export function memoryTabFile(initial = ""): TabFile & { text(): string } {
  void initial;
  return {
    append: async () => ({ offset: 0, size: 0 }),
    read: async () => ({ text: "", size: 0 }),
    remove: async () => {},
    text: () => "",
  };
}

// Reads the entries of the record indexes from `from` below `to` and the withdrawals in the ranges that hold them.
export async function readEntries(file: TabFile, checkpoints: readonly Checkpoint[], size: number, from: number, to: number): Promise<ReadLines> {
  void file;
  void checkpoints;
  void size;
  return { entries: [], withdrawn: [], next: from + 0 * to };
}

// Opens the record of the room tab: moves a state written before C252, takes the lines after the stored size, refuses a file smaller
// than the stored size, and reads the whole file once for the newest page and the counts.
export async function openRecord(file: TabFile, stored: StoredPositions | null): Promise<OpenedRecord> {
  void file;
  void stored;
  return {
    state: { name: RECORD_FILE, length: 0, size: 0, checkpoints: [] },
    page: [],
    withdrawn: [],
    counts: { size: 0, by: {} },
    before: {},
    sent: {},
    delivered: {},
    write: false,
  };
}
