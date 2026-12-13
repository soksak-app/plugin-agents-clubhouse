// Summoning (C3, C206): starts each member through agents.session.start, so the agents service owns the session (agents
// docs/spec/definitions.md#soul-sessions). The room stores the member-to-session relation in project data, so the relation survives a
// restart. A stored session is reused while core.sessions lists it, whatever its owner. The room calls no core.session command itself.

import type { RoomPort } from "./port";
import type { MemberSessionStore } from "./session-store";

export interface MemberDefinition {
  id: string;
  // The name that the room shows for the member; it is the title of the member tab.
  name: string;
  // The plugin of the definition, whose tab shows the session in the arrangement (docs/spec/room.md#arrangement).
  plugin: string;
}

// The options of agents.session.start for one member (docs/spec/room.md#isolation): directory is the folder in which the member works,
// its worktree when it has one, and isolation the isolation of its program.
export interface LaunchOptions {
  group: string;
  definition: string;
  project: string;
  directory: string;
  acceptAll: boolean;
  isolation: boolean;
  agent?: string;
  resume: string[];
}

export interface SummonDeps {
  sessions: MemberSessionStore;
  now: () => number;
  // Whether core.sessions lists the session as open, whatever its owner.
  isOpen: (session: string) => boolean;
  // Starts a member with agents.session.start and resolves with its session.
  start(options: LaunchOptions): Promise<string>;
  // Ends a session that agents.session.start started, with agents.session.end.
  end(session: string): Promise<void>;
  // The sessions that a summon opened and that core.sessions has not listed yet.
  opened: OpenedSessions;
}

// The member session commands of agents over the room port. A refusal of agents rejects with its text unchanged.
export function agentsSessions(room: Pick<RoomPort, "commands">): Pick<SummonDeps, "start" | "end"> {
  return {
    async start(options) {
      const reply = await room.commands.execute("agents.session.start", { ...options });
      const session = (reply as { session?: unknown } | null | undefined)?.session;
      if (typeof session !== "string" || session === "") throw new Error("agents.session.start reply has no session");
      return session;
    },
    async end(session) {
      await room.commands.execute("agents.session.end", { session });
    },
  };
}

// The sessions that the room opened before core.sessions listed them (docs/spec/room.md#restart). A summon counts them as open, so a
// summon that runs before core.sessions lists a session opens no second session for its member.
export interface OpenedSessions {
  add(session: string): void;
  // Removes the sessions that a value of core.sessions lists.
  listed(sessions: Iterable<string>): void;
  unlisted(): string[];
}

export function createOpenedSessions(): OpenedSessions {
  const unlisted = new Set<string>();
  return {
    add: (session) => void unlisted.add(session),
    listed(sessions) {
      for (const session of sessions) unlisted.delete(session);
    },
    unlisted: () => [...unlisted],
  };
}

export interface SummonRequest {
  definitions: MemberDefinition[];
  // The identifiers of the members that start: the members of the room whose account can start them (docs/spec/room.md#login).
  starting: string[];
  // The start options of a member; called only for a member whose stored session is not reused.
  options: (definition: MemberDefinition) => Promise<LaunchOptions>;
}

export interface SummonedMember {
  id: string;
  session: string;
  // false when a stored session was reused; no open call was made for that member.
  opened: boolean;
}

// Opens the sessions of the starting members in definition order. Each failure rejects with its text; the members opened before
// it keep their stored relation, and the refused member stores nothing.
export async function summonMembers(deps: SummonDeps, request: SummonRequest): Promise<SummonedMember[]> {
  const ids = request.definitions.map((definition) => definition.id);
  if (new Set(ids).size !== ids.length) throw new Error("member definitions must have unique ids");

  const summoned: SummonedMember[] = [];
  const open = new Set(deps.opened.unlisted());
  for (const definition of request.definitions) {
    if (!request.starting.includes(definition.id)) continue;
    const stored = await deps.sessions.get(definition.id);
    if (stored && (open.has(stored.sessionId) || deps.isOpen(stored.sessionId))) {
      summoned.push({ id: definition.id, session: stored.sessionId, opened: false });
      continue;
    }
    const options = await request.options(definition);
    // A refusal names the member, so the error display shows which member did not start and why (the text names the account of a provider).
    const session = await deps.start(options).catch((error: unknown) => {
      throw new Error(`member ${definition.id}: ${error instanceof Error ? error.message : String(error)}`);
    });
    deps.opened.add(session);
    try {
      await deps.sessions.put({ agentId: definition.id, sessionId: session, cwd: options.directory, savedAt: deps.now() });
    } catch (error) {
      // A session whose relation is not stored belongs to no member after a restart, so the room ends it.
      const reason = error instanceof Error ? error.message : String(error);
      try {
        await deps.end(session);
      } catch (end) {
        throw new Error(`member ${definition.id}: the relation was not stored: ${reason}; agents.session.end ${session} failed: ${end instanceof Error ? end.message : String(end)}`);
      }
      throw new Error(`member ${definition.id}: the relation was not stored: ${reason}; session ${session} ended`);
    }
    summoned.push({ id: definition.id, session, opened: true });
  }
  return summoned;
}
