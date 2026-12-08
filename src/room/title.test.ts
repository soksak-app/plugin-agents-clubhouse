import { describe, expect, it } from "vitest";
import { groupCardName, roomTitle } from "./title";

// C149: the tab of a room is the room itself: the plugin name and the name of its assigned group, so two rooms are told apart, and the
// plugin name without a group; core shows its default title only when the room reports none (docs/spec/room.md#header).
describe("roomTitle", () => {
  it("is the plugin name and the name of the assigned group", () => {
    expect(roomTitle("game team", "에이전트 클럽하우스")).toBe("에이전트 클럽하우스 · game team");
  });

  it("is the plugin name without an assigned group", () => {
    expect(roomTitle(null, "에이전트 클럽하우스")).toBe("에이전트 클럽하우스");
  });

  it("ends a title longer than 256 characters with an ellipsis at 256 characters", () => {
    const title = roomTitle("g".repeat(300), "room");
    expect([...title].length).toBe(256);
    expect(title.endsWith("…")).toBe(true);
  });

  it("removes control characters from the group name", () => {
    expect(roomTitle("a\u0007b\nc", "room")).toBe("room · abc");
  });
});

// C245 (A2): the group card of the room carries the name of its assigned group, as the group header of the room design v19 draws it
// (`.ghead` `moai`); core takes 1 to 40 characters after the white space at both ends is removed (core docs/spec/groups.md, core.group.rename).
describe("groupCardName", () => {
  it("is the name of the assigned group without the white space at both ends", () => {
    expect(groupCardName("  moai ")).toBe("moai");
  });

  it("is Room without an assigned group, or for a name that holds nothing after control characters and white space are removed", () => {
    expect(groupCardName(null)).toBe("Room");
    expect(groupCardName(" \u0007 ")).toBe("Room");
  });

  it("removes control characters and ends a name longer than 40 characters with an ellipsis at 40 characters", () => {
    expect(groupCardName("a\u0007b\nc")).toBe("abc");
    const name = groupCardName("가".repeat(50));
    expect([...name]).toHaveLength(40);
    expect(name.endsWith("…")).toBe(true);
  });
});
