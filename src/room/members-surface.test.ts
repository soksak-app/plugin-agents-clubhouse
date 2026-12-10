// The member section of the room card as a spec surface (C205, C230, C234, docs/spec/room.md#member-section, decision D16): core draws
// ui/members.json, and the service follows the room tab that core.sidebars names for the section while core.surfaces lists it as a
// surface of the plugin, watches the status members of that tab and sends the head `멤버 <n>` and one row per member. Nothing here
// touches the DOM.
import { describe, expect, it } from "vitest";
import { MEMBERS_STATUS, createMembersSurface, type MembersPorts } from "./members-surface";

const PLUGIN = "soksak-plugin-agents-clubhouse";
const SECTION = { id: `${PLUGIN}.members`, sidebar: "card-3:right", card: "card-3" };

function fakePorts(section: unknown = SECTION) {
  const listeners = new Map<string, (value: unknown) => void>();
  const ended: string[] = [];
  const reports: string[] = [];
  let changes = 0;
  const key = (name: string, surface?: string) => (surface === undefined ? name : `${name}@${surface}`);
  const ports: MembersPorts = {
    section,
    watch: async (name, listener, options) => {
      const at = key(name, options?.surface);
      listeners.set(at, listener);
      return () => {
        ended.push(at);
        listeners.delete(at);
      };
    },
    report: (where, text) => void reports.push(`${where}: ${text}`),
    changed: () => void (changes += 1),
  };
  const emit = (name: string, value: unknown, surface?: string) => listeners.get(key(name, surface))!(value);
  return { ports, emit, watched: () => [...listeners.keys()].sort(), ended, reports, changes: () => changes };
}

const row = (id: string, shown: boolean, badge: { text: string; tone: string } | null = { text: "작업", tone: "acc" }, state = "work") =>
  ({ id, name: id, state, badge, shown, title: `${id} · 작업` });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function follow(fake: ReturnType<typeof fakePorts>, surface: string | null, plugin = PLUGIN) {
  fake.emit("core.surfaces", surface === null ? [] : [{ surface, plugin }]);
  fake.emit("core.sidebars", [{ sidebar: SECTION.sidebar, sections: [{ id: SECTION.id, surface }] }]);
  await settle();
}

describe("the member section surface", () => {
  it("sends the rows of the room tab that it follows, each with its dot, its Badge and whether a press shows its terminal", async () => {
    const fake = fakePorts();
    const members = createMembersSurface(fake.ports, "ko");
    await settle();
    await follow(fake, "tab-9");
    expect(fake.watched()).toEqual(["core.sidebars", "core.surfaces", `${MEMBERS_STATUS}@tab-9`]);
    expect(members.followed()).toBe("tab-9");
    fake.emit(MEMBERS_STATUS, { members: [row("lead", true), row("dev", false, null, "none"), row("spec", true, { text: "확인 필요", tone: "warn" }, "wait")] }, "tab-9");
    expect(members.view().lists.members).toEqual([
      { key: "lead", value: { id: "lead", name: "lead", dot: "work", badgeText: "작업", tone: "acc", detail: null, shown: true } },
      { key: "dev", value: { id: "dev", name: "dev", dot: "idle", badgeText: null, tone: "neutral", detail: null, shown: false } },
      { key: "spec", value: { id: "spec", name: "spec", dot: "wait", badgeText: "확인 필요", tone: "warn", detail: null, shown: true } },
    ]);
    expect(members.view().state).toEqual({ head: "멤버 3", empty: false, emptyText: "멤버 없음" });
    // A failed row shows its problem, the title of its Badge in the status, as a line under its name.
    fake.emit(MEMBERS_STATUS, { members: [{ ...row("dev", true, { text: "실패", tone: "err" }, "idle"), badge: { text: "실패", tone: "err", title: "folder /x does not exist" } }] }, "tab-9");
    expect(members.view().lists.members[0]!.value).toMatchObject({ dot: "wait", badgeText: "실패", tone: "err", detail: "folder /x does not exist" });
    expect(fake.changes()).toBeGreaterThan(0);
  });

  it("shows its empty text and watches no member status while it follows no room tab", async () => {
    const fake = fakePorts();
    const members = createMembersSurface(fake.ports, "ko");
    await settle();
    await follow(fake, null);
    expect(members.view().state).toEqual({ head: "멤버", empty: true, emptyText: "멤버 없음" });
    await follow(fake, "tab-2", "terminal");
    expect(fake.watched()).toEqual(["core.sidebars", "core.surfaces"]);
    expect(members.followed()).toBeNull();
    expect(members.view().lists.members).toEqual([]);
  });

  it("follows the room tab that the card shows next and ends the watch of the earlier one", async () => {
    const fake = fakePorts();
    const members = createMembersSurface(fake.ports, "en");
    await settle();
    await follow(fake, "tab-1");
    fake.emit(MEMBERS_STATUS, { members: [row("a", true)] }, "tab-1");
    await follow(fake, "tab-2");
    expect(fake.ended).toEqual([`${MEMBERS_STATUS}@tab-1`]);
    expect(fake.watched()).toEqual(["core.sidebars", "core.surfaces", `${MEMBERS_STATUS}@tab-2`]);
    expect(members.view().lists.members).toEqual([]);
    fake.emit(MEMBERS_STATUS, { members: [] }, "tab-2");
    expect(members.view().state).toEqual({ head: "Members 0", empty: true, emptyText: "No members" });
    members.dispose();
    await settle();
    expect(fake.watched()).toEqual([]);
  });

  it("reports a value of the status of another form and a section without its start value", async () => {
    const fake = fakePorts();
    createMembersSurface(fake.ports, "en");
    await settle();
    await follow(fake, "tab-9");
    fake.emit(MEMBERS_STATUS, { rows: [] }, "tab-9");
    expect(fake.reports).toEqual([`members: ${MEMBERS_STATUS} of tab-9 is not {members: [...]}: {"rows":[]}`]);
    expect(() => createMembersSurface(fakePorts(null).ports, "en")).toThrow("the member section needs the start value section {id, sidebar}, got null");
  });
});
