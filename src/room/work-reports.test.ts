// The work reports and the path claims of the members (docs/spec/room.md#work-reports): a report, a claim and a release are record lines
// of the member, which the other members read in their next lines. Overlapping claims of two members are refused with the holder, and the
// claims of a member end with its turn (docs/spec/room.md#replies). The submit queue sends the next line of a session only after core
// answered the previous one.
import { describe, expect, it } from "vitest";
import { createRoomRecord } from "./room-record";
import { createSubmitQueue } from "./submit-queue";
import { OWNER_INJECT_TEXT, createWorkReports } from "./work-reports";

const MEMBERS = [{ id: "a", name: "Alpha", session: "s-a" }, { id: "b", name: "Beta", session: "s-b" }, { id: "c", name: "Gamma", session: "s-c" }];
const nameOf = (speaker: string): string => MEMBERS.find((m) => m.id === speaker)?.name ?? speaker;

function room() {
  const record = createRoomRecord([], {}, nameOf, () => {});
  // The member key of each member is `key-<id>` (C221).
  const memberOf = (key: unknown): string => {
    const member = MEMBERS.find((one) => `key-${one.id}` === key);
    if (member === undefined) throw new Error(`key ${String(key)} is not a member key of this room`);
    return member.id;
  };
  return { record, work: createWorkReports({ memberOf }, record) };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("work reports (C221)", () => {
  it("refuses a report with a key that names no member, and records a report under the member of its key", () => {
    const r = room();
    expect(() => r.work.reportCommand({ key: "t-9", text: "x" })).toThrow("key t-9 is not a member key of this room");
    expect(() => r.work.reportCommand({ turn: "t-1", text: "x" })).toThrow("key undefined is not a member key of this room");
    expect(r.work.reportCommand({ key: "key-b", text: "half done" })).toEqual({ member: "b" });
    expect(r.record.lines.at(-1)).toMatchObject({ speaker: "b", text: "(report) half done" });
  });

  // C204 (docs/spec/room.md#work-reports): a report takes its progress as done and total, which the record line carries.
  it("records the progress done/total of a report and refuses a progress that is not 0 <= done <= total with total >= 1", () => {
    const r = room();
    expect(r.work.reportCommand({ key: "key-a", text: "order done, next damage", done: 2, total: 4 })).toEqual({ member: "a" });
    expect(r.record.lines.at(-1)).toMatchObject({ speaker: "a", text: "(report 2/4) order done, next damage" });
    for (const progress of [{ done: 2 }, { total: 4 }, { done: 5, total: 4 }, { done: -1, total: 4 }, { done: 0, total: 0 }, { done: 1.5, total: 4 }]) {
      expect(() => r.work.reportCommand({ key: "key-a", text: "x", ...progress })).toThrow(
        `done and total must be integers with 0 <= done <= total and total >= 1, got ${JSON.stringify(progress.done)} and ${JSON.stringify(progress.total)}`,
      );
    }
  });
});

describe("path claims", () => {
  it("refuses an overlapping claim of another member with the holder, and accepts it after the release", () => {
    const r = room();
    expect(r.work.claim({ key: "key-a", paths: ["src/server"] })).toEqual({ member: "a", paths: ["src/server"] });
    expect(() => r.work.claim({ key: "key-b", paths: ["src/server/api.ts"] })).toThrow("paths src/server/api.ts are claimed by a");
    expect(() => r.work.release({ key: "key-b", paths: ["src/server"] })).toThrow("path src/server is not claimed by b");
    r.work.release({ key: "key-a", paths: ["src/server"] });
    expect(r.work.claim({ key: "key-b", paths: ["src/server/api.ts"] }).paths).toEqual(["src/server/api.ts"]);
    expect(r.record.lines.map((line) => line.text)).toEqual(["(claim) src/server", "(release) src/server", "(claim) src/server/api.ts"]);
  });

  it("releases the claims of a member when its turn ends", () => {
    const r = room();
    r.work.claim({ key: "key-a", paths: ["web/app.ts"] });
    r.work.claim({ key: "key-b", paths: ["web/b.ts"] });
    r.work.ended("a");
    expect(r.work.claims()).toEqual([{ path: "web/b.ts", member: "b" }]);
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
    const r = room();
    r.work.claim({ key: "key-a", paths: ["src"] });
    r.work.ended("a");
    expect(() => r.work.reportCommand({ key: "key-a", text: "changed", paths: ["src/ws.js", "package.json"] })).toThrow(
      "paths src/ws.js, package.json are not claimed by a",
    );
    r.work.claim({ key: "key-a", paths: ["src"] });
    expect(() => r.work.reportCommand({ key: "key-a", text: "changed", paths: ["package.json"] })).toThrow("paths package.json are not claimed by a");
    expect(r.work.reportCommand({ key: "key-a", text: "changed", paths: ["src/ws.js"] })).toEqual({ member: "a" });
    expect(r.record.lines.at(-1)).toMatchObject({ speaker: "a", text: "(report) changed [src/ws.js]" });
  });
});

describe("the preface of an owner line in a turn (docs/spec/room.md#owner-follow-up)", () => {
  it("frames the line as an owner instruction", () => {
    expect(OWNER_INJECT_TEXT).toBe("[@clubhouse] 방장의 새 지시야. 하던 작업에 반영하고 다음 답에서 답해.");
  });
});

describe("conversation first (docs/spec/room.md#conversation-first)", () => {
  it("submits no report, claim or release to any session: each is a record line", () => {
    const r = room();
    r.record.append("owner", "build it");
    r.work.claim({ key: "key-a", paths: ["src/api.ts"] });
    r.work.reportCommand({ key: "key-a", text: "I change src/api.ts", paths: ["src/api.ts"] });
    r.work.release({ key: "key-a", paths: ["src/api.ts"] });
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

// C252 (docs/spec/room.md#record-file): a report, a claim and a release whose entry would hold more than 100000 Unicode scalar values are
// refused before the room appends anything.
describe("the entry size of the work commands (C252)", () => {
  it("refuses a report, a claim and a release over the limit with the command and the count", () => {
    const r = room();
    expect(() => r.work.reportCommand({ key: "key-a", text: "x".repeat(100_000) })).toThrow("report: the text holds 100009 Unicode scalar values, over the limit of 100000");
    expect(() => r.work.claim({ key: "key-a", paths: ["p".repeat(100_000)] })).toThrow("claim: the text holds 100008 Unicode scalar values, over the limit of 100000");
    expect(r.record.lines).toEqual([]);
  });
});
