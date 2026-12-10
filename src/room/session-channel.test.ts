// The input side of a member session (C5, C206) against the commands of agents (agents A201, plugin.json of agents):
// agents.session.send and agents.session.sendnow {session, text} answer null and pass a refusal of core through, and the program state
// and the input of a session are read from its entry of core.sessions. The port double answers with those shapes; no module is mocked.
import { describe, expect, it, vi } from "vitest";
import { declaresSendNow, listedSessionIds, sessionProgram, sessionSend } from "./session-channel";

function port(reply: (name: string, params: Record<string, unknown>) => unknown = () => null) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const execute = vi.fn(async (name: string, params: Record<string, unknown>) => {
    calls.push([name, params]);
    return reply(name, params);
  });
  return { calls, port: { commands: { execute } } };
}

describe("sessionSend (agents A201)", () => {
  it("sends the line with agents.session.send, which types the steer input of the session", async () => {
    const { calls, port: p } = port();
    await sessionSend(p, "s-1")("hello");
    expect(calls).toEqual([["agents.session.send", { session: "s-1", text: "hello" }]]);
  });

  it("sends the line with agents.session.sendnow, which types the sendNow input of the session", async () => {
    const { calls, port: p } = port();
    await sessionSend(p, "s-1", "sendnow")("now");
    expect(calls).toEqual([["agents.session.sendnow", { session: "s-1", text: "now" }]]);
  });

  it("refuses a session that is not a non-empty text, and sends nothing", () => {
    const { calls, port: p } = port();
    expect(() => sessionSend(p, "")).toThrow("session must be a non-empty text");
    expect(calls).toEqual([]);
  });

  it("refuses a text that is not a string, and sends nothing", async () => {
    const { calls, port: p } = port();
    const send = sessionSend(p, "s-1") as unknown as (text: unknown) => Promise<void>;
    await expect(send(42)).rejects.toThrow("send text must be a string");
    expect(calls).toEqual([]);
  });

  it("rejects with the refusal of agents unchanged, such as a line break or a session without sendNow", async () => {
    const { port: p } = port((name, params) => {
      if (name === "agents.session.sendnow") throw new Error(`session ${params.session} declares no sendNow input`);
      throw new Error("text must not contain CR or LF");
    });
    await expect(sessionSend(p, "s-1")("a\nb")).rejects.toThrow("text must not contain CR or LF");
    await expect(sessionSend(p, "s-1", "sendnow")("x")).rejects.toThrow("session s-1 declares no sendNow input");
  });
});

describe("declaresSendNow (core F1972, docs/spec/room.md#owner-follow-up)", () => {
  const sessions = [
    { session: "s-1", program: null, input: { steer: "\r", sendNow: "\x18\x13" } },
    { session: "s-2", program: null, input: { steer: "\r" } },
    { session: "s-3", program: null, input: { steer: "" } },
    { session: "s-4", program: null },
  ];

  it("reads whether the input of the session in core.sessions declares sendNow", () => {
    expect(declaresSendNow(sessions, "s-1")).toBe(true);
    expect(declaresSendNow(sessions, "s-2")).toBe(false);
  });

  it("refuses an input that is not {steer, sendNow?} with non-empty texts, and a session that core.sessions does not list", () => {
    expect(() => declaresSendNow(sessions, "s-3")).toThrow('core.sessions input of s-3 is not {steer, sendNow?} with non-empty texts: {"steer":""}');
    expect(() => declaresSendNow(sessions, "s-4")).toThrow("core.sessions input of s-4 is not {steer, sendNow?} with non-empty texts: undefined");
    expect(() => declaresSendNow(sessions, "s-9")).toThrow("session s-9 is not open");
  });
});

describe("sessionProgram", () => {
  const sessions = [
    { session: "s-1", plugin: "p", owner: "room", shownBy: null, program: { state: "idle" } },
    { session: "s-2", plugin: "p", owner: "room", shownBy: null, program: null },
  ];

  it("returns the program state of the listed session", () => {
    expect(sessionProgram(sessions, "s-1")).toBe("idle");
  });

  it("returns null for a session whose program state is null", () => {
    expect(sessionProgram(sessions, "s-2")).toBeNull();
  });

  it("refuses a session that core.sessions does not list", () => {
    expect(() => sessionProgram(sessions, "s-9")).toThrow("session s-9 is not open");
  });

  it("refuses a state that is not idle, working or blocked", () => {
    expect(() => sessionProgram([{ session: "s-1", program: { state: "done" } }], "s-1")).toThrow("program state done is not idle, working or blocked");
  });
});

describe("listedSessionIds (docs/spec/room.md#restart)", () => {
  it("lists every session of core.sessions, whatever its owner, because the agents service owns the member sessions", () => {
    const value = [
      { session: "s-a", owner: "agents-service", program: null },
      { session: "s-b", owner: "tab-other", program: null },
    ];
    expect([...listedSessionIds(value)]).toEqual(["s-a", "s-b"]);
    expect(() => listedSessionIds({})).toThrow("core.sessions is not a list");
  });
});
