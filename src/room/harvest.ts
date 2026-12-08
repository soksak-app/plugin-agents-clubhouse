// The reading of the conversation of each member from the agents plugin (C206, docs/spec/room.md#delivery). The room types each line into
// its member session itself, as the owner of that session, with core.session.send or core.session.sendnow; the agents plugin reads the
// session file of the agent CLI of each member tab and serves its items with agents.session.read {tab, from, count} and its queued prompts
// with agents.session.meta {tab}, which read the tracker of agents and no screen of the session, so a caller that does not own the session
// reads them. A line is taken when an item `user` of the session holds its text, or when the queue of the session holds it while the
// member works: that is the receipt of the line (C198). The reader reads at each value of agents.session.list that changes the row of the
// tab of a session with lines that are not taken yet, one read at a time per session, with no timer.
import { shownByOf, type SessionCommandPort } from "./session-channel";

export const AGENTS_READ = "agents.session.read";
export const AGENTS_META = "agents.session.meta";

// A line that the room typed into a session: the hash of its text with its runs of white space read as one space, the position of the
// addressed list of the session that it delivers up to, and whether the agent took it.
export const LINE_STATES: readonly string[] = ["sent", "taken"];
export interface TypedLine {
  hash: string;
  count: number;
  state: "sent" | "taken";
}

// The reading state of one session, which the tab state keeps (docs/spec/room.md#restart): the generation of the items that it read,
// the item index from which it reads next, and the lines that it follows.
export interface SessionCursor {
  generation: number | null;
  from: number;
  lines: TypedLine[];
}

export interface HarvestPorts extends SessionCommandPort {
  sessions(): unknown;
  rows(): unknown;
  watchRows(listener: (value: unknown) => void): () => void;
}

export interface Harvester {
  // Follows a line that core accepted for the session.
  sent(session: string, text: string, count: number): void;
  // The reading state of each session, for the tab state.
  cursors(): Record<string, SessionCursor>;
  // Reads the session now, as a value of agents.session.list would.
  check(session: string): Promise<void>;
  // Ends the reader.
  close(): void;
}

export interface HarvestEvents {
  // A line of the session was taken: its lines up to count are delivered.
  taken(session: string, count: number): void;
  // The reading state changed.
  changed(): void;
  // A read that the agents plugin refused.
  failed(session: string, reason: string): void;
}

const READ_PAGE = 1000;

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

interface Page {
  generation: number;
  total: number;
  next: number;
  items: { kind?: unknown; text?: unknown }[];
}

function pageOf(reply: unknown, from: number): Page {
  const page = reply as Partial<Page> | null;
  if (page === null || typeof page !== "object" || !Number.isInteger(page.generation) || !Number.isInteger(page.total) || !Number.isInteger(page.next) || !Array.isArray(page.items) || page.next! < from) {
    throw new Error(`${AGENTS_READ} reply is not a page {generation, total, next, items}`);
  }
  return page as Page;
}

export function createHarvester(ports: HarvestPorts, events: HarvestEvents, restored: Record<string, SessionCursor> = {}): Harvester {
  const cursors = new Map<string, SessionCursor>(
    Object.entries(restored).map(([session, cursor]) => [session, { ...cursor, lines: cursor.lines.map((line) => ({ ...line })) }]),
  );
  // The last row of each session that a read followed, so a value of agents.session.list that changes another row reads nothing.
  const seenRows = new Map<string, string>();
  const reading = new Map<string, Promise<void>>();
  const again = new Set<string>();
  const tabOf = (session: string): string | null => {
    try {
      return shownByOf(ports.sessions(), session);
    } catch {
      return null;
    }
  };
  const waitingLines = (cursor: SessionCursor | undefined): boolean => cursor !== undefined && cursor.lines.some((line) => line.state === "sent");
  const take = (session: string, cursor: SessionCursor, line: TypedLine): void => {
    if (line.state !== "sent") return;
    line.state = "taken";
    events.taken(session, line.count);
  };
  const readOnce = async (session: string): Promise<void> => {
    const cursor = cursors.get(session);
    const tab = tabOf(session);
    if (!waitingLines(cursor) || tab === null) return;
    let from = cursor!.from;
    let generation = cursor!.generation;
    // The items of the session from the cursor, page after page; another generation reads them again from 0.
    const items: Page["items"] = [];
    for (;;) {
      const page = pageOf(await ports.commands.execute(AGENTS_READ, { tab, from, count: READ_PAGE }), from);
      if (generation !== null && page.generation !== generation && from !== 0) {
        generation = page.generation;
        from = 0;
        items.length = 0;
        continue;
      }
      generation = page.generation;
      items.push(...page.items);
      from = page.next;
      if (page.next >= page.total || page.items.length === 0) break;
    }
    let changed = cursor!.generation !== generation || cursor!.from !== from;
    cursor!.generation = generation;
    cursor!.from = from;
    for (const item of items) {
      if (item.kind !== "user" || typeof item.text !== "string") continue;
      const hashes = userHashes(item.text);
      const line = cursor!.lines.find((one) => one.state === "sent" && hashes.has(one.hash));
      if (line !== undefined) {
        take(session, cursor!, line);
        changed = true;
      }
    }
    // A line typed while the member works can wait in the queue of the CLI before it becomes an item (claude).
    if (waitingLines(cursor)) {
      const meta = (await ports.commands.execute(AGENTS_META, { tab })) as { queue?: unknown } | null;
      const queue = Array.isArray(meta?.queue) ? meta!.queue.filter((text): text is string => typeof text === "string") : [];
      const queued = new Set(queue.flatMap((text) => [...userHashes(text)]));
      for (const line of cursor!.lines) {
        if (line.state === "sent" && queued.has(line.hash)) {
          take(session, cursor!, line);
          changed = true;
        }
      }
    }
    // A taken line needs no more reading.
    const kept = cursor!.lines.filter((line) => line.state === "sent");
    if (kept.length !== cursor!.lines.length) changed = true;
    cursor!.lines = kept;
    if (changed) events.changed();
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
        } catch (error) {
          events.failed(session, error instanceof Error ? error.message : String(error));
        }
      } while (again.has(session));
    })().finally(() => reading.delete(session));
    reading.set(session, run);
    return run;
  };
  const unwatch = ports.watchRows((value) => {
    for (const [session, cursor] of cursors) {
      if (!waitingLines(cursor)) continue;
      const tab = tabOf(session);
      if (tab === null) continue;
      const row = JSON.stringify(rowOf(value, tab));
      if (seenRows.get(session) === row) continue;
      seenRows.set(session, row);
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
      if (tab !== null) seenRows.set(session, JSON.stringify(rowOf(ports.rows(), tab)));
      events.changed();
      void check(session);
    },
    cursors: () => Object.fromEntries([...cursors].map(([session, cursor]) => [session, { ...cursor, lines: cursor.lines.map((line) => ({ ...line })) }])),
    check,
    close: () => unwatch(),
  };
}
