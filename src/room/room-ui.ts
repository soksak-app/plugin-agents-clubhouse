// The service side of the room as a spec surface (core docs/spec/plugin-ui.md#messages): the surface state and the list windows
// that the service sends with ui.state, and the ui.patch that takes the surface from one view to the next. Core draws the tree of
// ui/room.json (src/room/room-spec.ts) from them; nothing here touches the DOM.

import type { ConversationRow, QuestionRow, WaitRow } from "./room-view";

/** The values of the room outside its lists. */
export interface RoomUiState {
  header: { title: string; summary: { id: string; text: string; tone: "acc" | "warn" }[]; resumable: boolean; resumeLabel: string; transport: string; transportShown: boolean; group: string | null; groups: { value: string; label: string }[]; stopLabel: string; stopDisabled: boolean };
  composer: { hint: string; disabled: boolean; busy: boolean; stopEnabled: boolean; sendLabel: string; stopLabel: string };
  // The empty text of the lines while the conversation has no row (C273).
  lines: { empty: boolean; emptyText: string };
  follow: { unseen: number; label: string };
  mention: { open: boolean };
  // The language of the room, in which the line times draw their clock time and date (C199).
  lang: string;
}

/** A row of a list window: its key and its value. */
export interface UiRow {
  key: string;
  value: unknown;
}

/** The lists of the room: conversation rows, waiting lines, question boxes and the mention candidates. The members are a section of
 * the room card (C230), which reads the status members. */
export interface RoomUiLists extends Record<string, UiRow[]> {
  conversation: UiRow[];
  waiting: UiRow[];
  questions: UiRow[];
  mentions: UiRow[];
}

/** What the room shows at one moment. */
export interface RoomUiView {
  state: RoomUiState;
  lists: RoomUiLists;
}

export const LIST_NAMES = ["conversation", "waiting", "questions", "mentions"] as const;

/** The rows of the view model as list rows, each keyed by the key of its row. */
export function roomUiLists(parts: {
  conversation: ConversationRow[];
  waiting: WaitRow[];
  questions: QuestionRow[];
  mentions: string[];
}): RoomUiLists {
  return {
    conversation: parts.conversation.map((row) => ({ key: row.key, value: row })),
    waiting: parts.waiting.map((row) => ({ key: row.key, value: row })),
    questions: parts.questions.map((row) => ({ key: row.key, value: row })),
    mentions: parts.mentions.map((name, index) => ({ key: `${index}`, value: { name } })),
  };
}

/** A view of a spec surface of the plugin: the room, or the member section of the room card (src/room/members-surface.ts). */
export interface SurfaceView {
  state: object;
  lists: Record<string, UiRow[]>;
}

/** The params of ui.state for `view` at `revision`: the whole state and the whole window of each list. */
export function uiState<V extends SurfaceView>(surface: string, revision: number, view: V): { surface: string; revision: number; state: V["state"]; lists: Record<string, { length: number; from: number; rows: UiRow[] }> } {
  const lists: Record<string, { length: number; from: number; rows: UiRow[] }> = {};
  for (const [name, rows] of Object.entries(view.lists)) lists[name] = { length: rows.length, from: 0, rows };
  return { surface, revision, state: view.state, lists };
}

type Op =
  | { op: "replace"; path: string; value: unknown }
  | { op: "rows.insert"; list: string; at: number; rows: UiRow[] }
  | { op: "rows.remove"; list: string; at: number; count: number }
  | { op: "rows.set"; list: string; key: string; value: unknown };

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The ops that take `before` to `after`: a replace of each changed member of the state, and per list the rows that kept their
 * keys in order are set where their value changed, the rows that follow the kept prefix are removed and the new ones inserted.
 * Appending a conversation line is one rows.insert; an equal view gives no op.
 */
export function uiOps(before: SurfaceView, after: SurfaceView): Op[] {
  const ops: Op[] = [];
  const was = before.state as Record<string, unknown>, is = after.state as Record<string, unknown>;
  for (const name of Object.keys(is)) {
    if (!same(was[name], is[name])) ops.push({ op: "replace", path: `/${name}`, value: is[name] });
  }
  for (const name of Object.keys(after.lists)) {
    const old = before.lists[name] ?? [], now = after.lists[name];
    let kept = 0;
    while (kept < old.length && kept < now.length && old[kept].key === now[kept].key) kept++;
    for (let at = 0; at < kept; at++) if (!same(old[at].value, now[at].value)) ops.push({ op: "rows.set", list: name, key: now[at].key, value: now[at].value });
    if (old.length > kept) ops.push({ op: "rows.remove", list: name, at: kept, count: old.length - kept });
    if (now.length > kept) ops.push({ op: "rows.insert", list: name, at: kept, rows: now.slice(kept) });
  }
  return ops;
}

/** The message that takes the surface from `before` at revision `base` to `after`: null for an equal view, else ui.patch. */
export function uiPatch(surface: string, base: number, before: SurfaceView, after: SurfaceView): { surface: string; base: number; revision: number; ops: Op[] } | null {
  const ops = uiOps(before, after);
  return ops.length === 0 ? null : { surface, base, revision: base + 1, ops };
}
