// The size of a session that the room opens (docs/spec/room.md#restart): the measured size of the room card. A card that is not laid
// out yet, or a hidden room, measures zero; the size resolves at the first resize event that gives a positive size.
import { describe, expect, it } from "vitest";
import { appliedSize, measuredCardSize } from "./card-size";

function card(initial: { width: number; height: number; scale: number }) {
  const target = new EventTarget();
  let size = initial;
  return {
    view: {
      size: () => size,
      onResize: (listener: () => void) => {
        target.addEventListener("resize", listener);
        return () => target.removeEventListener("resize", listener);
      },
    },
    resize(next: typeof initial) {
      size = next;
      target.dispatchEvent(new Event("resize"));
    },
    listeners: () => target,
  };
}

describe("measuredCardSize", () => {
  it("resolves at once with a positive size", async () => {
    const c = card({ width: 400, height: 300, scale: 2 });
    await expect(measuredCardSize(c.view)).resolves.toEqual({ width: 400, height: 300, scale: 2 });
  });

  it("waits for the resize event that gives a positive size, so no session opens with a zero size", async () => {
    const c = card({ width: 0, height: 0, scale: 2 });
    let resolved: unknown = null;
    const pending = measuredCardSize(c.view).then((value) => (resolved = value));
    c.resize({ width: 300, height: 0, scale: 2 });
    await Promise.resolve();
    expect(resolved).toBeNull();
    c.resize({ width: 300, height: 200, scale: 2 });
    await pending;
    expect(resolved).toEqual({ width: 300, height: 200, scale: 2 });
  });
});

// core.surfaces is an array of entries {surface, applied: {x, y, w, h}} in window points on every host (core docs/spec/exposure.md).
describe("appliedSize", () => {
  it("reads the applied frame of the entry of the surface", () => {
    const value = [
      { surface: "tab-1", applied: { x: 0, y: 0, w: 300, h: 200 } },
      { surface: "tab-2", applied: { x: 10, y: 20, w: 640, h: 480 } },
    ];
    expect(appliedSize(value, "tab-2", 2)).toEqual({ width: 640, height: 480, scale: 2 });
  });

  it("measures zero for a surface without an entry or without an applied frame", () => {
    expect(appliedSize([{ id: "tab-1", applied: { w: 1, h: 1 } }], "tab-1", 1)).toEqual({ width: 0, height: 0, scale: 1 });
    expect(appliedSize([{ surface: "tab-1", applied: null }], "tab-1", 1)).toEqual({ width: 0, height: 0, scale: 1 });
    expect(appliedSize(null, "tab-1", 1)).toEqual({ width: 0, height: 0, scale: 1 });
  });
});
