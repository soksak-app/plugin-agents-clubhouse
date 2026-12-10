// The reading of the conversation of each member from the agents plugin (C206, C217, docs/spec/room.md#delivery,
// docs/spec/room.md#replies). The agents service owns each member session, and the room types each line into it with
// agents.session.send or agents.session.sendnow (C206); the agents plugin reads the session file of the agent CLI of each member tab and serves its
// items with agents.session.read {tab, from, count} and its queued prompts with agents.session.meta {tab}, which read the tracker of agents
// and no screen of the session, so a caller that does not own the session reads them.
//
// A line is taken when an item `user` of the session holds its text, or when the queue of the session holds it while the member works:
// that is the receipt of the line (C198). The reply of a turn is read from the first item `user` that holds a typed line to the next item
// `turn`: the `text` items after the last `tool` item of that span, or its last `text` item when none follows the last tool. A span
// without text, or one that an interrupt ends after its last text, gives no reply, and its lines are named by the last tool and the
// interrupt or error of the span. The key of a reply is the typed line, by the hash of its text and its order among the typed lines of the
// session, never an item index: the agents plugin changes items before the end and raises `generation`, such as when it takes back the
// interrupt and the turn that it gave a claude turn whose records were not written yet, and a read of another `generation` matches the
// lines again from item 0, the lines with a reply too, so such a turn gets its reply when its records arrive, and a line with a reply is
// never recorded again.
//
// A session whose program fails, whose row leaves agents.session.list or which core.sessions no longer lists ends its waiting lines
// without a reply. The reader reads at each value of agents.session.list that changes the row of the tab of a session with a waiting line,
// one read at a time per session, with no timer.
import { shownByOf, type SessionCommandPort } from "./session-channel";

export const AGENTS_READ = "agents.session.read";
export const AGENTS_META = "agents.session.meta";

// The states of a typed line: `sent` until the agent takes it, `taken` until its turn ends, `replied` after a turn with a reply,
// `no-reply` after a turn without one, which a later generation can still answer.
export const LINE_STATES: readonly string[] = ["sent", "taken", "replied", "no-reply"];
export type LineState = "sent" | "taken" | "replied" | "no-reply";

// A line that the room typed into a session: the hash of its text with its runs of white space read as one space, the position of the
// addressed list of the session that it delivers up to, its state, and for a line without a reply what ended its turn.
export interface TypedLine {
  hash: string;
  count: number;
  state: LineState;
  reason?: string;
}

// The reading state of one session, which the tab state keeps (docs/spec/room.md#restart): the generation of the items that it read,
// the item index from which it reads next, and its typed lines in the order in which core accepted them. The lines whose turn ended stay,
// the newest KEPT_ENDED of them, so a read of another generation matches each item `user` to its own line.
export interface SessionCursor {
  generation: number | null;
  from: number;
  lines: TypedLine[];
}

export interface HarvestPorts extends SessionCommandPort {
  // The current value of core.sessions and its watch.
  sessions(): unknown;
  watchSessions(listener: (value: unknown) => void): () => void;
  // The current value of agents.session.list and its watch.
  rows(): unknown;
  watchRows(listener: (value: unknown) => void): () => void;
}

export type HarvestEvent =
  // A line of the session was taken: the addressed lines of the session up to count are delivered.
  | { kind: "taken"; session: string; count: number }
  // The reply of a turn that took lines of the session.
  | { kind: "reply"; session: string; text: string }
  // A turn that took lines of the session ended without a reply; `last` names its last tool and its interrupt or error.
  | { kind: "no-reply"; session: string; last: string }
  // The waiting lines of the session ended without a turn end: its program failed, its row or its session ended.
  | { kind: "ended"; session: string; reason: string }
  // A read that the agents plugin refused.
  | { kind: "failed"; session: string; reason: string };

export interface Harvester {
  // Follows a line that core accepted for the session.
  sent(session: string, text: string, count: number): void;
  // Whether the session has a line that waits for the end of its turn.
  awaiting(session: string): boolean;
  // The sessions with a waiting line.
  waiting(): string[];
  // What ended the last turn of the session without a reply, while no line of it waits; null otherwise.
  noReply(session: string): string | null;
  // Ends the waiting lines of the session without an event, as conversation.stop does: a later turn end of them gives nothing.
  drop(session: string): void;
  // Calls the listener with each event; the returned function ends the watch.
  on(listener: (event: HarvestEvent) => void): () => void;
  // The reading state of each session, for the tab state.
  cursors(): Record<string, SessionCursor>;
  // Reads the session now, as a value of agents.session.list that changes its row would.
  check(session: string): Promise<void>;
  // Ends the watches of the reader.
  close(): void;
}

const READ_PAGE = 1000;
// The lines whose turn ended that a session keeps, newest last.
const KEPT_ENDED = 32;

// The text with its runs of white space read as one space and without white space at its ends.
export const normalized = (text: string): string => text.replace(/\s+/gu, " ").trim();

// A hash of the normalized text: two 32-bit FNV-1a hashes over its UTF-16 units, as 16 hex digits.
export function lineHash(text: string): string {
  const value = normalized(text);
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ value.length;
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    a = Math.imul(a ^ unit, 0x01000193) >>> 0;
    b = Math.imul(b ^ unit, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

// The hashes that a text of an item `user` holds: the whole text and each of its lines, because a CLI can join prompts that it queued.
export function userHashes(text: string): Set<string> {
  const hashes = new Set<string>([lineHash(text)]);
  for (const part of text.split(/\r?\n/u)) if (part.trim() !== "") hashes.add(lineHash(part));
  return hashes;
}

// The rows of agents.session.list are listed by tab; a row of another form counts as no row.
function rowOf(rows: unknown, tab: string): Record<string, unknown> | null {
  if (!Array.isArray(rows)) return null;
  const row = rows.find((entry) => entry?.tab === tab);
  return row !== null && typeof row === "object" ? row : null;
}

export interface Item {
  kind?: unknown;
  text?: unknown;
  id?: unknown;
  subtype?: unknown;
  data?: unknown;
}

interface Tool {
  name?: unknown;
  state?: unknown;
}

interface Page {
  generation: number;
  total: number;
  next: number;
  items: Item[];
  tools?: Record<string, Tool>;
}

function pageOf(reply: unknown, from: number): Page {
  const page = reply as Partial<Page> | null;
  if (page === null || typeof page !== "object" || !Number.isInteger(page.generation) || !Number.isInteger(page.total) || !Number.isInteger(page.next) || !Array.isArray(page.items) || page.next! < from) {
    throw new Error(`${AGENTS_READ} reply is not a page {generation, total, next, items}`);
  }
  return page as Page;
}

// The index of the last item that meets the test, or -1 (the library of ES2022 has no findLastIndex).
function lastIndex(items: readonly Item[], test: (item: Item) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) if (test(items[index])) return index;
  return -1;
}

const isText = (item: Item): boolean => item.kind === "text" && typeof item.text === "string" && item.text.trim() !== "";
const isEnd = (item: Item): boolean => item.kind === "system" && (item.subtype === "interrupt" || item.subtype === "error");

// The reply of the items of a turn between its first typed line and its item `turn`, or null: the texts after the last tool item, or the
// last text when none follows it, because a CLI writes narration between its tool calls; null without text and when an interrupt or an
// error follows the last text, because the tracker gives a claude turn whose records were not written yet such an interrupt and takes it
// back with the records (docs/spec/room.md#replies).
export function replyOf(span: readonly Item[]): string | null {
  const lastText = lastIndex(span, isText);
  if (lastText < 0 || lastIndex(span, isEnd) > lastText) return null;
  const after = span.slice(lastIndex(span, (item) => item.kind === "tool") + 1).filter(isText);
  return after.length > 0 ? after.map((item) => item.text as string).join("\n\n") : (span[lastText].text as string);
}

// What ended a turn without a reply: its last tool call with its state and its last interrupt or error, such as
// `tool Write denied, system interrupt interrupted`, or `no text`.
export function lastOf(span: readonly Item[], tools: Record<string, Tool>): string {
  const parts: string[] = [];
  const toolAt = lastIndex(span, (item) => item.kind === "tool");
  if (toolAt >= 0) {
    const tool = span[toolAt];
    const call = tools[String(tool.id)] ?? {};
    parts.push(`tool ${String(call.name ?? "?")} ${String(call.state ?? "?")}`);
  }
  const endAt = lastIndex(span, isEnd);
  if (endAt >= 0) {
    const end = span[endAt];
    const data = end.data as { reason?: unknown } | null;
    const detail = end.subtype === "interrupt" ? data?.reason : end.text;
    parts.push(`system ${String(end.subtype)}${typeof detail === "string" && detail !== "" ? ` ${detail}` : ""}`);
  }
  return parts.length > 0 ? parts.join(", ") : "no text";
}

const waits = (line: TypedLine): boolean => line.state === "sent" || line.state === "taken";

const copy = (cursor: SessionCursor): SessionCursor => ({ ...cursor, lines: cursor.lines.map((line) => ({ ...line })) });

// `changed` runs after each change of the reading state, so the room writes its tab state.
export function createHarvester(ports: HarvestPorts, restored: Record<string, SessionCursor> = {}, changed: () => void = () => {}): Harvester {
  const cursors = new Map<string, SessionCursor>(Object.entries(restored).map(([session, cursor]) => [session, copy(cursor)]));
  const listeners = new Set<(event: HarvestEvent) => void>();
  const emit = (event: HarvestEvent): void => {
    for (const listener of [...listeners]) listener(event);
  };
  // The last row of each session that a read followed, so a value of agents.session.list that changes another row reads nothing, and the
  // sessions whose tab had a row, so a row that leaves the list ends their lines.
  const seenRows = new Map<string, string>();
  const hadRow = new Set<string>();
  const reading = new Map<string, Promise<void>>();
  const again = new Set<string>();
  const tabOf = (session: string): string | null => {
    try {
      return shownByOf(ports.sessions(), session);
    } catch {
      return null;
    }
  };
  const awaiting = (session: string): boolean => cursors.get(session)?.lines.some(waits) ?? false;
  // A session is read while it has a waiting line, and while its last line has no reply, because a read of another generation can still
  // answer it (docs/spec/room.md#replies).
  const followed = (cursor: SessionCursor | undefined): boolean => cursor !== undefined && (cursor.lines.some(waits) || cursor.lines.at(-1)?.state === "no-reply");
  const take = (session: string, line: TypedLine): void => {
    if (line.state !== "sent") return;
    line.state = "taken";
    emit({ kind: "taken", session, count: line.count });
  };
  // Ends the waiting lines of the session: they leave the cursor, so no turn end answers them.
  const end = (session: string, reason: string | null): void => {
    const cursor = cursors.get(session);
    if (cursor === undefined || !cursor.lines.some(waits)) return;
    cursor.lines = cursor.lines.filter((line) => !waits(line));
    changed();
    if (reason !== null) emit({ kind: "ended", session, reason });
  };
  const trim = (cursor: SessionCursor): void => {
    const ended = cursor.lines.filter((line) => !waits(line));
    const gone = new Set(ended.slice(0, Math.max(0, ended.length - KEPT_ENDED)));
    if (gone.size > 0) cursor.lines = cursor.lines.filter((line) => !gone.has(line));
  };
  // Reads the items of the session from its cursor, or from 0 for another generation, and matches its lines to them.
  const readOnce = async (session: string): Promise<void> => {
    const cursor = cursors.get(session)!;
    const tab = tabOf(session);
    if (!followed(cursor) || tab === null) return;
    // The cursor before the read: a read that leaves it as it was writes no tab state (C247).
    const before = JSON.stringify(cursor);
    let base = cursor.from;
    let generation = cursor.generation;
    let rescan = generation === null || base === 0;
    const items: Item[] = [];
    const tools: Record<string, Tool> = {};
    let from = base;
    for (;;) {
      const page = pageOf(await ports.commands.execute(AGENTS_READ, { tab, from, count: READ_PAGE }), from);
      if (generation !== null && page.generation !== generation) {
        generation = page.generation;
        rescan = true;
        if (from !== 0) {
          base = 0;
          from = 0;
          items.length = 0;
          continue;
        }
      }
      generation = page.generation;
      items.push(...page.items);
      Object.assign(tools, page.tools ?? {});
      from = page.next;
      if (page.next >= page.total || page.items.length === 0) break;
    }
    // A read from 0 matches the lines whose turn ended too, so each item `user` finds its own line and a turn of another generation
    // answers a line without a reply; a read from the cursor matches only the waiting lines.
    const eligible = (line: TypedLine): boolean => waits(line) || (rescan && !waits(line));
    const used = new Set<TypedLine>();
    let start: number | null = null;
    let span: TypedLine[] = [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item.kind === "user" && typeof item.text === "string") {
        const hashes = userHashes(item.text);
        const line = cursor.lines.find((one) => eligible(one) && !used.has(one) && hashes.has(one.hash));
        if (line === undefined) continue;
        used.add(line);
        if (start === null) start = index;
        span.push(line);
        take(session, line);
        continue;
      }
      if (item.kind !== "turn" || start === null) continue;
      const between = items.slice(start + 1, index).filter((one) => one.kind !== "user");
      const text = replyOf(between);
      if (text !== null) {
        const fresh = span.some((line) => line.state !== "replied");
        for (const line of span) {
          line.state = "replied";
          delete line.reason;
        }
        if (fresh) emit({ kind: "reply", session, text });
      } else {
        const fresh = span.some(waits);
        const last = lastOf(between, tools);
        for (const line of span) {
          if (line.state === "replied") continue;
          line.state = "no-reply";
          line.reason = last;
        }
        if (fresh) emit({ kind: "no-reply", session, last });
      }
      start = null;
      span = [];
    }
    // A turn that another generation opened again, after the tracker took back its interrupt, waits again for its end.
    for (const line of span) if (line.state === "no-reply") line.state = "taken";
    cursor.generation = generation;
    cursor.from = start === null ? base + items.length : base + start;
    trim(cursor);
    if (JSON.stringify(cursor) !== before) changed();
  };
  // A line typed while the member works can wait in the queue of the CLI before it becomes an item (claude, C206).
  const readQueue = async (session: string): Promise<void> => {
    const cursor = cursors.get(session);
    const tab = tabOf(session);
    if (cursor === undefined || tab === null || !cursor.lines.some((line) => line.state === "sent")) return;
    const meta = (await ports.commands.execute(AGENTS_META, { tab })) as { queue?: unknown } | null;
    const queue = Array.isArray(meta?.queue) ? meta!.queue.filter((text): text is string => typeof text === "string") : [];
    const queued = new Set(queue.flatMap((text) => [...userHashes(text)]));
    let took = false;
    for (const line of cursor.lines) {
      if (line.state === "sent" && queued.has(line.hash)) {
        take(session, line);
        took = true;
      }
    }
    if (took) changed();
  };
  // Whether agents has not read the session file of the tab yet, by the declared value read of agents.session.meta.
  const unread = async (session: string): Promise<boolean> => {
    const tab = tabOf(session);
    if (tab === null) return false;
    try {
      const meta = (await ports.commands.execute(AGENTS_META, { tab })) as { read?: unknown } | null;
      return meta?.read === false;
    } catch {
      return false;
    }
  };
  // One read at a time per session; a request during a read gives one read after it.
  const check = (session: string): Promise<void> => {
    const running = reading.get(session);
    if (running !== undefined) {
      again.add(session);
      return running;
    }
    const run = (async () => {
      do {
        again.delete(session);
        try {
          await readOnce(session);
          await readQueue(session);
        } catch (error) {
          // Before the tracker of agents read the session file, read refuses and meta answers read false (agents A149): no failure,
          // and the next value of agents.session.list reads again, whichever row it changes (C223, docs/spec/room.md#delivery).
          if (await unread(session)) {
            seenRows.delete(session);
            continue;
          }
          emit({ kind: "failed", session, reason: error instanceof Error ? error.message : String(error) });
        }
      } while (again.has(session));
    })().finally(() => reading.delete(session));
    reading.set(session, run);
    return run;
  };
  const listed = (value: unknown, session: string): boolean => Array.isArray(value) && value.some((entry) => entry?.session === session);
  const unwatchSessions = ports.watchSessions((value) => {
    for (const session of [...cursors.keys()]) if (awaiting(session) && !listed(value, session)) end(session, `session ${session} ended`);
  });
  const unwatchRows = ports.watchRows((value) => {
    for (const session of [...cursors.keys()]) {
      if (!followed(cursors.get(session))) continue;
      const tab = tabOf(session);
      if (tab === null) continue;
      const row = rowOf(value, tab);
      if (row === null) {
        // The agents plugin no longer follows the tab, so no turn end of it arrives.
        if (hadRow.has(session)) end(session, `the agents plugin no longer follows tab ${tab}`);
        continue;
      }
      hadRow.add(session);
      if (row.state === "failed") {
        end(session, `the program of tab ${tab} failed${typeof row.error === "string" ? `: ${row.error}` : ""}`);
        continue;
      }
      const json = JSON.stringify(row);
      if (seenRows.get(session) === json) continue;
      seenRows.set(session, json);
      void check(session);
    }
  });
  return {
    sent(session, text, count) {
      const cursor = cursors.get(session) ?? { generation: null, from: 0, lines: [] };
      cursors.set(session, cursor);
      cursor.lines.push({ hash: lineHash(text), count, state: "sent" });
      // The read below covers the row as it is now; a later change of it reads again.
      const tab = tabOf(session);
      if (tab !== null) {
        const row = rowOf(ports.rows(), tab);
        if (row !== null) hadRow.add(session);
        seenRows.set(session, JSON.stringify(row));
      }
      changed();
      // A session that ended before core accepted the line, or whose program failed, takes no turn end.
      if (!listed(ports.sessions(), session)) end(session, `session ${session} ended`);
      else void check(session);
    },
    awaiting,
    waiting: () => [...cursors.keys()].filter(awaiting),
    noReply(session) {
      const cursor = cursors.get(session);
      if (cursor === undefined || cursor.lines.some(waits)) return null;
      const last = cursor.lines.at(-1);
      return last?.state === "no-reply" ? (last.reason ?? "no text") : null;
    },
    drop: (session) => end(session, null),
    on(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    cursors: () => Object.fromEntries([...cursors].map(([session, cursor]) => [session, copy(cursor)])),
    check,
    close() {
      unwatchSessions();
      unwatchRows();
    },
  };
}
