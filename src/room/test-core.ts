// A core and an agents plugin for the tests of the relay (docs/spec/room.md#delivery, docs/spec/room.md#replies). The mock answers the
// declared commands in their declared shapes: agents.session.send and agents.session.sendnow (agents A201) type a line into a member session, whose program
// takes it as an item `user` and works; core.sessions lists each session with its program state, its input and the tab that shows it; and
// agents.session.read, agents.session.meta and agents.session.list serve the items, the queue and the row of each tab as the agents
// plugin does. A member ends its turn with a text item, an idle state and a turn item, each a change of the row of its tab, so the room
// reads it through the real reader of harvest.ts. Only the tests import this file.
import { createHarvester, type HarvestEvent, type Item } from "./harvest";
import { createSubmitQueue } from "./submit-queue";
import { sessionSend } from "./session-channel";
import { createConversationStatus } from "./conversation-status";
import type { RelayPorts } from "./room-relay";
import type { RoomRecord } from "./room-record";

// A session of the mock core: its program state and the input that core.sessions lists (core F1972), `{steer}` by default.
export interface MockSession {
  session: string;
  program: { state: "idle" | "working" | "blocked" } | null;
  input?: { steer: string; sendNow?: string };
}

export interface MockOptions {
  // The session whose program takes the line and never ends its turn.
  stuckOn?: string;
  // The session that leaves core.sessions when it takes a line.
  vanishOn?: string;
  // No member ends its turn by itself; the test ends it with reply.
  manual?: boolean;
  // The reply of each session, the same for every turn; null ends the turn without text.
  replies?: Record<string, string | null>;
  // The replies of each session, one per turn, before `replies`.
  script?: Record<string, (string | null)[]>;
}

const tabOf = (session: string): string => `tab-${session}`;

export function mockCore(initial: MockSession[], options: MockOptions = {}) {
  let sessions: (MockSession & { shownBy: string })[] = initial.map((entry) => ({ input: { steer: "\r" }, shownBy: tabOf(entry.session), ...entry }));
  const sessionListeners = new Set<(value: unknown) => void>();
  const rowListeners = new Set<(value: unknown) => void>();
  const submitted: { session: string; text: string }[] = [];
  // The command of each accepted line, in the order of submitted.
  const commands: string[] = [];
  const waiters: { count: number; resolve: () => void }[] = [];
  // The items and the generation of each session, as agents.session.read serves them.
  const items = new Map<string, Item[]>();
  const generations = new Map<string, number>();
  const itemsOf = (session: string): Item[] => items.get(session) ?? (items.set(session, []), items.get(session)!);
  // The record whose delivered positions the taken lines raise; send binds it.
  const bound: { record: RoomRecord | null } = { record: null };
  const sessionValue = () => sessions.map((entry) => ({ ...entry }));
  // The row of a session that the test set: `failed` with its error, or null for a row that left agents.session.list.
  const rowOverrides = new Map<string, { state: "failed"; error: string } | null>();
  const rows = () =>
    sessions.flatMap((entry) => {
      const override = rowOverrides.get(entry.session);
      if (override === null) return [];
      const row = { tab: entry.shownBy, kind: "claude", session: entry.session, state: entry.program?.state === "working" ? "working" : "idle", last: `${generations.get(entry.session) ?? 0}:${itemsOf(entry.session).length}` };
      return [override === undefined ? row : { ...row, ...override }];
    });
  const publish = () => {
    for (const listener of [...sessionListeners]) listener(sessionValue());
    for (const listener of [...rowListeners]) listener(rows());
  };
  const setState = (session: string, state: "idle" | "working" | "blocked") => {
    sessions = sessions.map((entry) => (entry.session === session ? { ...entry, program: { state } } : entry));
    publish();
  };
  // Appends items to the session, a change of the row of its tab.
  const add = (session: string, ...added: Item[]) => {
    itemsOf(session).push(...added);
    publish();
  };
  // The member ends its turn: its reply as a text item, unless it is null, its program idle, and then the turn item.
  const reply = (session: string, text: string | null = `answer of ${session}`) => {
    if (text !== null) add(session, { kind: "text", text });
    setState(session, "idle");
    add(session, { kind: "turn" });
  };
  const finish = (session: string) => {
    const scripted = options.script?.[session]?.shift();
    reply(session, scripted !== undefined ? scripted : options.replies && session in options.replies ? options.replies[session] : `answer of ${session}`);
  };
  // The conversation status of the room is the tracker of the awaited members (docs/spec/room.md#conversation-status).
  const status = createConversationStatus([], sessionValue, () => []);
  const execute = async (name: string, params: Record<string, unknown>): Promise<any> => {
    if (name === "agents.session.read") {
      const session = sessions.find((entry) => entry.shownBy === params.tab)?.session ?? String(params.tab).slice(4);
      const all = itemsOf(session);
      const from = params.from as number;
      const page = all.slice(from, from + (params.count as number));
      return { tab: params.tab, generation: generations.get(session) ?? 0, total: all.length, from, next: from + page.length, items: page, tools: {} };
    }
    if (name === "agents.session.meta") return { tab: params.tab, queue: [] };
    const session = params.session as string;
    if (name === "agents.session.send" || name === "agents.session.sendnow") {
      const text = params.text as string;
      if (name === "agents.session.sendnow" && sessions.find((entry) => entry.session === session)?.input?.sendNow === undefined) {
        throw new Error(`session ${session} declares no sendNow input`);
      }
      const working = sessions.find((entry) => entry.session === session)?.program?.state === "working";
      submitted.push({ session, text });
      commands.push(name);
      for (const waiter of waiters) if (submitted.length >= waiter.count) waiter.resolve();
      // The program takes the line as an item user, into its current turn while it works.
      itemsOf(session).push({ kind: "user", text });
      if (options.vanishOn === session) {
        sessions = sessions.filter((entry) => entry.session !== session);
        publish();
        return null;
      }
      setState(session, "working");
      // A line typed while the member works joins the turn that runs; a turn ends in the next macrotask, after every microtask of the submit.
      if (!working && options.stuckOn !== session && !options.manual) setImmediate(() => finish(session));
      return null;
    }
    throw new Error(`unexpected command ${name}`);
  };
  const harvester = createHarvester({
    commands: { execute },
    sessions: sessionValue,
    watchSessions: (listener) => (sessionListeners.add(listener), () => void sessionListeners.delete(listener)),
    rows,
    watchRows: (listener) => (rowListeners.add(listener), () => void rowListeners.delete(listener)),
  });
  const events: HarvestEvent[] = [];
  harvester.on((event) => {
    events.push(event);
    if (event.kind === "taken") bound.record?.markDelivered(event.session, event.count);
  });
  const ports: RelayPorts = {
    waiting: status.waiting,
    commands: { execute: (name, params) => execute(name, params) },
    harvest: { awaiting: harvester.awaiting, drop: harvester.drop, on: (listener) => harvester.on((event) => void listener(event)) },
    // A test of a member without an open session replaces it (docs/spec/room.md#receivers).
    open: async (member) => {
      throw new Error(`unexpected open of ${member.id}`);
    },
    // Replaced below by the submit queue over these ports, so a test that replaces execute changes the submits too.
    lines: null as never,
    surface: "room-1",
    sessions: sessionValue,
    watchSessions: (listener) => {
      sessionListeners.add(listener);
      return () => void sessionListeners.delete(listener);
    },
  };
  ports.lines = createSubmitQueue((session, input, text) => sessionSend(ports, session, input)(text), (session, text, count) => harvester.sent(session, text, count));
  // Resolves when the given number of lines has been submitted, so a test reads the submits of parallel turns without a timer.
  const submits = (count: number) => new Promise<void>((resolve) => (submitted.length >= count ? resolve() : waiters.push({ count, resolve })));
  // The session leaves core.sessions, as when its tab closes.
  const vanish = (session: string) => {
    sessions = sessions.filter((entry) => entry.session !== session);
    publish();
  };
  // The row of the tab of the session shows failed, as for a StopFailure of its program.
  const failRow = (session: string, error: string) => {
    rowOverrides.set(session, { state: "failed", error });
    publish();
  };
  // The row of the tab of the session leaves agents.session.list, as when the agents plugin no longer follows the tab.
  const dropRow = (session: string) => {
    rowOverrides.set(session, null);
    publish();
  };
  // The agents plugin reads the items of the session again from their start with the given items, as when it takes back an interrupt.
  const regenerate = (session: string, next: Item[]) => {
    items.set(session, [...next]);
    generations.set(session, (generations.get(session) ?? 0) + 1);
    publish();
  };
  return { ports, submitted, commands, submits, finish, reply, add, status, bound, setState, vanish, failRow, dropRow, regenerate, items: itemsOf, harvester, events };
}

// Resolves after every pending macrotask and microtask of the mock, so the reader of each row change has read.
export const settle = async (rounds = 5): Promise<void> => {
  for (let round = 0; round < rounds; round += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};
