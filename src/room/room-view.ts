// The view model of the room (docs/spec/room.md#conversation-view, #header): what the room shows, computed from the room state
// without the DOM. The page draws these rows today; they are also the state and the list rows that the service of a spec surface
// sends to core, so the same functions serve both ways of drawing the room.

import { richBlocks, type RichBlock } from "./rich-text";
import { t, tp } from "../i18n";
import { conversationView, elapsedLabel } from "./bubbles";
import { waitLabel, type ConversationValue, type WaitingMember } from "./conversation-status";
import { initialsOf, memberState, type MemberState } from "./member-card";
import type { RoomMember } from "./members";

type Lang = "en" | "ko";

// The number of member colors; a member takes the color of its place in the group modulo this number.
export const MEMBER_COLORS = 6;

/** A member card of the header. */
export interface MemberCard {
  id: string;
  // The name with the star U+2B50 before the name of the leader (docs/spec/room.md#header).
  name: string;
  initials: string;
  state: MemberState;
  // The state line: the problem of the last check, else the label of the state (docs/spec/room.md#check).
  stateText: string;
  problem: boolean;
  // The state Dot of the row: work while it answers, wait while it has a problem, idle else; and the tone of its state Badge.
  dot: "work" | "wait" | "idle";
  tone: "acc" | "warn" | "neutral";
}

/** The member cards in group order: `open` tells whether a member has an open session and `waited` the members that the room waits for. */
export function memberCards(
  members: readonly RoomMember[],
  open: (id: string) => boolean,
  waited: ReadonlySet<string>,
  problemOf: (id: string) => string | null,
  lang: Lang,
): MemberCard[] {
  return members.map((entry) => {
    const state = memberState(open(entry.id), waited.has(entry.id));
    const problem = problemOf(entry.id);
    const label = t(state === "answering" ? "stateAnswering" : state === "idle" ? "stateIdle" : "stateNone", lang);
    return {
      id: entry.id,
      name: entry.leader ? `⭐ ${entry.name}` : entry.name,
      initials: initialsOf(entry.name),
      state,
      stateText: problem ?? label,
      problem: problem !== null,
      dot: problem !== null ? "wait" : state === "answering" ? "work" : "idle",
      tone: problem !== null ? "warn" : state === "answering" ? "acc" : "neutral",
    };
  });
}

/** A note of a turn: a claim, a report or a release, as its line `<kind> · <text>`. */
export interface NoteRow {
  kind: string;
  text: string;
  // The progress `<done>/<total>` that a report starts with (src/room/protocol.ts) and its fraction for the bar; null without one.
  progress: string | null;
  fraction: number | null;
}

const PROGRESS = /^(\d+)\/(\d+)\b/;

/** The note row of a note: a report that starts with `<done>/<total>` and a total above 0 carries its progress. */
export function noteRow(note: { kind: string; text: string }): NoteRow {
  const found = note.kind === "report" ? PROGRESS.exec(note.text) : null;
  const done = found === null ? 0 : Number(found[1]), total = found === null ? 0 : Number(found[2]);
  return total > 0
    ? { kind: note.kind, text: note.text, progress: `${done}/${total}`, fraction: Math.min(done, total) / total }
    : { kind: note.kind, text: note.text, progress: null, fraction: null };
}

/** A row of the conversation, in drawing order. `index` is the record entry of the row, null for a round divider. */
export type ConversationRow =
  | { kind: "divider"; key: string; index: null; text: string }
  | { kind: "system"; key: string; index: number; text: string; at: number | null; received: string | null }
  | { kind: "notes"; key: string; index: number; side: "start"; color: number | null; who: string; notes: NoteRow[] }
  | {
      kind: "bubble";
      key: string;
      index: number;
      owner: boolean;
      // The side of the bubble: end for the owner, start for a member.
      side: "start" | "end";
      // Whether the bubble shows its sections instead of its text.
      sectioned: boolean;
      color: number | null;
      who: string;
      // The start time of the record line (ms), which the host clock draws as the time since then; null for a line without a time.
      at: number | null;
      // The finished time of the turn of the answer, which does not count on.
      elapsed: string | null;
      // The text of a bubble without sections; an answer with sections shows one block per addressee instead.
      text: string;
      // The RichText blocks of the text (src/room/rich-text.ts).
      blocks: RichBlock[];
      // Each section carries the owner flag of its bubble, as its RichText draws on the accent of the owner.
      sections: { to: string; text: string; blocks: RichBlock[]; owner: boolean }[];
      notes: NoteRow[];
      received: string | null;
    };

/**
 * The rows of the conversation of `value`, the conversation status, with the members in group order `order` and their names by
 * `memberName`; each line carries its start time, which the host clock draws (C267, docs/spec/room.md#timing).
 */
export function conversationRows(
  value: ConversationValue,
  order: readonly string[],
  memberName: (id: string) => string,
  lang: Lang,
): ConversationRow[] {
  // The small mark of the members that received a line, null for a line that no member received (C198).
  const received = (index: number): string | null => {
    const names = (value.entries[index]?.receivedBy ?? []).map(memberName);
    return names.length === 0 ? null : tp("receivedBy", lang, { members: names.join(", ") });
  };
  const at = (index: number): number | null => value.entries[index]?.at ?? null;
  const color = (place: number | null): number | null => (place === null ? null : place % MEMBER_COLORS);
  const names = [...order, ...order.map(memberName), "all", "owner"];
  const notes = (list: readonly { kind: string; text: string }[]): NoteRow[] => list.map(noteRow);
  return conversationView(value.entries, order).map((item): ConversationRow => {
    if (item.kind === "divider") return { kind: "divider", key: `round-${item.round}`, index: null, text: tp("round", lang, { round: String(item.round) }) };
    if (item.kind === "system") return { kind: "system", key: `entry-${item.index}`, index: item.index, text: item.text, at: at(item.index), received: received(item.index) };
    if (item.kind === "notes") {
      return { kind: "notes", key: `notes-${item.index}`, index: item.index, side: "start", color: color(item.color), who: memberName(item.speaker), notes: notes(item.notes) };
    }
    const owner = item.side === "right";
    return {
      kind: "bubble",
      key: `entry-${item.index}`,
      index: item.index,
      owner,
      side: owner ? "end" : "start",
      sectioned: item.sections.length > 0,
      color: color(item.color),
      who: owner ? (lang === "ko" ? "나" : "You") : memberName(item.speaker),
      at: at(item.index),
      elapsed: item.elapsedMs === null ? null : elapsedLabel(item.elapsedMs, lang),
      text: item.text,
      blocks: richBlocks(item.text, names),
      sections: item.sections.map((section) => ({
        to: section.to === "all" ? "@all" : section.to === "owner" ? "@owner" : `@${memberName(section.to)}`,
        text: section.text,
        blocks: richBlocks(section.text, names),
        owner,
      })),
      notes: notes(item.notes),
      received: received(item.index),
    };
  });
}

/** A line of a member that the room waits for: its key and the text before its counter. */
export interface WaitRow {
  key: string;
  text: string;
  // The time when the room began to wait, from which the counter of the line counts; null while the drawer keeps it.
  start: number | null;
}

/** The key of a wait: the member, its session and the step. */
export const waitKey = (wait: WaitingMember): string => `${wait.member}/${wait.session}/${wait.step}`;

/** The lines of the waiting members of `value`. */
export function waitRows(value: ConversationValue, memberName: (id: string) => string, lang: Lang, startOf: (key: string) => number | null = () => null): WaitRow[] {
  return value.waiting.map((wait) => ({
    key: waitKey(wait),
    start: startOf(waitKey(wait)),
    text: tp("waitingFor", lang, { name: memberName(wait.member), step: waitLabel(wait), program: String(wait.program) }),
  }));
}


/** The box of a blocked member: its question, the screen rows, the choices of a cursor list and the answer button (docs/spec/room.md#questions). */
export interface QuestionRow {
  key: string;
  member: string;
  title: string;
  screen: string;
  choices: string[];
  answer: string;
}

/** The question boxes of `value`. */
export function questionRows(value: ConversationValue, memberName: (id: string) => string, lang: Lang): QuestionRow[] {
  return value.questions.map((question) => ({
    key: `${question.member}/${question.session}`,
    member: question.member,
    title: tp("questionAsks", lang, { name: memberName(question.member) }),
    screen: question.rows.join("\n"),
    choices: [...question.choices],
    answer: tp("questionAnswer", lang, { name: memberName(question.member) }),
  }));
}
