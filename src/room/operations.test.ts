// The commands of the room operations (C35, C140, docs/spec/room.md#commands): group.set, message.send and conversation.stop.
import { describe, expect, it } from "vitest";
import { RESUME_LINE, createRoomOperations, shownByRoom, type OperationDeps } from "./operations";

const P = "soksak-plugin-agents-clubhouse";

function room(overrides: Partial<OperationDeps> = {}) {
  let group: string | null = "g1";
  const log: string[] = [];
  // The number of owner lines in the record: accept answers the index of the line that it appended.
  let accepted = 0;
  const deps: OperationDeps = {
    group: () => group,
    setGroup: (next) => {
      group = next;
    },
    groupDefined: async (id) => id === "g1" || id === "g2",
    changed: () => void log.push("changed"),
    summon: () => void log.push("summon"),
    accept: (text) => (log.push(`accept ${text}`), (accepted += 1) - 1),
    acceptRoom: (text) => (log.push(`room ${text}`), (accepted += 1) - 1),
    resumable: () => false,
    busy: (value) => void log.push(`busy ${value}`),
    relay: async (_text, _stopped, accepted) => accepted(),
    stopWaits: () => 0,
    followUp: () => void log.push("follow-up"),
    failed: (reason) => void log.push(`failed ${reason}`),
    settled: () => void log.push("settled"),
    mood: () => "",
    ...overrides,
  };
  return { log, group: () => group, commands: createRoomOperations(deps) };
}

describe("group.set (docs/spec/room.md#group)", () => {
  it("assigns a stored group, redraws and summons its members, and changes nothing for the assigned group", async () => {
    const r = room();
    expect(await r.commands[`${P}.group.set`]({ group: "g2" })).toEqual({ group: "g2" });
    expect(r.group()).toBe("g2");
    expect(r.log).toEqual(["changed", "summon"]);
    expect(await r.commands[`${P}.group.set`]({ group: "g2" })).toEqual({ group: "g2" });
    expect(r.log).toEqual(["changed", "summon"]);
  });

  it("refuses a group that the agents plugin does not store and a value that is no group identifier", async () => {
    const r = room();
    await expect(r.commands[`${P}.group.set`]({ group: "g9" })).rejects.toThrow("group g9 is not defined");
    await expect(r.commands[`${P}.group.set`]({ group: "" })).rejects.toThrow('group must be a group identifier, got ""');
    expect(r.group()).toBe("g1");
    expect(r.log).toEqual([]);
  });
});

describe("mode.set (C192, docs/spec/room.md#commands)", () => {
  it("is no command, because the room has one conversation", () => {
    expect(Object.keys(room().commands).some((name) => name.endsWith(".mode.set"))).toBe(false);
  });
});

describe("member.end (C155, docs/spec/room.md#worktrees)", () => {
  it("is no command, because the leader cleans up a member through the conversation", () => {
    expect(Object.keys(room().commands).some((name) => name.endsWith(".member.end"))).toBe(false);
  });
});

describe("members.fold", () => {
  // C230: the member section is a card sidebar section without a fold, so the command is gone.
  it("is no command of the room", () => {
    expect(Object.keys(room().commands)).not.toContain(`${P}.members.fold`);
  });
});

// C224 (docs/spec/room.md#commands): message.send answers once core accepted a submit of the relay, with the entry of the owner line,
// because the host records a command that has no result 10 seconds after it was sent as an error (core docs/spec/endpoint.md), and a
// conversation runs longer; the replies are read from the conversation status.
describe("message.send", () => {
  // A relay that core accepts at once and that never ends by itself; `end` ends it.
  const running = () => {
    const control = { end: (_error?: Error) => {} };
    const relay: OperationDeps["relay"] = (_text, _stopped, accepted) =>
      new Promise<void>((resolve, reject) => {
        accepted();
        control.end = (error) => (error === undefined ? resolve() : reject(error));
      });
    return { control, relay };
  };

  it("accepts the trimmed text and answers with the entry of the owner line once core accepted a submit, while the relay runs (C224)", async () => {
    const { control, relay } = running();
    const r = room({ relay });
    expect(await r.commands[`${P}.message.send`]({ text: "  hello " })).toEqual({ entry: 0 });
    expect(r.log).toEqual(["busy true", "accept hello"]);
    control.end();
    await Promise.resolve();
    await Promise.resolve();
    expect(r.log).toEqual(["busy true", "accept hello", "busy false", "settled"]);
  });

  it("puts the emoji of a chosen mood before the text, and sends the text alone without a mood (C150, docs/spec/room.md#mood)", async () => {
    const r = room();
    expect(await r.commands[`${P}.message.send`]({ text: " hello ", mood: "worried" })).toEqual({ entry: 0 });
    expect(r.log).toEqual(["busy true", "accept \u{1F61F} hello", "busy false", "settled"]);
    expect(await r.commands[`${P}.message.send`]({ text: "hi", mood: "" })).toEqual({ entry: 1 });
    await expect(r.commands[`${P}.message.send`]({ text: "hi", mood: "sleepy" })).rejects.toThrow('mood must be one of glad, fine, worried, upset, thankful, excited or empty, got "sleepy"');
  });

  // C228: the mood is a setting of the room, read at each send; a mood of the params wins over it, and an empty one sends the text alone.
  it("puts the emoji of the mood of the room settings before the text when message.send names no mood (C228)", async () => {
    const r = room({ mood: () => "glad" });
    expect(await r.commands[`${P}.message.send`]({ text: "hi" })).toEqual({ entry: 0 });
    expect(await r.commands[`${P}.message.send`]({ text: "plain", mood: "" })).toEqual({ entry: 1 });
    expect(await r.commands[`${P}.message.send`]({ text: "worry", mood: "worried" })).toEqual({ entry: 2 });
    expect(r.log.filter((line) => line.startsWith("accept"))).toEqual(["accept \u{1F60A} hi", "accept plain", "accept \u{1F61F} worry"]);
  });

  it("relays a message while no member session is open, because each member opens its session at its first turn (C142)", async () => {
    const r = room();
    expect(await r.commands[`${P}.message.send`]({ text: "hello" })).toEqual({ entry: 0 });
  });

  it("refuses an empty text and a send without a group, and takes a send during a relay", async () => {
    const empty = room();
    await expect(empty.commands[`${P}.message.send`]({ text: " " })).rejects.toThrow('text must be a non-empty string, got " "');
    expect(empty.log).toEqual(['failed text must be a non-empty string, got " "']);
    const groupless = room({ group: () => null });
    await expect(groupless.commands[`${P}.message.send`]({ text: "hi" })).rejects.toThrow("no group is assigned");
    expect(groupless.log).toEqual(["failed no group is assigned"]);
    const { control, relay } = running();
    const r = room({ relay });
    expect(await r.commands[`${P}.message.send`]({ text: "one" })).toEqual({ entry: 0 });
    // A send during a relay adds the owner line to the running conversation (docs/spec/room.md#owner-follow-up).
    expect(await r.commands[`${P}.message.send`]({ text: "two" })).toEqual({ entry: 1 });
    expect(r.log).toContain("accept two");
    expect(r.log).toContain("follow-up");
    control.end();
  });

  it("marks each error that it showed, so a binding shows only a refusal that came before message.send (C159)", async () => {
    const r = room();
    const refused = await r.commands[`${P}.message.send`]({ text: " " }).catch((error: unknown) => error);
    expect(shownByRoom(refused)).toBe(true);
    expect(shownByRoom(new Error("command message.send: unknown parameter mood"))).toBe(false);
    expect(shownByRoom("text")).toBe(false);
  });

  it("rejects with the failure of a relay that core accepted nothing of, and reports it", async () => {
    const r = room({ relay: async () => Promise.reject(new Error("member b: turn failed")) });
    await expect(r.commands[`${P}.message.send`]({ text: "hi" })).rejects.toThrow("member b: turn failed");
    expect(r.log).toEqual(["busy true", "accept hi", "busy false", "failed member b: turn failed"]);
  });

  it("reports the failure of a relay after its answer, and ends the relay state (C224)", async () => {
    const { control, relay } = running();
    const r = room({ relay });
    expect(await r.commands[`${P}.message.send`]({ text: "hi" })).toEqual({ entry: 0 });
    control.end(new Error("member b: session s-b ended"));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(r.log).toEqual(["busy true", "accept hi", "busy false", "failed member b: session s-b ended"]);
  });
});

describe("conversation.stop (docs/spec/room.md#conversation)", () => {
  it("refuses a stop without a relay", async () => {
    const r = room();
    await expect(r.commands[`${P}.conversation.stop`]({})).rejects.toThrow("the room is relaying no message");
  });

  it("ends the waits of the kept tokens without a relay and answers that it stopped (docs/spec/room.md#commands)", async () => {
    let stops = 0;
    const r = room({ stopWaits: () => (stops += 1, 2) });
    expect(await r.commands[`${P}.conversation.stop`]({})).toEqual({ stopped: true });
    expect(stops).toBe(1);
  });

  it("tells the running relay to stop, idempotently, and a later send starts unstopped", async () => {
    let finish: () => void = () => {};
    const seen: (() => boolean)[] = [];
    const r = room({
      relay: (_text, stopped, accepted) => {
        seen.push(stopped);
        accepted();
        return new Promise<void>((resolve) => (finish = () => resolve()));
      },
    });
    const first = r.commands[`${P}.message.send`]({ text: "one" });
    expect(seen[0]()).toBe(false);
    expect(await r.commands[`${P}.conversation.stop`]({})).toEqual({ stopped: true });
    expect(await r.commands[`${P}.conversation.stop`]({})).toEqual({ stopped: true });
    expect(seen[0]()).toBe(true);
    finish();
    await first;
    const second = r.commands[`${P}.message.send`]({ text: "two" });
    expect(seen[1]()).toBe(false);
    finish();
    await second;
  });
});

// C235 (docs/spec/room.md#resume): 다시 시작 of the design (board `Room — 컴포넌트`, Button) continues a conversation that the owner
// stopped: conversation.resume appends the room line RESUME_LINE, which reaches the leader with every line that it has not been sent, the
// replies that came after the stop among them, and the relay runs again from that turn by the relay rules.
describe("conversation.resume (C235)", () => {
  it("appends the resume line and relays it, answering its entry once core accepted a submit", async () => {
    const relayed: string[] = [];
    const r = room({ resumable: () => true, relay: async (text, _stopped, accepted) => void (relayed.push(text), accepted()) });
    expect(await r.commands[`${P}.conversation.resume`]({})).toEqual({ entry: 0 });
    expect(r.log).toEqual(["busy true", `room ${RESUME_LINE}`, "busy false", "settled"]);
    expect(relayed).toEqual([RESUME_LINE]);
    expect(RESUME_LINE).toBe("the owner resumed the conversation: go on from where it stopped");
  });

  it("refuses a resume while a message is relayed, without a group and when the last conversation was not stopped", async () => {
    await expect(room({ resumable: () => false }).commands[`${P}.conversation.resume`]({})).rejects.toThrow("the last conversation was not stopped");
    await expect(room({ resumable: () => true, group: () => null }).commands[`${P}.conversation.resume`]({})).rejects.toThrow("no group is assigned");
    let finish: () => void = () => {};
    const r = room({ resumable: () => true, relay: (_text, _stopped, accepted) => (accepted(), new Promise<void>((resolve) => (finish = () => resolve()))) });
    const sent = r.commands[`${P}.message.send`]({ text: "one" });
    await expect(r.commands[`${P}.conversation.resume`]({})).rejects.toThrow("the room relays a message; stop it before a resume");
    finish();
    await sent;
  });

  it("can be stopped as a message is", async () => {
    let seen: (() => boolean) | null = null;
    let finish: () => void = () => {};
    const r = room({ resumable: () => true, relay: (_text, stopped, accepted) => ((seen = stopped), accepted(), new Promise<void>((resolve) => (finish = () => resolve()))) });
    const resumed = r.commands[`${P}.conversation.resume`]({});
    expect(await r.commands[`${P}.conversation.stop`]({})).toEqual({ stopped: true });
    expect(seen!()).toBe(true);
    finish();
    await resumed;
  });
});

// C238 (docs/spec/room.md#commands): a relay that ends without a failure tells the room, which withdraws the error of an earlier failed
// relay from the tab, so the tab is ready again once its cause is gone.
describe("a settled relay (C238)", () => {
  it("tells settled after a relay that ended without a failure, and not after a failed one", async () => {
    const r = room();
    await r.commands[`${P}.message.send`]({ text: "hi" });
    await Promise.resolve();
    expect(r.log.at(-1)).toBe("settled");
    const failing = room({ relay: async () => { throw new Error("member helper: fatal"); } });
    await expect(failing.commands[`${P}.message.send`]({ text: "hi" })).rejects.toThrow("member helper: fatal");
    expect(failing.log).not.toContain("settled");
  });
});

// C252 (docs/spec/room.md#record-file): message.send refuses a text over 100000 Unicode scalar values before the room appends it.
describe("the entry size of message.send (C252)", () => {
  it("refuses a text over the limit and accepts no line", async () => {
    const r = room();
    await expect(r.commands[`${P}.message.send`]({ text: "😀".repeat(100_001) })).rejects.toThrow("message.send: the text holds 100001 Unicode scalar values, over the limit of 100000");
    expect(r.log.some((entry) => entry.startsWith("accept"))).toBe(false);
  });
});
