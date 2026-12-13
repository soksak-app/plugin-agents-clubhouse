// The view of the conversation (docs/spec/room.md#conversation-view). The room draws each record entry as a bubble: the owner on the right,
// a member on the left. A line of the room is a centered system line. A claim of a member comes in its open turn before the answer of
// that turn: it is a compact note at its place in the record until that answer arrives, and then under that answer. A release follows the
// answer at the close of a turn, so it goes under the last answer of its member. The reports of one turn of a member are one report bubble
// at the place of the first of them, which shows the last report and its progress (C204). A bubble of a member is addressed to the
// speakers of the lines that the member received in its turn, unless its sections name the addressees. No divider separates the turns
// (C227): the room design v19 draws the bubbles one after another.
import { format, isSameDay, isSameYear } from "date-fns";
import type { AnswerSection } from "./sections";
import type { StatusEntry } from "./conversation-status";

export type NoteKind = "claim" | "release";

export type ViewItem =
  | { kind: "system"; text: string; index: number }
  // The claims of the open turn of a member whose answer has not arrived, at the place of the first of them in the record.
  | { kind: "notes"; index: number; speaker: string; color: number | null; notes: { kind: NoteKind; text: string; index: number }[] }
  // The reports of one turn of a member, at the place of the first: the text and the progress of the last, the index of the last and of
  // the one before it, the addressees, and whether the turn is still open.
  | {
      kind: "report";
      index: number;
      speaker: string;
      color: number | null;
      text: string;
      done: number | null;
      total: number | null;
      last: number;
      previous: number | null;
      to: string[];
      open: boolean;
    }
  | {
      kind: "bubble";
      // The index of the record entry.
      index: number;
      side: "right" | "left";
      speaker: string;
      // The place of the member in the group, null for the owner and for a speaker outside the group.
      color: number | null;
      text: string;
      sections: AnswerSection[];
      elapsedMs: number | null;
      notes: { kind: NoteKind; text: string; index: number }[];
      // The speakers of the lines that the member received in the turn of this answer: owner or a member id; empty for the owner.
      to: string[];
      // A member bubble with a section `@owner?:` that no later owner line answered (C241).
      awaitsOwner?: true;
    };

type Bubble = Extract<ViewItem, { kind: "bubble" }>;
type Notes = Extract<ViewItem, { kind: "notes" }>;
type Report = Extract<ViewItem, { kind: "report" }>;
// A work line of a member: `(report) <text>`, `(report <done>/<total>) <text>`, `(claim) <paths>` or `(release) <paths>`.
const NOTE = /^\((report|claim|release)(?: (\d+)\/(\d+))?\) ([\s\S]*)$/;

export function conversationView(entries: readonly StatusEntry[], order: readonly string[]): ViewItem[] {
  const items: ViewItem[] = [];
  const last = new Map<string, Bubble>();
  // The notes item of the open turn of each member, removed from the items when the answer of that turn takes its notes.
  const held = new Map<string, Notes>();
  // The report bubble of the open turn of each member.
  const reports = new Map<string, Report>();
  // The speakers of the lines that each member received since its last answer, in the order of their first line.
  const heard = new Map<string, string[]>();
  // The member bubbles that ask the owner and wait for the owner's next line (C241).
  const awaiting: Bubble[] = [];
  for (const entry of entries) {
    // An item takes the record index of its entry, which stays when the kept page drops its oldest entry (C252).
    const index = entry.record;
    if (entry.speaker !== "clubhouse") {
      for (const member of entry.receivedBy ?? []) {
        if (member === entry.speaker) continue;
        const speakers = heard.get(member) ?? [];
        if (!speakers.includes(entry.speaker)) speakers.push(entry.speaker);
        heard.set(member, speakers);
      }
    }
    if (entry.speaker === "clubhouse") {
      items.push({ kind: "system", text: entry.text, index });
      continue;
    }
    if (entry.speaker === "owner") {
      // An owner line answers every question to the owner before it (C241).
      for (const asking of awaiting.splice(0)) delete asking.awaitsOwner;
      items.push({ kind: "bubble", index, side: "right", speaker: "owner", color: null, text: entry.text, sections: entry.sections, elapsedMs: null, notes: [], to: [] });
      continue;
    }
    const place = order.indexOf(entry.speaker);
    const color = place < 0 ? null : place;
    const note = NOTE.exec(entry.text);
    if (note) {
      const text = note[4]!;
      if (note[1] === "report") {
        const done = note[2] === undefined ? null : Number(note[2]);
        const total = note[3] === undefined ? null : Number(note[3]);
        const to = [...(heard.get(entry.speaker) ?? [])];
        const open = reports.get(entry.speaker);
        if (open === undefined) {
          const report: Report = { kind: "report", index, speaker: entry.speaker, color, text, done, total, last: index, previous: null, to, open: true };
          reports.set(entry.speaker, report);
          items.push(report);
        } else {
          Object.assign(open, { text, done, total, previous: open.last, last: index, to });
        }
        continue;
      }
      const kind = note[1] as NoteKind;
      const answer = last.get(entry.speaker);
      if (kind === "release" && answer !== undefined && !held.has(entry.speaker)) {
        answer.notes.push({ kind, text, index });
        continue;
      }
      let open = held.get(entry.speaker);
      if (open === undefined) {
        open = { kind: "notes", index, speaker: entry.speaker, color, notes: [] };
        held.set(entry.speaker, open);
        items.push(open);
      }
      open.notes.push({ kind, text, index });
      continue;
    }
    const open = held.get(entry.speaker);
    if (open !== undefined) items.splice(items.indexOf(open), 1);
    const bubble: Bubble = {
      kind: "bubble",
      index,
      side: "left",
      speaker: entry.speaker,
      color,
      text: entry.text,
      sections: entry.sections,
      elapsedMs: entry.elapsedMs,
      notes: open?.notes ?? [],
      to: [...(heard.get(entry.speaker) ?? [])],
    };
    held.delete(entry.speaker);
    const report = reports.get(entry.speaker);
    if (report !== undefined) report.open = false;
    reports.delete(entry.speaker);
    heard.delete(entry.speaker);
    if (entry.sections.some((section) => section.asks === true)) {
      bubble.awaitsOwner = true;
      awaiting.push(bubble);
    }
    last.set(entry.speaker, bubble);
    items.push(bubble);
  }
  return items;
}

// The time of a record line in the local time of the window (C199, docs/spec/room.md#timing): HH:mm for a line of the day of `now`, and the
// date in the form of the page language before it for an older line, with the year only for a line of another year; null for a line
// kept from before the room recorded times, which shows no time.
export function lineTime(at: number | null, now: number, lang: "en" | "ko"): string | null {
  if (at === null) return null;
  if (isSameDay(at, now)) return format(at, "HH:mm");
  const sameYear = isSameYear(at, now);
  if (lang === "ko") return format(at, sameYear ? "M월 d일 HH:mm" : "yyyy년 M월 d일 HH:mm");
  return format(at, sameYear ? "MMM d HH:mm" : "MMM d, yyyy HH:mm");
}

// The time of a turn in seconds with one decimal.
export function elapsedLabel(ms: number, lang: "en" | "ko"): string {
  const seconds = (ms / 1000).toFixed(1);
  return lang === "ko" ? `${seconds}초` : `${seconds} s`;
}

// The unit of the label: elapsedLabel shows tenths of a second through toFixed, so the label changes once per 100 ms near each 50 ms
// mark; the binary value of a mark such as 0.15 can round down, so the change is found from the label itself.
const LABEL_UNIT_MS = 100;

// The whole milliseconds from `ms` to the next change of elapsedLabel, always positive (docs/spec/room.md#timing).
export function nextLabelChange(ms: number): number {
  const label = elapsedLabel(ms, "en");
  const half = LABEL_UNIT_MS / 2;
  const phase = (((ms - half) % LABEL_UNIT_MS) + LABEL_UNIT_MS) % LABEL_UNIT_MS;
  // Two milliseconds before the nominal mark, so a mark that rounds early is not passed.
  let next = Math.max(ms + 1, ms + LABEL_UNIT_MS - phase - 2);
  while (elapsedLabel(next, "en") === label) next += 1;
  return next - ms;
}

// Whether the conversation draws the item: a report bubble only while the room setting `진행 보고 보이기` (reports) shows reports, and every
// other item always (C240, docs/spec/room.md#work-reports). The progress of a hidden report still reaches the member section.
export function drawsItem(item: ViewItem, reports: boolean): boolean {
  return item.kind !== "report" || reports;
}
