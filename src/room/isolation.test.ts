import { describe, expect, it } from "vitest";
import { isolatedProgram } from "./isolation";

describe("isolatedProgram", () => {
  it("isolates claude by its base name, and no other program", () => {
    expect(isolatedProgram("claude")).toBe(true);
    expect(isolatedProgram("/usr/local/bin/claude")).toBe(true);
    expect(isolatedProgram("codex")).toBe(false);
    expect(isolatedProgram("othercli")).toBe(false);
  });
});
