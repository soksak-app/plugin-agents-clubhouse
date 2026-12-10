// The conversation status of the room (docs/spec/room.md#conversation-status): the entries {speaker, text, index} of the room record that
// the page shows, each member whose turn the room waits for, with its step and the program state of its session in core.sessions, and
// the sent and delivered numbers of the session of each member beside the length of the record and its unreceived lines.
// The room calls changed after each change of the record and at each value of core.sessions; a wait publishes when it begins and
// when it ends. Each subscriber receives the new value, so the status follows these events without a timer.
import { sessionProgram } from "./session-channel";
import type { AnswerSection } from "./sections";

export interface ConversationEntry {
  // `owner` or the identifier of a member.
  speaker: string;
  text: string;
  // The time at which the room took the entry in epoch milliseconds, null for an entry without a time (docs/spec/room.md#timing).
  at: number | null;
  // The time of the turn of an answer in milliseconds, null otherwise.
  elapsedMs: number | null;
  // The index sentence of an answer (docs/spec/room.md#index-sentence), null otherwise.
  index: string | null;
}

// An entry of the status: the record entry and the sections of its answer (docs/spec/room.md#sections), [] for an entry without them.
export interface StatusEntry extends ConversationEntry {
  // The record index of the entry (C252, docs/spec/room.md#record-file).
  record: number;
  sections: AnswerSection[];
  // The identifiers of the members that received the entry (C198, docs/spec/room.md#conversation-view).
  receivedBy: string[];
}

// `turn` while a line waits for a blocked session (docs/spec/room.md#turn-end); `protocol` from the start of the protocol turn, which
// waits for the first idle, to its end; `answer` from the first line of a turn to the end of that turn, its failure or the stop.
export type WaitingStep = "protocol" | "turn" | "answer";

export interface WaitingMember {
  member: string;
  session: string;
  step: WaitingStep;
  // The program state of core.sessions, null while core reports none, ended when core.sessions no longer lists the session.
  program: "idle" | "working" | "blocked" | "ended" | null;
}

// The session of a member of the room and the record lines that it has not received, which its next turn line carries
// (docs/spec/room.md#conversation-status).
export interface DeliveryEntry {
  member: string;
  // The name of the member, which its protocol line points to (docs/spec/room.md#room-protocol).
  name: string;
  session: string;
  // The record lines that the room submitted to the session (docs/spec/room.md#work-reports).
  sent: number;
  delivered: number;
  length: number;
  // The record lines from sent to the end that its member did not speak.
  unreceived: number;
  // What ended the last turn of the member without a reply, such as `tool Write denied, system interrupt interrupted`, while no line of
  // it waits; null otherwise (docs/spec/room.md#replies).
  noReply: string | null;
}

// The question that the room read from the screen of a blocked member (docs/spec/room.md#questions).
export interface QuestionEntry {
  member: string;
  session: string;
  rows: string[];
  // The options of the cursor list of the question, empty for a question without one (docs/spec/room.md#questions).
  choices: string[];
}

export interface ConversationValue {
  // The entries of the newest page of the record without the withdrawn ones, and the number of record entries (C252).
  entries: StatusEntry[];
  total: number;
  waiting: WaitingMember[];
  delivery: DeliveryEntry[];
  // The questions of the blocked members, [] while no member is blocked.
  questions: QuestionEntry[];
}

// The label of a wait in the view: an answer wait whose session is idle shows `idle without answer`, a display only: the turn item of a
// turn can follow the idle state
// (docs/spec/room.md#conversation-status).
export function waitLabel(wait: WaitingMember): string {
  return wait.step === "answer" && wait.program === "idle" ? "idle without answer" : wait.step;
}

// Begins a wait for the member and returns the function that ends it; ending it again changes nothing.
export type BeginWaiting = (member: { id: string; session: string }, step: WaitingStep) => () => void;

export interface ConversationStatus {
  read(): ConversationValue;
  subscribe(listener: (value: ConversationValue) => void): () => void;
  changed(): void;
  waiting: BeginWaiting;
  // The number of values built since the start (C248, docs/spec/room.md#memory-status).
  reads(): number;
  // The last value that a change published or a read built, built once when there is none (C249): a change builds the value once, and
  // the page reads its waits and entries from it until the next change.
  latest(): ConversationValue;
}

function programOf(sessions: { session?: unknown }[], session: string): WaitingMember["program"] {
  if (!sessions.some((entry) => entry?.session === session)) return "ended";
  return sessionProgram(sessions, session);
}

// `lines` gives the kept entries of the record, `sessions` the current value of core.sessions, and `delivery` the delivery entries of the
// members.
export function createConversationStatus(
  lines: readonly ConversationEntry[] | (() => readonly ConversationEntry[]),
  sessions: () => unknown,
  delivery: () => DeliveryEntry[],
  sections: (entry: ConversationEntry) => AnswerSection[] = () => [],
  questions: () => QuestionEntry[] = () => [],
  // The members that received each line, by line index.
  received: () => string[][] = () => [],
  // The number of record entries, the withdrawn ones too (C252); without it the number of the given lines.
  total?: () => number,
): ConversationStatus {
  const listeners = new Set<(value: ConversationValue) => void>();
  const waits = new Set<{ member: string; session: string; step: WaitingStep }>();
  let reads = 0;
  let last: ConversationValue | null = null;
  const read = (): ConversationValue => {
    reads += 1;
    const value = sessions();
    if (!Array.isArray(value)) throw new Error("core.sessions is not a list");
    const receivers = received();
    const kept = typeof lines === "function" ? lines() : lines;
    return last = {
      entries: kept.map((line, index) => ({
        record: (line as { record?: number }).record ?? index,
        speaker: line.speaker, text: line.text, at: line.at, elapsedMs: line.elapsedMs, index: line.index, sections: sections(line), receivedBy: [...(receivers[index] ?? [])],
      })),
      total: total?.() ?? kept.length,
      waiting: [...waits].map((wait) => ({ ...wait, program: programOf(value as { session?: unknown }[], wait.session) })),
      delivery: delivery().map((entry) => ({ ...entry })),
      questions: questions().map((entry) => ({ ...entry, rows: [...entry.rows] })),
    };
  };
  const changed = (): void => {
    const value = read();
    for (const listener of [...listeners]) listener(value);
  };
  return {
    read,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    changed,
    reads: () => reads,
    latest: () => last ?? read(),
    waiting(member, step) {
      const wait = { member: member.id, session: member.session, step };
      waits.add(wait);
      changed();
      return () => {
        if (waits.delete(wait)) changed();
      };
    },
  };
}
