// The owner side of an owned session (C5) against the declared owner commands of core (core docs/spec/plugins.md#owned-sessions):
// core.session.send and core.session.sendnow {session, text} answer {}, and the program state and the input of a
// session are read from its entry of core.sessions. The port double answers with those shapes; no module is mocked.
import { describe, expect, it, vi } from "vitest";
import { declaresSendNow, sessionProgram, sessionSend } from "./session-channel";

function port(reply: (name: string, params: Record<string, unknown>) => unknown = () => ({})) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const execute = vi.fn(async (name: string, params: Record<string, unknown>) => {
    calls.push([name, params]);
    return reply(name, params);
  });
  return { calls, port: { commands: { execute } } };
}

describe("sessionSend (core F1972)", () => {
  it("sends the line with core.session.send, which pastes it and types the steer input of the session", async () => {
    const { calls, port: p } = port();
    await sessionSend(p, "s-1")("hello");
    expect(calls).toEqual([["core.session.send", { session: "s-1", text: "hello" }]]);
  });

  it("sends the line with core.session.sendnow, which types the sendNow input of the session", async () => {
    const { calls, port: p } = port();
    await sessionSend(p, "s-1", "sendnow")("now");
    expect(calls).toEqual([["core.session.sendnow", { session: "s-1", text: "now" }]]);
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

  it("rejects with the refusal of core unchanged, such as a line break", async () => {
    const { port: p } = port(() => {
      throw new Error("core.session.send text must not contain CR or LF");
    });
    await expect(sessionSend(p, "s-1")("a\nb")).rejects.toThrow("core.session.send text must not contain CR or LF");
  });

  it("rejects a reply that is not an object", async () => {
    const { port: p } = port(() => "ok");
    await expect(sessionSend(p, "s-1")("x")).rejects.toThrow("core.session.send reply is not an object");
    await expect(sessionSend(p, "s-1", "sendnow")("x")).rejects.toThrow("core.session.sendnow reply is not an object");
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

describe("ownedSessionIds (docs/spec/room.md#restart)", () => {
  it("lists the sessions of core.sessions that this surface owns", async () => {
    const { ownedSessionIds } = await import("./session-channel");
    const value = [
      { session: "owned-a", owner: "tab-room", program: null },
      { session: "owned-b", owner: "tab-other", program: null },
    ];
    expect([...ownedSessionIds(value, "tab-room")]).toEqual(["owned-a"]);
    expect(() => ownedSessionIds({}, "tab-room")).toThrow("core.sessions is not a list");
  });
});
