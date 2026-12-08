// @vitest-environment jsdom
// The components of the room view (C205, docs/spec/room.md#header and #conversation-view): the view draws with the component kit of core,
// and its Bubble and MemberRow are drawn from kit parts. The tests draw them with the kit of the pinned plugin API and a recording binder.
import { createUi } from "@soksak/plugin-api/ui";
import { beforeEach, describe, expect, it } from "vitest";
import { ROOM_CSS, createRoomComponents, mentionNodes } from "./components";

const bound: { command: string; params: unknown }[] = [];
const binder = {
  bind(element: Element, command: string, params: unknown) {
    bound.push({ command, params });
    return Promise.resolve(element);
  },
};

function components() {
  const kit = createUi({ root: document, binder, report: (error) => { throw error; } });
  return createRoomComponents(document, kit, (row, member) =>
    void binder.bind(row, "soksak-plugin-agents-clubhouse.member.show", { member }));
}

beforeEach(() => {
  bound.length = 0;
  document.body.replaceChildren();
});

describe("Bubble", () => {
  it("puts the sender outside the bubble, the body inside and the time and the received Chips under it", () => {
    const bubble = components().Bubble({
      side: "member", name: "super-advisor", role: "리더", parts: ["@manager-design 계약 범위예요."], mentions: ["manager-design"],
      meta: ["14:02"], received: ["design", "develop"], receivedLabel: "읽음",
    });
    expect(bubble.className).toBe("ch-bub");
    expect(bubble.querySelector(".ch-who")!.textContent).toBe("super-advisor· 리더");
    expect(bubble.querySelector(".ch-body .ch-at")!.textContent).toBe("@manager-design");
    expect(bubble.querySelector(".ch-body")!.textContent).toBe("@manager-design 계약 범위예요.");
    const chips = [...bubble.querySelectorAll(".ch-meta .set-chip")].map((chip) => chip.textContent);
    expect(chips).toEqual(["읽음 · design", "develop"]);
    expect(bubble.querySelector(".ch-meta")!.textContent).toContain("14:02");
  });

  // C204: the texts of the meta line are joined with a dot, as the report bubble of the design shows `14:09 · 이전 보고 14:05`.
  it("joins the texts of the meta line with a dot before the received Chips", () => {
    const bubble = components().Bubble({
      side: "member", name: "manager-design", role: "진행 보고", parts: ["@방장 행동 순서 확정"], mentions: ["방장"],
      meta: ["14:09", "이전 보고 14:05"], received: [], receivedLabel: "읽음",
    });
    expect(bubble.querySelector(".ch-meta")!.textContent).toBe("14:09 · 이전 보고 14:05");
  });

  it("draws the owner bubble on the right and leaves out an empty meta line", () => {
    const bubble = components().Bubble({ side: "owner", name: "방장", parts: ["시작"], mentions: [], meta: [], received: [], receivedLabel: "읽음" });
    expect(bubble.classList.contains("me")).toBe(true);
    expect(bubble.querySelector(".ch-meta")).toBeNull();
  });
});

describe("MemberRow", () => {
  it("shows the state dot, the name and a kit Badge, and its press shows the terminal of the member", () => {
    const row = components().MemberRow({
      id: "design", name: "manager-design", state: "work", badge: { text: "작업", tone: "acc" }, shown: true, title: "manager-design",
    });
    expect(row.tagName).toBe("BUTTON");
    expect(row.disabled).toBe(false);
    expect(row.querySelector(".ch-dot")!.getAttribute("data-state")).toBe("work");
    expect(row.querySelector(".n")!.textContent).toBe("manager-design");
    const badge = row.querySelector(".set-badge")!;
    expect([badge.textContent, badge.getAttribute("data-tone")]).toEqual(["작업", "acc"]);
    expect(bound).toEqual([{ command: "soksak-plugin-agents-clubhouse.member.show", params: { member: "design" } }]);
  });

  it("is disabled while no tab shows the session of the member", () => {
    const row = components().MemberRow({ id: "git", name: "manager-git", state: "none", badge: null, shown: false, title: "세션 없음" });
    expect(row.disabled).toBe(true);
    expect(row.querySelector(".set-badge")).toBeNull();
  });
});

describe("mentionNodes", () => {
  it("marks the @words that name a member, the longer name first, and leaves other @words and e-mail addresses plain", () => {
    const nodes = mentionNodes(document, "@lead-2 and @lead, not @nobody or a@lead", ["lead", "lead-2"]);
    const marked = nodes.filter((node) => (node as HTMLElement).className === "ch-at").map((node) => node.textContent);
    expect(marked).toEqual(["@lead-2", "@lead"]);
    expect(nodes.map((node) => node.textContent).join("")).toBe("@lead-2 and @lead, not @nobody or a@lead");
  });
});

describe("ROOM_CSS", () => {
  it("draws with the theme tokens of core only", () => {
    const colors = ROOM_CSS.match(/#[0-9a-f]{3,8}\b|rgba?\(/giu) ?? [];
    expect(colors).toEqual([]);
  });
});
