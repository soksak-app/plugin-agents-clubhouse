// The state of a member row (C205, docs/spec/room.md#header).
import { describe, expect, it } from "vitest";
import { memberRowState, memberRows } from "./member-card";

describe("memberRowState", () => {
  it("is none without an open session, wait while the program asks, work while an answer is awaited, and idle otherwise", () => {
    expect(memberRowState(false, true, true)).toBe("none");
    expect(memberRowState(true, true, true)).toBe("wait");
    expect(memberRowState(true, true, false)).toBe("work");
    expect(memberRowState(true, false, false)).toBe("idle");
  });
});

// C230: the room publishes these rows in the status members, which the member section of the room card draws.
describe("memberRows", () => {
  const facts = {
    open: (id: string) => id !== "harness",
    waited: new Set(["dev", "qa"]),
    asking: new Set(["qa"]),
    problemOf: (id: string) => (id === "ops" ? "the home /h has no login" : null),
    progress: new Map([["dev", "2/4"]]),
    shown: (id: string) => id === "dev",
  };
  it("gives each member its state, its Badge, whether a tab shows it and its title, in the order of the group", () => {
    const members = [
      { id: "harness", name: "harness", leader: true },
      { id: "dev", name: "dev", leader: false },
      { id: "qa", name: "qa", leader: false },
      { id: "ops", name: "ops", leader: false },
      { id: "doc", name: "doc", leader: false },
    ];
    expect(memberRows(members, facts, "ko")).toEqual([
      { id: "harness", name: "harness", state: "none", badge: { text: "리더", tone: "neutral" }, shown: false, title: "harness · 세션 없음" },
      { id: "dev", name: "dev", state: "work", badge: { text: "2/4", tone: "acc" }, shown: true, title: "dev · 작업" },
      { id: "qa", name: "qa", state: "wait", badge: { text: "확인 필요", tone: "warn" }, shown: false, title: "qa · 확인 필요" },
      { id: "ops", name: "ops", state: "idle", badge: { text: "문제", tone: "err", title: "the home /h has no login" }, shown: false, title: "ops · the home /h has no login" },
      { id: "doc", name: "doc", state: "idle", badge: null, shown: false, title: "doc · 대기" },
    ]);
  });
});
