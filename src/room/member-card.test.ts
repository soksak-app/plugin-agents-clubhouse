// The state of a member row (C205, docs/spec/room.md#header).
import { describe, expect, it } from "vitest";
import { memberRowState } from "./member-card";

describe("memberRowState", () => {
  it("is none without an open session, wait while the program asks, work while an answer is awaited, and idle otherwise", () => {
    expect(memberRowState(false, true, true)).toBe("none");
    expect(memberRowState(true, true, true)).toBe("wait");
    expect(memberRowState(true, true, false)).toBe("work");
    expect(memberRowState(true, false, false)).toBe("idle");
  });
});
