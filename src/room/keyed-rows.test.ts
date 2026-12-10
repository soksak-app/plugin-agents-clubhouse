// @vitest-environment jsdom
// The rows of the conversation view by key (C250, docs/spec/room.md#conversation-view): a draw builds only the rows whose key changed
// and keeps the element of every other row, so a new line of a long conversation builds one row and not the whole view.
import { describe, expect, it } from "vitest";
import { createKeyedRows } from "./keyed-rows";

const row = (key: string, text = key) => ({
  key,
  build: () => {
    const element = document.createElement("div");
    element.textContent = text;
    return element;
  },
});

describe("keyed rows (C250)", () => {
  it("builds each row once and keeps the elements of the rows whose key stays", () => {
    const box = document.createElement("div");
    const rows = createKeyedRows();
    expect(rows.draw(box, [row("a"), row("b"), row("c")])).toBe(3);
    const before = [...box.children];
    expect(rows.draw(box, [row("a"), row("b"), row("c"), row("d")])).toBe(1);
    expect([...box.children].slice(0, 3)).toEqual(before);
    expect([...box.children].map((one) => one.textContent)).toEqual(["a", "b", "c", "d"]);
    expect(rows.built()).toBe(4);
  });

  it("builds a row whose key changed, keeps the order and removes the rows that left", () => {
    const box = document.createElement("div");
    const rows = createKeyedRows();
    rows.draw(box, [row("a"), row("b"), row("c")]);
    const [a, , c] = [...box.children];
    expect(rows.draw(box, [row("a"), row("b2"), row("c")])).toBe(1);
    expect([...box.children].map((one) => one.textContent)).toEqual(["a", "b2", "c"]);
    expect(box.children[0]).toBe(a);
    expect(box.children[2]).toBe(c);
    expect(rows.draw(box, [row("c"), row("a")])).toBe(0);
    expect([...box.children]).toEqual([c, a]);
  });

  it("builds a second row of the same key, so one element never stands twice", () => {
    const box = document.createElement("div");
    const rows = createKeyedRows();
    expect(rows.draw(box, [row("x"), row("x")])).toBe(2);
    expect(box.children.length).toBe(2);
    expect(rows.draw(box, [row("x"), row("x")])).toBe(0);
  });
});
