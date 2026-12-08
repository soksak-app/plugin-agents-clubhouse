// @vitest-environment jsdom
// The member section of the room card (C230, docs/spec/room.md#member-section): a card sidebar section of the plugin, as the room design
// v19 draws the members beside the conversation (`멤버 섹션: 방 카드의 카드 사이드바 섹션이에요`). The section follows the room tab that
// core.sidebars names for it, draws the rows of the status members of that tab, and a press on a row runs member.show on that tab.
import { createUi } from "@soksak/plugin-api/ui";
import { beforeEach, describe, expect, it } from "vitest";
import { createRoomComponents } from "./components";
import { MEMBERS_STATUS, MEMBER_SHOW, createMembersSection, type SectionRuntime } from "./members-section";

const PLUGIN = "soksak-plugin-agents-clubhouse";
const SECTION = { id: `${PLUGIN}.members`, sidebar: "card-3:right", card: "card-3" };

function fakeRuntime(refuse: string | null = null) {
  const listeners = new Map<string, (value: unknown) => void>();
  const ended: string[] = [];
  const commands: { name: string; params: unknown; surface: string | undefined }[] = [];
  const key = (name: string, surface?: string) => (surface === undefined ? name : `${name}@${surface}`);
  const runtime: SectionRuntime = {
    status: {
      watch(name, listener, options) {
        const at = key(name, options?.surface);
        listeners.set(at, listener);
        return () => {
          ended.push(at);
          listeners.delete(at);
        };
      },
    },
    command: async (name, params, options) => {
      commands.push({ name, params, surface: options?.surface });
      if (refuse !== null) throw new Error(refuse);
      return null;
    },
  };
  const emit = (name: string, value: unknown, surface?: string) => listeners.get(key(name, surface))!(value);
  return { runtime, emit, watched: () => [...listeners.keys()].sort(), ended, commands };
}

const row = (id: string, shown: boolean) => ({ id, name: id, state: "work", badge: { text: "작업", tone: "acc" }, shown, title: `${id} · 작업` });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function start(fake: ReturnType<typeof fakeRuntime>, reports: string[] = []) {
  const kit = createUi({ root: document, binder: { bind: (element: Element) => Promise.resolve(element) }, report: (error) => { throw error; } });
  const components = createRoomComponents(document, kit, () => {});
  const root = document.createElement("div");
  document.body.append(root);
  const head = document.createElement("div");
  const title = (count: number | null) => (count === null ? "멤버" : `멤버 ${count}`);
  const section = createMembersSection({ runtime: fake.runtime, root, head, title, section: SECTION, components, emptyText: "멤버 없음", report: (text) => reports.push(text) });
  return { root, head, section };
}

const follow = (fake: ReturnType<typeof fakeRuntime>, surface: string | null, plugin = PLUGIN) => {
  fake.emit("core.surfaces", surface === null ? [] : [{ surface, plugin }]);
  fake.emit("core.sidebars", [{ sidebar: SECTION.sidebar, sections: [{ id: SECTION.id, surface }] }]);
};

beforeEach(() => document.body.replaceChildren());

describe("the member section", () => {
  it("draws the member rows of the room tab that it follows, and a press on a row shows the terminal of the member on that tab", async () => {
    const fake = fakeRuntime();
    const { root, section } = start(fake);
    follow(fake, "tab-9");
    expect(fake.watched()).toEqual(["core.sidebars", "core.surfaces", `${MEMBERS_STATUS}@tab-9`]);
    fake.emit(MEMBERS_STATUS, { members: [row("lead", true), row("dev", false)] }, "tab-9");
    const rows = [...root.querySelectorAll<HTMLButtonElement>(".ch-mrow")];
    expect(rows.map((one) => [one.querySelector(".n")!.textContent, one.disabled])).toEqual([["lead", false], ["dev", true]]);
    expect(section.rows()).toEqual(rows);
    rows[0]!.click();
    await settle();
    expect(fake.commands).toEqual([{ name: MEMBER_SHOW, params: { member: "lead" }, surface: "tab-9" }]);
  });

  it("shows its empty text and watches no member status while it follows no room tab", () => {
    const fake = fakeRuntime();
    const { root } = start(fake);
    follow(fake, null);
    expect(root.textContent).toBe("멤버 없음");
    follow(fake, "tab-2", "terminal");
    expect(fake.watched()).toEqual(["core.sidebars", "core.surfaces"]);
    expect(root.textContent).toBe("멤버 없음");
  });

  it("follows the room tab that the card shows next and ends the watch of the earlier one", () => {
    const fake = fakeRuntime();
    const { root } = start(fake);
    follow(fake, "tab-1");
    fake.emit(MEMBERS_STATUS, { members: [row("a", true)] }, "tab-1");
    follow(fake, "tab-2");
    expect(fake.ended).toEqual([`${MEMBERS_STATUS}@tab-1`]);
    expect(fake.watched()).toEqual(["core.sidebars", "core.surfaces", `${MEMBERS_STATUS}@tab-2`]);
    expect(root.querySelectorAll(".ch-mrow")).toHaveLength(0);
    fake.emit(MEMBERS_STATUS, { members: [] }, "tab-2");
    expect(root.textContent).toBe("멤버 없음");
  });

  it("reports a value of the status of another form and a refused member.show", async () => {
    const reports: string[] = [];
    const fake = fakeRuntime("surface tab-9 has not registered command member.show");
    const { root } = start(fake, reports);
    follow(fake, "tab-9");
    fake.emit(MEMBERS_STATUS, { rows: [] }, "tab-9");
    expect(reports).toEqual([`${MEMBERS_STATUS} of tab-9 is not {members: [...]}: {"rows":[]}`]);
    fake.emit(MEMBERS_STATUS, { members: [row("lead", true)] }, "tab-9");
    root.querySelector<HTMLButtonElement>(".ch-mrow")!.click();
    await settle();
    expect(reports.at(-1)).toBe("member.show lead: surface tab-9 has not registered command member.show");
  });
});

// C234 (docs/spec/room.md#member-section): the section names the count of the members in its own head, `멤버 11` of the room design v19.
// Core draws a caption only for a section that declares `caption` (core F2006, origin/main of core), so the section declares none and
// draws its head; the earlier caption of core showed the name `멤버` without a count.
describe("the head of the member section (C234)", () => {
  it("names the count of the members of the room tab that it follows, and the name alone while it follows none", () => {
    const fake = fakeRuntime();
    const { head } = start(fake);
    expect(head.textContent).toBe("멤버");
    follow(fake, "tab-room");
    fake.emit(MEMBERS_STATUS, { members: [row("lead", true), row("dev", false)] }, "tab-room");
    expect(head.textContent).toBe("멤버 2");
    fake.emit(MEMBERS_STATUS, { members: [] }, "tab-room");
    expect(head.textContent).toBe("멤버 0");
    follow(fake, null);
    expect(head.textContent).toBe("멤버");
  });
});
