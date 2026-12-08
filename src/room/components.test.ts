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

// The declarations of the rule of a selector in a stylesheet text, by property; null when the text has no such rule. A rule inside an
// at-rule block is read from the text of that block.
function declarations(css: string, selector: string): Record<string, string> | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const found = new RegExp(`(?:^|[\\n{}])${escaped}\\{([^{}]*)\\}`, "u").exec(css);
  if (found === null) return null;
  return Object.fromEntries(found[1].split(";").filter((part) => part.includes(":")).map((part) => {
    const at = part.indexOf(":");
    return [part.slice(0, at).trim(), part.slice(at + 1).trim()];
  }));
}

// The text of the block of an at-rule, such as a container query, or null.
function block(css: string, prelude: string): string | null {
  const start = css.indexOf(`${prelude}{`);
  if (start < 0) return null;
  let depth = 0;
  for (let at = start + prelude.length; at < css.length; at += 1) {
    if (css[at] === "{") depth += 1;
    if (css[at] === "}") depth -= 1;
    if (depth === 0) return css.slice(start + prelude.length + 1, at);
  }
  return null;
}

// C231 (docs/spec/room.md#header): at any width of the room the summary Badges and the stop button show whole and the group name gives
// way with an ellipsis. The first form let the summary shrink and hide its overflow and cut the name of the select, so a room of 168
// points showed `proc` and `1명…` (proof rd1, capture rd1-working.png).
describe("the room head at a narrow width (C231)", () => {
  it("makes the conversation column the container room, whose width the head follows", () => {
    expect(declarations(ROOM_CSS, ".ch-talk")).toMatchObject({ "container": "room/inline-size" });
  });

  it("wraps the head, keeps the summary and the stop button at their own width and lets the name give way down to 48 points", () => {
    expect(declarations(ROOM_CSS, ".ch-head")).toMatchObject({ "flex-wrap": "wrap", "row-gap": "6px" });
    expect(declarations(ROOM_CSS, ".ch-group-box")).toMatchObject({ "flex": "1 1 48px", "min-width": "48px", "max-width": "max-content" });
    expect(declarations(ROOM_CSS, ".ch-group-name")).toMatchObject({ "overflow": "hidden", "text-overflow": "ellipsis", "white-space": "nowrap", "max-width": "220px" });
    const summary = declarations(ROOM_CSS, ".ch-sum");
    expect(summary).toMatchObject({ "flex": "0 0 auto", "flex-wrap": "wrap" });
    expect(summary).not.toHaveProperty("overflow");
    expect(declarations(ROOM_CSS, ".ch-sum:empty")).toEqual({ display: "none" });
    expect(declarations(ROOM_CSS, ".ch-head-end")).toMatchObject({ "flex": "0 0 auto", "margin-left": "auto" });
  });

  it("puts the name and the stop button on the first line and the summary on its own line below 360 points", () => {
    const narrow = block(ROOM_CSS, "@container room (max-width:360px)");
    expect(narrow).not.toBeNull();
    expect(declarations(narrow!, ".ch-head-end")).toEqual({ order: "2" });
    expect(declarations(narrow!, ".ch-sum")).toEqual({ order: "3", flex: "1 0 100%" });
  });
});

// C232 (docs/spec/room.md#mood): the hint of the placeholder wraps at the width of the input and the input grows to its height, so no
// width cuts it; the placeholder of the input itself is drawn transparent and decides through :placeholder-shown whether the hint shows.
describe("the message field at a narrow width (C232)", () => {
  it("stacks the input and the hint in one grid cell and stretches the input to the height of the hint", () => {
    expect(declarations(ROOM_CSS, ".ch-field")).toMatchObject({ display: "grid", flex: "1", "min-width": "0" });
    expect(declarations(ROOM_CSS, ".ch-field>*")).toEqual({ "grid-area": "1/1" });
    expect(declarations(ROOM_CSS, ".ch-field textarea")).toMatchObject({ "align-self": "stretch", "min-width": "0", resize: "none" });
  });

  it("wraps the hint at the width of the input without a cut and shows it only while the input shows its placeholder", () => {
    expect(declarations(ROOM_CSS, ".ch-field>.ch-hint")).toMatchObject({
      "pointer-events": "none", "border-color": "transparent", background: "transparent", color: "var(--muted)",
      "white-space": "pre-wrap", "overflow-wrap": "anywhere", overflow: "visible", height: "auto",
    });
    expect(declarations(ROOM_CSS, ".ch-field textarea::placeholder")).toEqual({ color: "transparent" });
    expect(declarations(ROOM_CSS, ".ch-field textarea:not(:placeholder-shown)+.ch-hint")).toEqual({ visibility: "hidden" });
    expect(declarations(ROOM_CSS, ".ch-field textarea:disabled+.ch-hint")).toEqual({ opacity: "var(--set-input-disabled-opacity)" });
  });
});

// C241: the meta line holds nodes after its texts, such as the warn Badge `답 기다림` of the board `Room — 탭으로`.
describe("Bubble meta nodes (C241)", () => {
  it("appends the nodes of metaExtras to the meta line after its texts", () => {
    const badge = document.createElement("span");
    badge.textContent = "답 기다림";
    const bubble = components().Bubble({
      side: "member", name: "manager-spec", parts: ["@방장 e2e 스펙 범위를 정해 주세요."], mentions: ["방장"],
      meta: ["14:08"], metaExtras: [badge], received: [], receivedLabel: "읽음",
    });
    expect(bubble.querySelector(".ch-meta")!.textContent).toBe("14:08답 기다림");
    expect(bubble.querySelector(".ch-meta")!.lastElementChild).toBe(badge);
  });
});

// C243 (C6 of the gap table): the report bubble of the board `Room — 탭으로` (Main.dc.html) draws a bar of its progress inside its body,
// `.bub .bar` under the text, with the kit part Progress of core F1985 (decision D8: progress through a kit component). A kit without
// Progress, a core before F1985, draws no bar.
describe("Bubble progress (C243)", () => {
  const withProgress = () => {
    const kit = createUi({ root: document, binder, report: (error) => { throw error; } });
    const Progress = ({ value, max = 1, label }: { value: number | null; max?: number; label: string }) => {
      const el = document.createElement("progress");
      el.className = "set-progress";
      el.setAttribute("max", String(max));
      if (value !== null) el.setAttribute("value", String(value));
      el.setAttribute("aria-label", label);
      return el;
    };
    // The kit is frozen, so the double is a copy of its parts with Progress added.
    const extended = { ...kit, Progress };
    return createRoomComponents(document, extended, () => {});
  };
  const props = {
    side: "member" as const, name: "manager-design", role: "진행 보고", parts: ["@방장 행동 순서 확정"], mentions: ["방장"],
    meta: ["14:09"], received: [], receivedLabel: "읽음", progress: { done: 2, total: 4, label: "진행 2/4" },
  };
  it("draws the kit Progress of done of total as the last part of the body", () => {
    const bar = withProgress().Bubble(props).querySelector(".ch-body > progress.set-progress")!;
    expect(bar).not.toBeNull();
    expect([bar.getAttribute("value"), bar.getAttribute("max"), bar.getAttribute("aria-label")]).toEqual(["2", "4", "진행 2/4"]);
    expect(bar.parentElement!.lastElementChild).toBe(bar);
  });
  it("draws no bar with a kit without Progress and for a report without a total", () => {
    expect(components().Bubble(props).querySelector("progress")).toBeNull();
    expect(withProgress().Bubble({ ...props, progress: null }).querySelector("progress")).toBeNull();
  });
});
