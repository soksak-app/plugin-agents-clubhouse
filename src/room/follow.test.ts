// The follow mode of the conversation (docs/spec/room.md#follow-mode) from the view of the conversation list that core reports with
// ui.scrolled (core docs/spec/plugin-ui.md#messages): the room follows while the last row is visible, and in reading mode the unseen
// count is the number of rows below the visible ones.
import { describe, expect, it } from "vitest";
import { createFollow, type FollowState } from "./follow";

function view() {
  let scrolls = 0;
  const states: FollowState[] = [];
  const follow = createFollow({ scrollToEnd: () => void (scrolls += 1), changed: (state) => void states.push(state) });
  return { follow, states, scrolls: () => scrolls };
}

describe("createFollow", () => {
  it("follows before core reports a view and while the last row is visible", () => {
    const v = view();
    expect(v.follow.state()).toEqual({ following: true, unseen: 0 });
    v.follow.scrolled({ first: 0, visible: 10, length: 10, atEnd: true });
    expect(v.follow.state()).toEqual({ following: true, unseen: 0 });
    expect(v.states).toEqual([]);
  });

  it("reads the rows below the visible ones as unseen in reading mode", () => {
    const v = view();
    v.follow.scrolled({ first: 2, visible: 10, length: 15, atEnd: false });
    expect(v.follow.state()).toEqual({ following: false, unseen: 3 });
    v.follow.scrolled({ first: 2, visible: 10, length: 17, atEnd: false });
    expect(v.states).toEqual([{ following: false, unseen: 3 }, { following: false, unseen: 5 }]);
  });

  it("follows again when the view reaches the end", () => {
    const v = view();
    v.follow.scrolled({ first: 2, visible: 10, length: 15, atEnd: false });
    v.follow.scrolled({ first: 5, visible: 10, length: 15, atEnd: true });
    expect(v.follow.state()).toEqual({ following: true, unseen: 0 });
    expect(v.states.at(-1)).toEqual({ following: true, unseen: 0 });
  });

  it("the pill command asks core to show the end and keeps the reported state until core reports the view", () => {
    const v = view();
    v.follow.scrolled({ first: 2, visible: 10, length: 15, atEnd: false });
    expect(v.follow.bottom()).toEqual({ following: false, unseen: 3 });
    expect(v.scrolls()).toBe(1);
  });
});
