import { describe, expect, it } from "vitest";
import { richBlocks } from "./rich-text";

describe("the RichText blocks of a message (C266)", () => {
  it("make a paragraph of each group of lines and an item of each `- ` line", () => {
    expect(richBlocks("first\nsecond\n\n- one\n- two", [])).toEqual([
      { block: "paragraph", runs: [{ text: "first\nsecond" }] },
      { block: "item", runs: [{ text: "one" }] },
      { block: "item", runs: [{ text: "two" }] },
    ]);
  });

  it("keep a fenced block as one code block, without mentions", () => {
    expect(richBlocks("run\n```\n@kim ls\n```", ["kim"])).toEqual([
      { block: "paragraph", runs: [{ text: "run" }] },
      { block: "code", runs: [{ text: "@kim ls" }] },
    ]);
  });

  it("mark a member mention and an inline code span as runs", () => {
    expect(richBlocks("@Kim님 see `x @kim` and @nobody", ["kim"])).toEqual([
      { block: "paragraph", runs: [{ text: "@Kim님", mention: true }, { text: " see " }, { text: "x @kim", code: true }, { text: " and @nobody" }] },
    ]);
  });

  it("leave a quote line without mentions", () => {
    expect(richBlocks("> @kim said", ["kim"])).toEqual([{ block: "paragraph", runs: [{ text: "> @kim said" }] }]);
  });
});
