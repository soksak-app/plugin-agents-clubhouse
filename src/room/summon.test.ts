// Summoning (C3, C206) through the commands of agents (agents A201/A202, plugin.json of agents): agents.session.start {group, definition,
// project, acceptAll, agent?, resume, isolation, directory} answers {session}, and agents.session.end {session} answers null. The room
// relation is real project data over an in-memory data API; the room port double answers with those shapes.
import { describe, expect, it, vi } from "vitest";
import { agentsSessions, createOpenedSessions, summonMembers, type LaunchOptions, type MemberDefinition, type SummonDeps } from "./summon";
import { createMemberSessionStore, MEMBER_SESSIONS } from "./session-store";
import type { RoomDataApi } from "./session-store";

function fakeData(): RoomDataApi & { docs: Map<string, Record<string, unknown>> } {
  const docs = new Map<string, Record<string, unknown>>();
  return {
    docs,
    define: async () => {},
    put: async (_c, doc, opts) => {
      docs.set(opts?.id ?? String(docs.size), doc);
      return opts?.id ?? "0";
    },
    get: async (_c, id) => docs.get(id) ?? null,
  };
}

// The plugin of the definitions is a fixture id that this test declares: the room reads it from the definitions, never from its code.
const DEFINITIONS: MemberDefinition[] = [
  { id: "alpha", name: "Alpha", plugin: "fixture-terminal" },
  { id: "beta", name: "Beta", plugin: "fixture-terminal" },
];

// The start options of the fixture members: alpha works in its worktree, isolated, with an agent and a resumed conversation.
const optionsOf = (id: string): LaunchOptions => ({
  group: "makers",
  definition: id,
  project: "/work/app",
  acceptAll: true,
  ...(id === "alpha"
    ? { agent: "alpha-agent", resume: ["--resume", "conv-a"], isolation: true, directory: "/worktrees/alpha" }
    : { resume: [], isolation: false, directory: "/work/app" }),
});

const request = (starting: string[], definitions = DEFINITIONS) => ({
  definitions,
  starting,
  options: async (definition: MemberDefinition) => optionsOf(definition.id),
});

// The agents commands over a port double: start answers a new session per call, end answers null.
function agents(reply?: (name: string, params: Record<string, unknown>) => unknown) {
  const calls: Array<{ name: string; params: Record<string, unknown> }> = [];
  let counter = 0;
  const execute = vi.fn(async (name: string, params: Record<string, unknown>) => {
    calls.push({ name, params });
    if (reply) return reply(name, params);
    if (name === "agents.session.start") return { session: `s-${(counter += 1)}-${params.definition}` };
    if (name === "agents.session.end") return null;
    throw new Error(`unexpected command ${name}`);
  });
  return { calls, commands: agentsSessions({ commands: { execute } }) };
}

function deps(data: RoomDataApi, surface: string, open: string[], port = agents(), opened = createOpenedSessions()): SummonDeps & { calls: typeof port.calls } {
  return {
    sessions: createMemberSessionStore(data, surface),
    now: () => 42,
    isOpen: (session) => open.includes(session),
    ...port.commands,
    opened,
    calls: port.calls,
  };
}

describe("summonMembers — one agents session per starting member", () => {
  it("starts each starting member with agents.session.start in definition order with its options, and stores the relation", async () => {
    const data = fakeData();
    const d = deps(data, "room-1", []);
    const out = await summonMembers(d, request(["beta", "alpha"]));
    expect(d.calls).toEqual([
      { name: "agents.session.start", params: optionsOf("alpha") },
      { name: "agents.session.start", params: optionsOf("beta") },
    ]);
    expect(out).toEqual([
      { id: "alpha", session: "s-1-alpha", opened: true },
      { id: "beta", session: "s-2-beta", opened: true },
    ]);
    expect(data.docs.get("room-1/alpha")).toEqual({ surface: "room-1", agentId: "alpha", sessionId: "s-1-alpha", cwd: "/worktrees/alpha", savedAt: 42 });
    expect(data.docs.get("room-1/beta")?.sessionId).toBe("s-2-beta");
    expect(data.docs.has(MEMBER_SESSIONS)).toBe(false);
  });

  it("starts no session for a member that is not starting", async () => {
    const d = deps(fakeData(), "room-1", []);
    await summonMembers(d, request(["beta"]));
    expect(d.calls.map((call) => call.params.definition)).toEqual(["beta"]);
  });

  it("reuses a stored session that core.sessions lists under any owner, and asks no options for it", async () => {
    const data = fakeData();
    const d = deps(data, "room-1", ["s-existing"]);
    await d.sessions.put({ agentId: "alpha", sessionId: "s-existing", cwd: "/work/app", savedAt: 1 });
    const options = vi.fn(async (definition: MemberDefinition) => optionsOf(definition.id));
    const out = await summonMembers(d, { definitions: DEFINITIONS, starting: ["alpha", "beta"], options });
    expect(options.mock.calls.map((call) => call[0].id)).toEqual(["beta"]);
    expect(out).toEqual([
      { id: "alpha", session: "s-existing", opened: false },
      { id: "beta", session: "s-1-beta", opened: true },
    ]);
    expect(d.calls.map((call) => call.name)).toEqual(["agents.session.start"]);
  });

  it("starts the member again when its stored session is no longer listed, and replaces the relation", async () => {
    const data = fakeData();
    const d = deps(data, "room-1", ["s-other"]);
    await d.sessions.put({ agentId: "alpha", sessionId: "s-ended", cwd: "/work/app", savedAt: 1 });
    const out = await summonMembers(d, request(["alpha"]));
    expect(out).toEqual([{ id: "alpha", session: "s-1-alpha", opened: true }]);
    expect(data.docs.get("room-1/alpha")?.sessionId).toBe("s-1-alpha");
  });

  it("a refusal of agents rejects with its text, keeps the members started before it, and stores nothing for the refused one", async () => {
    const data = fakeData();
    let counter = 0;
    const port = agents((name, params) => {
      if (params.definition === "beta") throw new Error("plugin fixture-terminal is not a terminal plugin");
      return { session: `s-${(counter += 1)}` };
    });
    await expect(summonMembers(deps(data, "room-1", [], port), request(["alpha", "beta"]))).rejects.toThrow(
      "plugin fixture-terminal is not a terminal plugin",
    );
    expect(data.docs.has("room-1/alpha")).toBe(true);
    expect(data.docs.has("room-1/beta")).toBe(false);
  });

  it("names the member whose start is refused, with the refusal of a provider account that has no stored key", async () => {
    const data = fakeData();
    const port = agents((name, params) => {
      if (params.definition === "beta") throw new Error("account agents/mesh-main has no stored key for variable ANTHROPIC_AUTH_TOKEN");
      return { session: "s-1" };
    });
    await expect(summonMembers(deps(data, "room-1", [], port), request(["alpha", "beta"]))).rejects.toThrow(
      "member beta: account agents/mesh-main has no stored key for variable ANTHROPIC_AUTH_TOKEN",
    );
    expect(data.docs.has("room-1/beta")).toBe(false);
  });

  it("a reply without a session identifier rejects instead of storing an undefined session", async () => {
    const data = fakeData();
    await expect(summonMembers(deps(data, "room-1", [], agents(() => ({ ok: true }))), request(["alpha"]))).rejects.toThrow(
      "agents.session.start reply has no session",
    );
    expect(data.docs.size).toBe(0);
  });

  it("duplicate member identifiers are refused before any session starts", async () => {
    const d = deps(fakeData(), "room-1", []);
    await expect(summonMembers(d, request(["alpha"], [DEFINITIONS[0]!, DEFINITIONS[0]!]))).rejects.toThrow("member definitions must have unique ids");
    expect(d.calls).toEqual([]);
  });
});

describe("summonMembers — the relation survives a restart", () => {
  it("a new store over the same project data returns the session of the earlier summon, which a later summon reuses", async () => {
    const data = fakeData();
    const first = await summonMembers(deps(data, "room-1", []), request(["alpha"]));
    const restarted = deps(data, "room-1", [first[0]!.session]);
    await expect(restarted.sessions.get("alpha")).resolves.toMatchObject({ sessionId: first[0]!.session });
    expect(await summonMembers(restarted, request(["alpha"]))).toEqual([{ id: "alpha", session: first[0]!.session, opened: false }]);
    expect(restarted.calls).toEqual([]);
  });
});

// The causes of a second session of one member (docs/spec/room.md#restart): a relation shared by two rooms, a relation that the store
// refused to put, and a summon that runs before core.sessions lists the session that the previous summon started.
describe("summonMembers — no second session of one member", () => {
  it("keeps the relations of two room surfaces of one project apart", async () => {
    const data = fakeData();
    const port = agents();
    const first = await summonMembers(deps(data, "room-1", [], port), request(["alpha"]));
    const second = await summonMembers(deps(data, "room-2", [first[0]!.session], port), request(["alpha"]));
    expect(data.docs.get("room-1/alpha")?.sessionId).toBe(first[0]!.session);
    expect(data.docs.get("room-2/alpha")?.sessionId).toBe(second[0]!.session);
    expect(second[0]!.session).not.toBe(first[0]!.session);
  });

  it("ends the session whose relation the store refused to put with agents.session.end, and rejects with the reason", async () => {
    const data = fakeData();
    data.put = async () => {
      throw new Error("project data full");
    };
    const d = deps(data, "room-1", []);
    await expect(summonMembers(d, request(["alpha"]))).rejects.toThrow(
      "member alpha: the relation was not stored: project data full; session s-1-alpha ended",
    );
    expect(d.calls.map((call) => [call.name, call.params.session ?? call.params.definition])).toEqual([
      ["agents.session.start", "alpha"],
      ["agents.session.end", "s-1-alpha"],
    ]);
  });

  it("names a failed agents.session.end with the reason of the refused relation", async () => {
    const data = fakeData();
    data.put = async () => {
      throw new Error("project data full");
    };
    const port = agents((name) => {
      if (name === "agents.session.end") throw new Error("session s-1 was not started by agents");
      return { session: "s-1" };
    });
    await expect(summonMembers(deps(data, "room-1", [], port), request(["alpha"]))).rejects.toThrow(
      "member alpha: the relation was not stored: project data full; agents.session.end s-1 failed: session s-1 was not started by agents",
    );
  });

  it("starts no second session when a summon runs before core.sessions lists the session of the previous summon", async () => {
    const data = fakeData();
    const port = agents();
    const opened = createOpenedSessions();
    const d = deps(data, "room-1", [], port, opened);
    const first = await summonMembers(d, request(["alpha"]));
    const second = await summonMembers(d, request(["alpha"]));
    expect(port.calls.filter((call) => call.name === "agents.session.start")).toHaveLength(1);
    expect(second).toEqual([{ id: "alpha", session: first[0]!.session, opened: false }]);
  });
});
