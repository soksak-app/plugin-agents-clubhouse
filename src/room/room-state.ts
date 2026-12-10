// The state of a room tab (docs/spec/room.md#restart). The room writes it through the tab state of its view (core
// docs/spec/plugins.md#memory-saver, `surface.unload`), which core stores per tab and gives back after a restart, so the room shows
// the same group and conversation without input. The reader accepts only this form and names what it found otherwise; it also reads the
// `mode` and the `turns` of a state written by 0.0.36 or earlier and the `folded` of a state written before the member section moved to
// the card sidebar (C230), and ignores them (docs/spec/room.md#restart).
import type { MemberWorktree } from "./protocol";
import type { ConversationRecord } from "./resume";
import { LINE_STATES, type SessionCursor } from "./harvest";
import { ARRANGEMENT_MODES, type ArrangementMode } from "./arrangement-choice";

export interface RoomState {
  // The identifier of the assigned group of the agents plugin, or null without one (docs/spec/room.md#group).
  group: string | null;
  // The conversation as the room shows it: the owner or the member identifier, and the text.
  conversation: { speaker: string; text: string; at: number | null; elapsedMs: number | null; index: string | null }[];
  // The member sessions that this room opened; a tab of one of them whose session has ended is a tab of the room to close.
  sessions: string[];
  // The sessions that received the room protocol (docs/spec/room.md#room-protocol).
  protocolSessions: string[];
  // The addressed list of each member session: the record indexes of the lines addressed to it (docs/spec/room.md#addressed-views).
  addressed: Record<string, number[]>;
  // The delivered position of each member session in its addressed list (docs/spec/room.md#room-record).
  delivered: Record<string, number>;
  // The sent position of each member session in its addressed list, at least its delivered position (docs/spec/room.md#work-reports).
  sent: Record<string, number>;
  // The worktree of each member that has one, by member identifier (docs/spec/room.md#worktrees).
  worktrees: Record<string, MemberWorktree>;
  // The conversation of each member whose session opened, by member identifier (docs/spec/room.md#conversation-resume).
  conversations: Record<string, ConversationRecord>;
  // The reading state of each member session: the lines that the room typed and follows in its items (docs/spec/room.md#delivery). A
  // state written before 0.0.37 has none and reads as {}.
  harvest: Record<string, SessionCursor>;
  // The member key of each session that received the key line (C221, docs/spec/room.md#work-reports). A state written before 0.0.37 has
  // none and reads as {}.
  keys: Record<string, string>;
  arrangement: ArrangementMode;
  // The record file of the room since C252 (docs/spec/room.md#record-file): with it, conversation and addressed are empty, and sent and
  // delivered are record indexes. A state written before C252 has none, and the room moves its conversation into the file at start.
  record?: RecordState;
}

// The record file in the tab state: its name, the number of record entries, the size of the file after the last append whose state the
// room wrote, and the checkpoints {index, offset} (docs/spec/room.md#record-file).
export interface RecordState {
  name: string;
  length: number;
  size: number;
  checkpoints: { index: number; offset: number }[];
  // The entries that are not withdrawn, all of them and those of each speaker, and the same counts of the part before the sent index of
  // each session, so the open reads no part of the file in proportion to its size (decision of 2026-12-09).
  counts: { size: number; by: Record<string, number> };
  sentCounts: Record<string, { size: number; by: Record<string, number> }>;
}

// The state that the room writes since C252: the record in place of the conversation and the addressed lists (docs/spec/room.md#restart).
export type WrittenRoomState = Omit<RoomState, "conversation" | "addressed" | "record"> & { record: RecordState };

// The largest tab state that surface.unload of plugin.json declares.
export const ROOM_STATE_MAX_BYTES = 1048576;

// The JSON of the state that the room writes; a state over the declared size is refused with its size.
export function serializedRoomState(state: RoomState | WrittenRoomState): string {
  const json = JSON.stringify(state);
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > ROOM_STATE_MAX_BYTES) throw new Error(`the state is ${bytes} bytes, over the limit of ${ROOM_STATE_MAX_BYTES} bytes`);
  return json;
}

// The modes of the tab state of 0.0.36 and earlier. The room has one conversation and ignores a stored mode, because refusing it would leave
// every room tab of those versions unreadable (docs/spec/room.md#restart).
const EARLIER_MODES: readonly string[] = ["turn", "simul"];
const FIELDS: readonly string[] = ["group", "mode", "folded", "conversation", "sessions", "protocolSessions", "addressed", "delivered", "sent", "turns", "worktrees", "conversations", "harvest", "keys", "record", "arrangement"];

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

// Counts {size, by} of at most `length` entries: by holds a positive count for each speaker, and they add up to size.
function parseCounts(value: unknown, length: number): RecordState["counts"] | null {
  const one = value as Record<string, unknown> | null;
  if (typeof one !== "object" || one === null || Array.isArray(one) || Object.keys(one).sort().join() !== "by,size") return null;
  const { size, by } = one;
  if (!isCount(size) || size > length || typeof by !== "object" || by === null || Array.isArray(by)) return null;
  const counts = Object.values(by as Record<string, unknown>);
  if (!counts.every((count) => isCount(count) && count > 0) || counts.reduce((sum: number, count) => sum + (count as number), 0) !== size) return null;
  return { size, by: { ...(by as Record<string, number>) } };
}

// The record of a state of C252: {name, length, size, checkpoints, counts, sentCounts} with the file name room.jsonl, counts, and
// increasing checkpoints below the length and the size, the first {index: 0, offset: 0} when the record holds an entry
// (docs/spec/room.md#restart).
function parseRecord(value: unknown): RecordState {
  const one = value as Record<string, unknown> | null;
  const fail = (): never => {
    throw new Error(`room tab state: record must be {name: room.jsonl, length, size, checkpoints, counts, sentCounts} with increasing checkpoints, got ${JSON.stringify(value)}`);
  };
  if (typeof one !== "object" || one === null || Array.isArray(one) || Object.keys(one).sort().join() !== "checkpoints,counts,length,name,sentCounts,size") fail();
  const { name, length, size, checkpoints } = one as Record<string, unknown>;
  if (name !== "room.jsonl" || !isCount(length) || !isCount(size) || !Array.isArray(checkpoints)) return fail();
  const counts = parseCounts((one as Record<string, unknown>).counts, length);
  const given = (one as Record<string, unknown>).sentCounts;
  if (counts === null || typeof given !== "object" || given === null || Array.isArray(given)) return fail();
  const sentCounts: RecordState["sentCounts"] = {};
  for (const [session, part] of Object.entries(given as Record<string, unknown>)) {
    const parsed = parseCounts(part, counts.size);
    if (session === "" || parsed === null) return fail();
    sentCounts[session] = parsed;
  }
  const valid = checkpoints.every((point: Record<string, unknown> | null, at) =>
    typeof point === "object" && point !== null && Object.keys(point).sort().join() === "index,offset" && isCount(point.index) && isCount(point.offset) &&
    (point.index as number) < length && (point.offset as number) < size &&
    (at === 0 ? point.index === 0 && point.offset === 0 : (point.index as number) > checkpoints[at - 1].index && (point.offset as number) > checkpoints[at - 1].offset));
  if (!valid || (length > 0 && checkpoints.length === 0)) fail();
  return { name, length, size, checkpoints: checkpoints.map((point: { index: number; offset: number }) => ({ index: point.index, offset: point.offset })), counts, sentCounts };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

// Whether the value is an index sentence of an answer of 0.0.36 or earlier: one line that is not empty after trimming.
const isIndexSentence = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && !/[\r\n]/.test(value);

export function parseRoomState(value: unknown): RoomState | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error(`room tab state must be an object, got ${JSON.stringify(value)}`);
  const state = value as Record<string, unknown>;
  for (const field of Object.keys(state)) if (!FIELDS.includes(field)) throw new Error(`room tab state: unknown field ${field}`);
  const group = state.group;
  if (!(group === null || isText(group))) throw new Error(`room tab state: group must be a group identifier or null, got ${JSON.stringify(group)}`);
  if ("mode" in state && !EARLIER_MODES.includes(state.mode as string)) throw new Error(`room tab state: mode must be turn or simul, got ${JSON.stringify(state.mode)}`);
  if ("folded" in state && typeof state.folded !== "boolean") throw new Error(`room tab state: folded must be true or false, got ${JSON.stringify(state.folded)}`);
  // A state of C252 keeps record in place of conversation and addressed, and its positions are record indexes.
  const record = "record" in state ? parseRecord(state.record) : undefined;
  if (record !== undefined && ("conversation" in state || "addressed" in state)) {
    throw new Error("room tab state: record stands in place of conversation and addressed, and the state holds both forms");
  }
  const conversation = record === undefined ? state.conversation : [];
  const timeOrNull = (value: unknown): boolean => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);
  if (
    !Array.isArray(conversation) ||
    !conversation.every((entry) => isText(entry?.speaker) && typeof entry?.text === "string" && timeOrNull(entry?.at) && timeOrNull(entry?.elapsedMs) && (entry?.index === null || isIndexSentence(entry?.index)))
  ) {
    throw new Error("room tab state: conversation must be an array of {speaker, text, at, elapsedMs, index}");
  }
  for (const field of ["sessions", "protocolSessions"] as const) {
    const list = state[field];
    if (!Array.isArray(list) || !list.every(isText)) throw new Error(`room tab state: ${field} must be an array of session identifiers`);
  }
  const addressed = record === undefined ? state.addressed : {};
  if (typeof addressed !== "object" || addressed === null || Array.isArray(addressed)) {
    throw new Error(`room tab state: addressed must be an object of record index lists, got ${JSON.stringify(addressed)}`);
  }
  for (const [session, list] of Object.entries(addressed)) {
    const increasing = Array.isArray(list) && list.every((index, at) => Number.isInteger(index) && index >= 0 && index < conversation.length && (at === 0 || index > list[at - 1]));
    if (session === "" || !increasing) {
      throw new Error(`room tab state: addressed ${session} must hold increasing record indexes below ${conversation.length}, got ${JSON.stringify(list)}`);
    }
  }
  const lengthOf = (session: string): number =>
    record !== undefined ? record.length : ((addressed as Record<string, number[]>)[session]?.length ?? conversation.length);
  const delivered = state.delivered;
  if (typeof delivered !== "object" || delivered === null || Array.isArray(delivered)) {
    throw new Error(`room tab state: delivered must be an object of session counts, got ${JSON.stringify(delivered)}`);
  }
  for (const [session, count] of Object.entries(delivered)) {
    if (session === "" || !Number.isInteger(count) || (count as number) < 0 || (count as number) > lengthOf(session)) {
      throw new Error(`room tab state: delivered ${session} must be an integer from 0 to ${lengthOf(session)}, got ${JSON.stringify(count)}`);
    }
  }
  const sent = state.sent;
  if (typeof sent !== "object" || sent === null || Array.isArray(sent)) {
    throw new Error(`room tab state: sent must be an object of session counts, got ${JSON.stringify(sent)}`);
  }
  for (const [session, count] of Object.entries(sent)) {
    const least = (delivered as Record<string, number>)[session] ?? 0;
    if (session === "" || !Number.isInteger(count) || (count as number) < least || (count as number) > lengthOf(session)) {
      throw new Error(`room tab state: sent ${session} must be an integer from ${least} to ${lengthOf(session)}, got ${JSON.stringify(count)}`);
    }
  }
  for (const session of Object.keys(delivered as object)) {
    if (!(session in sent)) throw new Error(`room tab state: sent has no count for the delivered session ${session}`);
  }
  if (record !== undefined) {
    const named = Object.keys(sent).sort();
    const counted = Object.keys(record.sentCounts).sort();
    if (named.join() !== counted.join()) {
      throw new Error(`room tab state: record sentCounts must name the sessions of sent, ${named.join(", ") || "none"}, got ${counted.join(", ") || "none"}`);
    }
  }
  // The open turn tokens of 0.0.36 or earlier: the answer command that took them is gone, so the reader checks their form and drops them.
  if ("turns" in state && !Array.isArray(state.turns)) throw new Error(`room tab state: turns must be an array, got ${JSON.stringify(state.turns)}`);
  const worktrees = state.worktrees;
  if (typeof worktrees !== "object" || worktrees === null || Array.isArray(worktrees)) {
    throw new Error(`room tab state: worktrees must be an object of member identifier to worktree, got ${JSON.stringify(worktrees)}`);
  }
  for (const [member, tree] of Object.entries(worktrees as Record<string, unknown>)) {
    const one = tree as Record<string, unknown> | null;
    const valid =
      typeof one === "object" && one !== null && !Array.isArray(one) && Object.keys(one).sort().join() === "branch,integration,root,worktree" &&
      typeof one.root === "string" && one.root.startsWith("/") && typeof one.worktree === "string" && one.worktree.startsWith("/") &&
      isText(one.branch) && isText(one.integration);
    if (!valid) throw new Error(`room tab state: worktree ${member} must be {root, worktree, branch, integration} with absolute paths, got ${JSON.stringify(tree)}`);
  }
  const conversations = state.conversations;
  if (typeof conversations !== "object" || conversations === null || Array.isArray(conversations)) {
    throw new Error(`room tab state: conversations must be an object of member identifier to conversation, got ${JSON.stringify(conversations)}`);
  }
  const absolute = (value: unknown): boolean => typeof value === "string" && value.startsWith("/");
  for (const [member, entry] of Object.entries(conversations as Record<string, unknown>)) {
    const one = entry as Record<string, unknown> | null;
    const valid =
      typeof one === "object" && one !== null && !Array.isArray(one) && Object.keys(one).sort().join() === "folder,home,id" &&
      absolute(one.home) && absolute(one.folder) && (one.id === null || (typeof one.id === "string" && UUID.test(one.id)));
    if (!valid) {
      throw new Error(
        `room tab state: conversation ${member} must be {home, folder, id} with an absolute home, an absolute folder and a UUID or null, got ${JSON.stringify(entry)}`,
      );
    }
  }
  const harvest = state.harvest ?? {};
  if (typeof harvest !== "object" || harvest === null || Array.isArray(harvest)) {
    throw new Error(`room tab state: harvest must be an object of session to reading state, got ${JSON.stringify(harvest)}`);
  }
  for (const [session, entry] of Object.entries(harvest as Record<string, unknown>)) {
    const one = entry as Record<string, unknown> | null;
    const valid =
      session !== "" && typeof one === "object" && one !== null && !Array.isArray(one) && Object.keys(one).sort().join() === "from,generation,lines" &&
      (one.generation === null || Number.isInteger(one.generation)) && Number.isInteger(one.from) && (one.from as number) >= 0 &&
      Array.isArray(one.lines) &&
      one.lines.every((line: Record<string, unknown> | null) =>
        typeof line === "object" && line !== null && typeof line.hash === "string" && /^[0-9a-f]{16}$/.test(line.hash) &&
        Number.isInteger(line.count) && (line.count as number) >= 0 && LINE_STATES.includes(line.state as string) &&
        Object.keys(line).every((key) => ["hash", "count", "state", "reason"].includes(key)) &&
        (line.reason === undefined || typeof line.reason === "string"));
    if (!valid) {
      throw new Error(`room tab state: harvest ${session} must be {generation, from, lines: [{hash, count, state}]}, got ${JSON.stringify(entry)}`);
    }
  }
  const keys = state.keys ?? {};
  if (typeof keys !== "object" || keys === null || Array.isArray(keys) || !Object.entries(keys).every(([session, key]) => session !== "" && isText(key))) {
    throw new Error(`room tab state: keys must be an object of session to member key, got ${JSON.stringify(keys)}`);
  }
  const arrangement = state.arrangement ?? "tabs";
  if (!ARRANGEMENT_MODES.includes(arrangement as ArrangementMode)) {
    throw new Error(`room tab state: arrangement must be tabs, spread or layers, got ${JSON.stringify(arrangement)}`);
  }
  return {
    group,
    conversation: conversation.map((entry) => ({ speaker: entry.speaker, text: entry.text, at: entry.at, elapsedMs: entry.elapsedMs, index: entry.index })),
    sessions: [...(state.sessions as string[])],
    protocolSessions: [...(state.protocolSessions as string[])],
    addressed: Object.fromEntries(Object.entries(addressed as Record<string, number[]>).map(([session, list]) => [session, [...list]])),
    delivered: { ...(delivered as Record<string, number>) },
    sent: { ...(sent as Record<string, number>) },
    worktrees: Object.fromEntries(Object.entries(worktrees as Record<string, MemberWorktree>).map(([member, tree]) => [member, { ...tree }])),
    conversations: Object.fromEntries(Object.entries(conversations as Record<string, ConversationRecord>).map(([member, entry]) => [member, { ...entry }])),
    keys: { ...(keys as Record<string, string>) },
    arrangement: arrangement as ArrangementMode,
    harvest: Object.fromEntries(
      Object.entries(harvest as Record<string, SessionCursor>).map(([session, cursor]) => [session, { ...cursor, lines: cursor.lines.map((line) => ({ ...line })) }]),
    ),
    ...(record === undefined ? {} : { record }),
  };
}
