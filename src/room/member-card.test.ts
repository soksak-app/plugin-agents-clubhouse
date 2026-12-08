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
    finished: new Set(["fin", "dev"]),
    shown: (id: string) => id === "dev",
  };
  it("gives each member its state, its Badge, whether a tab shows it and its title, in the order of the group", () => {
    const members = [
      { id: "harness", name: "harness", leader: true },
      { id: "dev", name: "dev", leader: false },
      { id: "qa", name: "qa", leader: false },
      { id: "ops", name: "ops", leader: false },
      { id: "doc", name: "doc", leader: false },
      { id: "fin", name: "fin", leader: false },
    ];
    expect(memberRows(members, facts, "ko")).toEqual([
      { id: "harness", name: "harness", state: "none", badge: { text: "리더", tone: "neutral" }, shown: false, title: "harness · 세션 없음" },
      { id: "dev", name: "dev", state: "work", badge: { text: "2/4", tone: "acc" }, shown: true, title: "dev · 작업" },
      { id: "qa", name: "qa", state: "wait", badge: { text: "확인 필요", tone: "warn" }, shown: false, title: "qa · 확인 필요" },
      { id: "ops", name: "ops", state: "idle", badge: { text: "실패", tone: "err", title: "the home /h has no login" }, shown: false, title: "ops · the home /h has no login" },
      { id: "doc", name: "doc", state: "idle", badge: null, shown: false, title: "doc · 대기" },
      { id: "fin", name: "fin", state: "idle", badge: { text: "끝", tone: "ok" }, shown: false, title: "fin · 끝" },
    ]);
  });
});

// C239: the five member states of the Badge sample `Badge · 상태` of the room design v19 (Components.dc.html): 작업 acc, 확인 필요 warn,
// 대기 neutral, 끝 ok, 실패 err. An idle row draws no Badge, as the rows of the board `Room — 탭으로` (Main.dc.html) show; an idle member
// whose last report reached its total is 끝, and a member that failed its check is 실패.
describe("memberRows states (C239)", () => {
  const base = { open: () => true, waited: new Set<string>(), asking: new Set<string>(), problemOf: () => null, progress: new Map<string, string>(), finished: new Set<string>(), shown: () => false };
  it("names 끝 only for an idle member whose last report reached its total, and keeps work over it", () => {
    const members = [{ id: "a", name: "a", leader: false }, { id: "b", name: "b", leader: false }];
    const rows = memberRows(members, { ...base, waited: new Set(["b"]), finished: new Set(["a", "b"]), progress: new Map([["b", "3/3"]]) }, "en");
    expect(rows.map((row) => row.badge)).toEqual([{ text: "done", tone: "ok" }, { text: "3/3", tone: "acc" }]);
    expect(rows[0]!.title).toBe("a · done");
  });
  it("names a failed check 실패 in Korean and failed in English", () => {
    const rows = memberRows([{ id: "a", name: "a", leader: false }], { ...base, problemOf: () => "no login" }, "en");
    expect(rows[0]!.badge).toEqual({ text: "failed", tone: "err", title: "no login" });
  });
});
