// The view model of the room (docs/spec/room.md#conversation-view, #header): what the room shows, computed from the room state
// without the DOM. The page draws these rows today; they are also the state and the list rows that the service of a spec surface
// sends to core, so the same functions serve both ways of drawing the room.

import { richBlocks, type RichBlock } from "./rich-text";
import { t, tp } from "../i18n";
import { conversationView, drawsItem, elapsedLabel } from "./bubbles";
import type { ConversationValue, WaitingMember } from "./conversation-status";
import { memberRows, type RowFacts } from "./member-card";
import type { MemberRowProps } from "./member-card";
import type { RoomMember } from "./members";
import { drawnText } from "./record-file";
import { noteText, systemText, waitText } from "./system-text";

type Lang = "en" | "ko";

// The number of member colors; a member takes the color of its place in the group modulo this number.
export const MEMBER_COLORS = 6;

/** A row of the member section (C230, C239): the MemberRow props of the status members, with the state Dot and the Badge of the row. */
export interface MemberCard extends MemberRowProps {
  // The state Dot of the row: work while it answers, wait while it asks or has a problem, idle else.
  dot: "work" | "wait" | "idle";
  badgeText: string | null;
  tone: "ok" | "warn" | "err" | "acc" | "neutral";
}

/** The member rows in group order, from what the room knows of its members (memberRows of src/room/member-card.ts). */
export function memberCards(members: readonly RoomMember[], facts: RowFacts, lang: Lang): MemberCard[] {
  return memberRows(members, facts, lang).map((row) => ({
    ...row,
    dot: row.badge?.tone === "err" || row.state === "wait" ? "wait" : row.state === "work" ? "work" : "idle",
    badgeText: row.badge?.text ?? null,
    tone: row.badge?.tone ?? "neutral",
  }));
}

/** A note of a turn: a claim or a release, as its line `<kind> · <paths>` in the language of the room (noteText). */
export interface NoteRow {
  // The record index of the line of the note: its key, which an append-only record never moves (C278).
  id: string;
  kind: string;
  text: string;
}

/** A row of the conversation, in drawing order. `index` is the record index of the entry of the row (C252). */
export type ConversationRow =
  | { kind: "system"; key: string; index: number; text: string; at: number | null; received: string | null }
  | { kind: "notes"; key: string; index: number; side: "start"; color: number | null; who: string; notes: NoteRow[] }
  | {
      // The reports of one turn of a member as one bubble (C204): the last report, its progress `<done>/<total>` as a Badge and a bar
      // (C243), the time of the report before it, addressed to the speakers of the lines of its turn.
      kind: "report";
      key: string;
      index: number;
      owner: false;
      side: "start";
      color: number | null;
      who: string;
      role: string;
      blocks: RichBlock[];
      notes: [];
      elapsed: null;
      awaits: null;
      reads: [];
      at: number | null;
      // The start time of the report before the last, which the host clock draws after `previousLabel` (C204, C267); null without one.
      previous: number | null;
      previousLabel: string;
      progress: string | null;
      fraction: number | null;
      open: boolean;
    }
  | {
      kind: "bubble";
      key: string;
      index: number;
      owner: boolean;
      // The side of the bubble: end for the owner, start for a member.
      side: "start" | "end";
      color: number | null;
      who: string;
      // ` · 리더` after the name of the leader (C204).
      role: string | null;
      // The start time of the record line (ms), which the host clock draws as the time since then; null for a line without a time.
      at: number | null;
      // The finished time of the turn of the answer, which does not count on.
      elapsed: string | null;
      // `답 기다림` while the bubble asks the owner and no later owner line answered it (C241).
      awaits: string | null;
      // The progress of a report (C243), null on every other bubble.
      progress: null;
      fraction: null;
      previous: null;
      previousLabel: string;
      // The text of the bubble as the record keeps it.
      text: string;
      // The RichText blocks of the body (src/room/rich-text.ts), which start with the mentions of its addressees (C204): each section a
      // paragraph after the mention of its addressee, and a bubble without sections after the speakers of the lines of its turn.
      blocks: RichBlock[];
      notes: NoteRow[];
      // The members that received the line, one Chip each: `읽음 · <name>` and the name of each further member (C198, C204).
      reads: ReadChip[];
    };

/** A Chip of the meta line of a bubble: a member that received its line (C198). */
export interface ReadChip {
  // The member id of the receiver: its key (C278).
  id: string;
  text: string;
}

/** What the conversation rows read besides the status: the leader and whether the report bubbles show (C240). */
export interface RowOptions {
  leader: string | null;
  reports: boolean;
}

/**
 * The rows of the conversation of `value`, the conversation status, with the members in group order `order` and their names by
 * `memberName`; each line carries its start time, which the host clock draws (C267, docs/spec/room.md#timing). A report that the setting
 * hides draws no row (C240).
 */
export function conversationRows(
  value: ConversationValue,
  order: readonly string[],
  memberName: (id: string) => string,
  lang: Lang,
  options: RowOptions = { leader: null, reports: true },
): ConversationRow[] {
  const byRecord = new Map(value.entries.map((entry) => [entry.record, entry]));
  const receivers = (index: number): string[] => (byRecord.get(index)?.receivedBy ?? []).map(memberName);
  // The small quiet line under a line of the room of the members that received it, null for a line that no member received (C198).
  const received = (index: number): string | null => {
    const names = receivers(index);
    return names.length === 0 ? null : tp("receivedBy", lang, { members: names.join(", ") });
  };
  // The Chips of the members that received a bubble: the first `읽음 · <name>`, then one per further member (C198, C204).
  const reads = (index: number): ReadChip[] =>
    (byRecord.get(index)?.receivedBy ?? []).map((id, at) => {
      const name = memberName(id);
      return { id, text: at === 0 ? `${t("readLabel", lang)} · ${name}` : name };
    });
  const at = (index: number): number | null => byRecord.get(index)?.at ?? null;
  const color = (place: number | null): number | null => (place === null ? null : place % MEMBER_COLORS);
  const owner = t("ownerName", lang);
  const names = [...order, ...order.map(memberName), "all", "owner", owner];
  // An addressee of a bubble as its mention: @<owner name>, @all or @<member name> (C204).
  const mention = (to: string): string => (to === "owner" ? `@${owner}` : to === "all" ? "@all" : `@${memberName(to)}`);
  // The blocks of a body that starts with the mentions of `to`: the mentions and the first paragraph of the text are one paragraph; text
  // that starts with another block, such as a list item, follows a paragraph of the mentions alone (C204).
  const addressed = (to: readonly string[], body: string): RichBlock[] => {
    const blocks = richBlocks(body, names);
    if (to.length === 0) return blocks;
    const lead: RichBlock = { block: "paragraph", runs: to.flatMap((one, at) => [...(at > 0 ? [{ text: " " }] : []), { text: mention(one), mention: true }]) };
    const [first, ...rest] = blocks;
    if (first?.block !== "paragraph") return [lead, ...blocks];
    const [head, ...tail] = first.runs;
    const runs = head !== undefined && head.mention !== true && head.code !== true ? [{ text: ` ${head.text}` }, ...tail] : [{ text: " " }, ...first.runs];
    return [{ block: "paragraph", runs: [...lead.runs, ...runs] }, ...rest];
  };
  const notes = (list: readonly { kind: "claim" | "release"; text: string; index: number }[]): NoteRow[] =>
    list.map((note) => ({ id: String(note.index), kind: note.kind, text: noteText(note, lang) }));
  return conversationView(value.entries, order).flatMap((item): ConversationRow[] => {
    if (item.kind === "system") {
      // The record keeps the English text; the view draws it in the language of the room (C233), a cut reply too (C252).
      return [{ kind: "system", key: `entry-${item.index}`, index: item.index, text: systemText(drawnText(item.text, lang), lang), at: at(item.index), received: received(item.index) }];
    }
    if (item.kind === "notes") {
      return [{ kind: "notes", key: `notes-${item.index}`, index: item.index, side: "start", color: color(item.color), who: memberName(item.speaker), notes: notes(item.notes) }];
    }
    if (item.kind === "report") {
      if (!drawsItem(item, options.reports)) return [];
      const progress = item.total === null || item.done === null ? null : `${item.done}/${item.total}`;
      const previous = item.previous === null ? null : at(item.previous);
      return [{
        kind: "report",
        key: `report-${item.index}`,
        index: item.index,
        owner: false,
        side: "start",
        color: color(item.color),
        who: memberName(item.speaker),
        role: t("reportLabel", lang),
        blocks: addressed(item.to, item.text),
        notes: [],
        elapsed: null,
        awaits: null,
        reads: [],
        at: at(item.last),
        previous,
        previousLabel: tp("previousReport", lang, { time: "" }).trimEnd(),
        progress,
        fraction: progress === null || item.total === 0 ? null : Math.min(item.done!, item.total!) / item.total!,
        open: item.open,
      }];
    }
    const fromOwner = item.side === "right";
    // The sender stands outside the bubble and the addressees are mentions inside it (C204): each section is a paragraph after the mention
    // of its addressee, and a bubble without sections starts with the speakers of the lines of its turn.
    const blocks = item.sections.length > 0
      ? item.sections.flatMap((section) => addressed([section.to], section.text))
      : addressed(item.to, item.text);
    return [{
      kind: "bubble",
      key: `entry-${item.index}`,
      index: item.index,
      owner: fromOwner,
      side: fromOwner ? "end" : "start",
      color: color(item.color),
      who: fromOwner ? owner : memberName(item.speaker),
      role: !fromOwner && item.speaker === options.leader ? t("leader", lang) : null,
      at: at(item.index),
      elapsed: item.elapsedMs === null ? null : elapsedLabel(item.elapsedMs, lang),
      awaits: item.awaitsOwner === true ? t("awaitsOwner", lang) : null,
      progress: null,
      fraction: null,
      previous: null,
      previousLabel: "",
      text: item.text,
      blocks,
      notes: notes(item.notes),
      reads: reads(item.index),
    }];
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
    text: waitText(memberName(wait.member), wait, lang),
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
