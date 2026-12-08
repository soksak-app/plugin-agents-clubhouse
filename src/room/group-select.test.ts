// @vitest-environment jsdom
// The group select of the room head (C140, C167, docs/spec/room.md#header).
import { describe, expect, it } from "vitest";
import { createGroupSelect, fillGroupSelect } from "./group-select";

describe("fillGroupSelect", () => {
  it("lists the groups by identifier with their names, selects the assigned group and shows the placeholder without one (C140)", () => {
    const select = document.createElement("select");
    const groups = { g2: { name: "Two", members: [], leader: null }, g1: { name: "One", members: ["a"], leader: "a" } };
    fillGroupSelect(select, groups, null, "그룹 선택", "");
    expect([...select.options].map((option) => [option.value, option.textContent, option.disabled])).toEqual([["", "그룹 선택", true], ["g1", "One", false], ["g2", "Two", false]]);
    expect(select.value).toBe("");
    fillGroupSelect(select, groups, "g2", "그룹 선택", "");
    expect(select.value).toBe("g2");
    expect(select.title).toBe("Two");
  });

  it("states in the one disabled entry that the project has no group and that the agents sidebar creates one (C167)", () => {
    const select = document.createElement("select");
    fillGroupSelect(select, {}, null, "그룹 선택", "그룹이 없습니다. 에이전트 사이드바에서 그룹을 추가하세요.");
    expect([...select.options].map((option) => [option.value, option.textContent, option.disabled])).toEqual([["", "그룹이 없습니다. 에이전트 사이드바에서 그룹을 추가하세요.", true]]);
    expect(select.value).toBe("");
  });
});

// C231 (docs/spec/room.md#header): the head shows the name of the group in a text that ends with an ellipsis when it does not fit, and
// the select lies over it, so the name gives way at a narrow width; a select cuts its text without an ellipsis in WebKit.
describe("createGroupSelect", () => {
  it("shows the name of the selected group in the name text under the select and follows each fill and each choice", () => {
    const { box, select, name } = createGroupSelect(document);
    expect(box.className).toBe("ch-group-box");
    expect(name.className).toBe("ch-group-name");
    expect(select.className).toBe("ch-group");
    expect([...box.children]).toEqual([name, select]);
    expect(name.getAttribute("aria-hidden")).toBe("true");
    const groups = { g1: { name: "proof-room-011918" }, g2: { name: "Two" } };
    fillGroupSelect(select, groups, null, "그룹 선택", "");
    expect(name.textContent).toBe("그룹 선택");
    fillGroupSelect(select, groups, "g1", "그룹 선택", "");
    expect(name.textContent).toBe("proof-room-011918");
    select.value = "g2";
    select.dispatchEvent(new Event("change"));
    expect(name.textContent).toBe("Two");
  });
});
