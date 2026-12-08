// The work reports and the path claims of the members (docs/spec/room.md#work-reports): a report, a claim and a release of an open turn are
// record lines of the member, which the other members read in their next turn lines; only an owner follow-up is injected into a working
// session (docs/spec/room.md#owner-follow-up). Overlapping claims of two members are refused with the holder, and the claims of a turn end
// with the turn. The submit queue sends the next line of a session only after core answered the previous one.
import { describe, expect, it } from "vitest";
import { createAnswerChannel } from "./answer";
import { createRoomRecord } from "./room-record";
import { createSubmitQueue } from "./submit-queue";
import { OWNER_INJECT_TEXT, createWorkReports } from "./work-reports";

type State = "idle" | "working" | "blocked";
const MEMBERS = [{ id: "a", name: "Alpha", session: "s-a" }, { id: "b", name: "Beta", session: "s-b" }, { id: "c", name: "Gamma", session: "s-c" }];
const nameOf = (speaker: string): string => MEMBERS.find((m) => m.id === speaker)?.name ?? speaker;

// The input of each session as core.sessions lists it (core F1972): a session of the mock core declares sendNow when `sendNow` names it.
const inputOf = (session: string, sendNow: string[]) => (sendNow.includes(session) ? { steer: "\r", sendNow: "\x18\x13" } : { steer: "\r" });

function room(states: Record<string, State>, sendNow: string[] = []) {
  const submitted: { session: string; text: string }[] = [];
  // The command of each send, in order.
  const sent: string[] = [];
  let value = () => Object.entries(states).map(([session, state]) => ({ session, program: { state }, input: inputOf(session, sendNow) }));
  const commands = {
    execute: async (name: string, params: Record<string, unknown>) => {
      if (name !== "core.session.send" && name !== "core.session.sendnow") throw new Error(`unexpected command ${name}`);
      sent.push(name);
      submitted.push({ session: params.session as string, text: params.text as string });
      return {};
    },
  };
  const reports: string[] = [];
  const record = createRoomRecord([], {}, nameOf, () => {});
  let next = 0;
  let work: ReturnType<typeof createWorkReports> | null = null;
  const answers = createAnswerChannel({
    newTurn: () => `t-${++next}`,
    delivered: (session, count) => record.markDelivered(session, count),
    restoredAnswer: () => {},
    changed: () => {},
    closed: (token) => work?.closed(token),
  });
  const lines = createSubmitQueue({ commands });
  // The member key of each member is `key-<id>` (C221).
  const memberOf = (key: unknown): string => {
    const member = MEMBERS.find((one) => `key-${one.id}` === key);
    if (member === undefined) throw new Error(`key ${String(key)} is not a member key of this room`);
    return member.id;
  };
  work = createWorkReports({ memberOf, lines, sessions: () => value(), report: (where, text) => void reports.push(`${where}: ${text}`) }, record, () => MEMBERS);
  const set = (session: string, state: State) => {
    states = { ...states, [session]: state };
    value = () => Object.entries(states).map(([s, st]) => ({ session: s, program: { state: st }, input: inputOf(s, sendNow) }));
    work!.inject();
  };
  return { record, answers, work, submitted, sent, reports, set };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("work reports (C221)", () => {
  it("refuses a report with a key that names no member, and records a report under the member of its key", () => {
    const r = room({ "s-a": "working" });
    expect(() => r.work.reportCommand({ key: "t-9", text: "x" })).toThrow("key t-9 is not a member key of this room");
    expect(() => r.work.reportCommand({ turn: "t-1", text: "x" })).toThrow("key undefined is not a member key of this room");
    expect(r.work.reportCommand({ key: "key-b", text: "half done" })).toEqual({ member: "b" });
    expect(r.record.lines.at(-1)).toMatchObject({ speaker: "b", text: "(report) half done" });
  });
});

describe("path claims", () => {
  it("refuses an overlapping claim of another member with the holder, and accepts it after the release", () => {
    const r = room({ "s-a": "working", "s-b": "working" });
    expect(r.work.claim({ key: "key-a", paths: ["src/server"] })).toEqual({ member: "a", paths: ["src/server"] });
    expect(() => r.work.claim({ key: "key-b", paths: ["src/server/api.ts"] })).toThrow("paths src/server/api.ts are claimed by a");
    expect(() => r.work.release({ key: "key-b", paths: ["src/server"] })).toThrow("path src/server is not claimed by b");
    r.work.release({ key: "key-a", paths: ["src/server"] });
    expect(r.work.claim({ key: "key-b", paths: ["src/server/api.ts"] }).paths).toEqual(["src/server/api.ts"]);
    expect(r.record.lines.map((line) => line.text)).toEqual(["(claim) src/server", "(release) src/server", "(claim) src/server/api.ts"]);
  });

  it("releases the claims of a member when its turn closes", () => {
    const r = room({ "s-a": "working" });
    const a = r.answers.open("s-a", "a", 0);
    r.work.claim({ key: "key-a", paths: ["web/app.ts"] });
    r.answers.deliver({ turn: a.turn, text: "done", status: "settled", index: "done" });
    expect(r.work.claims()).toEqual([]);
    expect(r.record.lines.at(-1)).toMatchObject({ speaker: "a", text: "(release) web/app.ts" });
  });
});

describe("the submit queue", () => {
  it("builds the next line of a session only after core answered the previous submit", async () => {
    const order: string[] = [];
    let answer: () => void = () => {};
    const queue = createSubmitQueue({
      commands: {
        execute: (_name, params) => {
          order.push(`submit ${params.text}`);
          return new Promise((resolve) => (answer = () => resolve({})));
        },
      },
    });
    const first = queue.submit("s-a", () => (order.push("build 1"), { text: "1", accepted: () => order.push("accepted 1") }));
    const second = queue.submit("s-a", () => (order.push("build 2"), { text: "2", accepted: () => order.push("accepted 2") }));
    await flush();
    expect(order).toEqual(["build 1", "submit 1"]);
    answer();
    await flush();
    answer();
    await Promise.all([first, second]);
    expect(order).toEqual(["build 1", "submit 1", "accepted 1", "build 2", "submit 2", "accepted 2"]);
  });
});

describe("the paths of a report (docs/spec/room.md#work-reports)", () => {
  it("refuses a report that names paths the reporter has not claimed in its open turn, and accepts claimed paths", () => {
    const r = room({ "s-a": "working", "s-b": "working" });
    const earlier = r.answers.open("s-a", "a", 0);
    r.work.claim({ key: "key-a", paths: ["src"] });
    r.answers.deliver({ turn: earlier.turn, text: "done", status: "continue", index: "done" });
    expect(() => r.work.reportCommand({ key: "key-a", text: "changed", paths: ["src/ws.js", "package.json"] })).toThrow(
      "paths src/ws.js, package.json are not claimed by a",
    );
    r.work.claim({ key: "key-a", paths: ["src"] });
    expect(() => r.work.reportCommand({ key: "key-a", text: "changed", paths: ["package.json"] })).toThrow("paths package.json are not claimed by a");
    expect(r.work.reportCommand({ key: "key-a", text: "changed", paths: ["src/ws.js"] })).toEqual({ member: "a" });
    expect(r.record.lines.at(-1)).toMatchObject({ speaker: "a", text: "(report) changed [src/ws.js]" });
  });
});

describe("an owner line during a relay (docs/spec/room.md#owner-follow-up)", () => {
  it("is injected into a working session framed as an owner instruction, once", async () => {
    const r = room({ "s-a": "working", "s-b": "idle", "s-c": "blocked" });
    for (const m of MEMBERS) r.record.markSent(m.session, 0);
    r.record.append("owner", "also add a README");
    r.work.followUp();
    await flush();
    r.work.inject();
    await flush();
    expect(r.submitted).toEqual([{ session: "s-a", text: `${OWNER_INJECT_TEXT} | [@owner] also add a README` }]);
    expect(OWNER_INJECT_TEXT).toBe("[@clubhouse] 방장의 새 지시야. 하던 작업에 반영하고 다음 답에서 답해.");
  });

  it("reaches a blocked session when core.sessions shows it working again", async () => {
    const r = room({ "s-a": "idle", "s-b": "blocked", "s-c": "idle" });
    r.record.append("owner", "also add a README");
    r.work.followUp();
    await flush();
    expect(r.submitted).toEqual([]);
    r.set("s-b", "working");
    await flush();
    expect(r.submitted.map((entry) => entry.session)).toEqual(["s-b"]);
  });

  it("is sent with core.session.sendnow to a session that declares sendNow, and with core.session.send to one that declares none", async () => {
    const r = room({ "s-a": "working", "s-b": "working", "s-c": "idle" }, ["s-a"]);
    r.record.append("owner", "stop and use port 4000");
    r.work.followUp();
    await flush();
    expect(r.submitted.map((entry) => entry.session)).toEqual(["s-a", "s-b"]);
    expect(r.sent).toEqual(["core.session.sendnow", "core.session.send"]);
    expect(r.reports).toEqual([]);
  });

  it("injects no owner line that is no follow-up, such as the message that started the relay", async () => {
    const r = room({ "s-a": "working", "s-b": "working", "s-c": "working" });
    r.record.append("owner", "build it");
    r.work.inject();
    await flush();
    expect(r.submitted).toEqual([]);
  });
});

describe("conversation first (docs/spec/room.md#conversation-first)", () => {
  it("submits no report, claim or release to any session, working, idle or blocked", async () => {
    const r = room({ "s-a": "working", "s-b": "working", "s-c": "blocked" });
    r.record.append("owner", "build it");
    for (const m of MEMBERS) r.record.markSent(m.session, 1);
    r.work.claim({ key: "key-a", paths: ["src/api.ts"] });
    r.work.reportCommand({ key: "key-a", text: "I change src/api.ts", paths: ["src/api.ts"] });
    r.work.release({ key: "key-a", paths: ["src/api.ts"] });
    r.set("s-c", "working");
    await flush();
    expect(r.submitted).toEqual([]);
    expect(r.record.lines).toHaveLength(4);
  });
});


// The declared commands take the member key, because core checks the params of a command against its declared schema (C221).
describe("the declared work commands (C221)", () => {
  it("declare key and no turn in report, claim and release", async () => {
    const manifest = (await import("../../plugin.json")).default as { exposes: { commands: { name: string; params: { properties: object; required: string[] }; result: { required: string[] } }[] } };
    for (const name of ["report", "claim", "release"]) {
      const command = manifest.exposes.commands.find((one) => one.name === `soksak-plugin-agents-clubhouse.${name}`)!;
      expect(Object.keys(command.params.properties), name).toContain("key");
      expect(Object.keys(command.params.properties), name).not.toContain("turn");
      expect(command.params.required, name).toContain("key");
      expect(command.result.required, name).toContain("member");
    }
  });
});
