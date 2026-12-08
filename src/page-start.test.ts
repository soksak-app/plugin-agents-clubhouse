// The start of the room page as the host starts it (C96): the built page module loads into a view of the test host of the plugin API,
// and the core.sessions value arrives at the first watch. No listener of the page may read a value that the page has not defined yet.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openView, turn } from "@soksak/plugin-api/testing";

const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8"));
const html = readFileSync(new URL("../ui/clubhouse.html", import.meta.url), "utf8");
// The default of each declared item, by its key: the settings are pages of sections of items (core docs/spec/settings.md#declarations).
type Item = { key?: string; default?: unknown };
const settings = Object.fromEntries((manifest.settings as { sections: { items: Item[] }[] }[])
  .flatMap((page) => page.sections.flatMap((section) => section.items))
  .filter((item) => item.key !== undefined)
  .map((item) => [item.key, item.default]));

describe("the start of the room page (C96)", () => {
  it("starts with a sessions value at the first watch without an error and shows the members of the assigned group (C140)", async () => {
    execFileSync("node", ["build.mjs"], { cwd: new URL("..", import.meta.url), stdio: "ignore" });
    const view = await openView("soksak-plugin-agents-clubhouse", {
      start: { surface: "tab-1", params: null, project: { id: "p-1", root: "/work" } },
      declarations: manifest.exposes,
      html,
      page: "ui/clubhouse.html",
      host: {
        surface: "tab-1",
        declarations: manifest.exposes,
        settings,
        data: manifest.data,
        project: { id: "p-1", root: "/work" },
        statuses: { "core.sessions": [], "core.roles": [], "agents.session.list": [] },
        state: { read: () => null, write: () => {} },
        dependencies: {
          "@soksak/plugin-agents": {
            plugin: "agents",
            // The status of the agent tabs that the room follows for the receipt and the replies of its members (docs/spec/room.md#delivery).
            status: [{ name: "agents.session.list", schema: { type: "array" } }],
            data: {
              definitions: { schema: { type: "object" }, default: {} },
              accounts: { schema: { type: "array" }, default: [] },
              "account-folder": { schema: { type: "string" }, default: null },
              groups: { schema: { type: "object" }, default: {} },
            },
            values: {
              definitions: {
                harness: { name: "harness", account: "claude-main", plugin: "terminal", role: "harness", cwd: "/work" },
                reviewer: { name: "reviewer", account: "claude-main", plugin: "terminal", role: "reviewer", cwd: "/work" },
              },
              accounts: [{ id: "claude-main", kind: "claude" }],
              "account-folder": "/c/accounts/agents",
              groups: { g1: { name: "Team", members: ["harness"], leader: "harness" } },
            },
          },
        },
        commands: {},
      },
    });
    // jsdom has no IntersectionObserver and lays nothing out, so no element intersects: the observer takes its targets and notifies none.
    // The page reads the bare name, which the window of the view does not bind because jsdom does not define it.
    const observer = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
    Object.assign(globalThis, { IntersectionObserver: observer });
    // The page module runs in the global of Node, whose navigator.language follows the locale of the run; the test fixes Korean, so the
    // texts of the page do not depend on the machine (C160).
    Object.defineProperty(globalThis.navigator, "language", { value: "ko-KR", configurable: true });
    await view.load(new URL("../ui/clubhouse.js", import.meta.url));
    for (let step = 0; step < 20; step += 1) await turn();
    await view.settled();
    expect({ errors: view.observed.errors, failures: view.observed.failures, tab: view.observed.tab.error }).toEqual({ errors: [], failures: [], tab: null });
    // C140 (docs/spec/room.md#group): a room tab without a state has no group, so it has no members and no card, and the group select
    // lists the groups of the agents plugin after its placeholder.
    type State = { group: string | null; members: { id: string; leader: boolean }[]; transport: { state: string } };
    const state = (await view.request("soksak-plugin-agents-clubhouse.state", {})) as State;
    expect({ group: state.group, members: state.members, transport: state.transport.state }).toEqual({ group: null, members: [], transport: "unavailable" });
    const document = view.window.document;
    expect(document.querySelectorAll(".ch-mrow").length).toBe(0);
    const select = document.querySelector(".ch-group") as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(["그룹 선택", "Team"]);
    // C119 (docs/spec/room.md#header): a room without a member reports the plugin name as its tab title.
    expect(view.observed.tab.title).toBe(manifest.name);
    // group.set assigns the group: the row of its leader shows the Badge 리더 (C205).
    expect(await view.request("soksak-plugin-agents-clubhouse.group.set", { group: "g1" })).toEqual({ group: "g1" });
    const assigned = (await view.request("soksak-plugin-agents-clubhouse.state", {})) as State;
    expect({ group: assigned.group, members: assigned.members }).toEqual({ group: "g1", members: [{ id: "harness", leader: true }] });
    // C142 (docs/spec/room.md#header): the composer takes input while the group has a member, before any member session is open.
    expect(assigned.transport.state).toBe("ready");
    expect((view.window.document.querySelector("textarea") as HTMLTextAreaElement).disabled).toBe(false);
    expect([...document.querySelectorAll(".ch-mrow")].map((row) => [row.querySelector(".n")!.textContent, row.querySelector(".set-badge")?.textContent])).toEqual([["harness", "리더"]]);
    expect(select.value).toBe("g1");
    // C155 (docs/spec/room.md#worktrees): a member row has no button 끝내기; the leader cleans up a member through the conversation. C205: the
    // row itself is the button that shows the terminal of the member, disabled while no tab shows its session.
    expect(document.querySelectorAll(".ch-mrow button")).toHaveLength(0);
    expect([...(document.querySelectorAll(".ch-mrow") as NodeListOf<HTMLButtonElement>)].map((row) => row.disabled)).toEqual([true]);
    // C115 (docs/spec/room.md#group): a member that the agents plugin adds to the group reaches the room through the data changes of
    // the agents plugin, which runtime.data.on follows only with {plugin}.
    view.change!.dependencyData("agents", "groups", { g1: { name: "Team", members: ["harness", "reviewer"], leader: "harness" } });
    for (let step = 0; step < 20; step += 1) await turn();
    await view.settled();
    const later = (await view.request("soksak-plugin-agents-clubhouse.state", {})) as State;
    expect(later.members).toEqual([{ id: "harness", leader: true }, { id: "reviewer", leader: false }]);
    expect({ errors: view.observed.errors, failures: view.observed.failures, tab: view.observed.tab.error }).toEqual({ errors: [], failures: [], tab: null });
    // C159 (docs/spec/room.md#commands): the send button runs message.send, and its refusal of an empty text shows through the error
    // display of the window.
    (document.querySelector(".ch-composer .set-btn") as HTMLButtonElement).click();
    for (let step = 0; step < 20; step += 1) await turn();
    await view.settled();
    expect(view.observed.tab.error).toBe('room relay: text must be a non-empty string, got ""');
    // A refusal of the registry before message.send runs shows through the error display too (C159): a mood that the declaration does not
    // list is refused by the schema of message.send.
    const mood = document.querySelector(".ch-mood") as HTMLSelectElement;
    mood.append(new view.window.Option("x", "sleepy"));
    mood.value = "sleepy";
    (document.querySelector("textarea") as HTMLTextAreaElement).value = "hi";
    (document.querySelector(".ch-composer .set-btn") as HTMLButtonElement).click();
    for (let step = 0; step < 20; step += 1) await turn();
    await view.settled();
    expect(view.observed.tab.error).toBe("message.send: invalid params for soksak-plugin-agents-clubhouse.message.send");
    await view.close();
    delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    delete (globalThis.navigator as { language?: string }).language;
  });

  // The room opens with the values of the agents plugin, the language of the page fixed to Korean.
  async function openRoom(values: Record<string, unknown>) {
    execFileSync("node", ["build.mjs"], { cwd: new URL("..", import.meta.url), stdio: "ignore" });
    const view = await openView("soksak-plugin-agents-clubhouse", {
      start: { surface: "tab-1", params: null, project: { id: "p-1", root: "/work" } },
      declarations: manifest.exposes,
      html,
      page: "ui/clubhouse.html",
      host: {
        surface: "tab-1",
        declarations: manifest.exposes,
        settings,
        data: manifest.data,
        project: { id: "p-1", root: "/work" },
        statuses: { "core.sessions": [], "core.roles": [], "agents.session.list": [] },
        state: { read: () => null, write: () => {} },
        dependencies: {
          "@soksak/plugin-agents": {
            plugin: "agents",
            // The status of the agent tabs that the room follows for the receipt and the replies of its members (docs/spec/room.md#delivery).
            status: [{ name: "agents.session.list", schema: { type: "array" } }],
            data: {
              definitions: { schema: { type: "object" }, default: {} },
              accounts: { schema: { type: "array" }, default: [] },
              "account-folder": { schema: { type: "string" }, default: null },
              groups: { schema: { type: "object" }, default: {} },
            },
            values,
          },
        },
        commands: {},
      },
    });
    const observer = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
    Object.assign(globalThis, { IntersectionObserver: observer });
    Object.defineProperty(globalThis.navigator, "language", { value: "ko-KR", configurable: true });
    await view.load(new URL("../ui/clubhouse.js", import.meta.url));
    for (let step = 0; step < 20; step += 1) await turn();
    await view.settled();
    expect(await view.request("soksak-plugin-agents-clubhouse.group.set", { group: "moai" })).toEqual({ group: "moai" });
    for (let step = 0; step < 20; step += 1) await turn();
    await view.settled();
    const close = async () => {
      await view.close();
      delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
      delete (globalThis.navigator as { language?: string }).language;
    };
    return { view, close };
  }

  type Transport = { group: string | null; members: { id: string; leader: boolean }[]; transport: { state: string; reason: string } };
  const MAKER = { maker: "moai", account: "claude-main", plugin: "terminal", cwd: "/work" };
  const LAUNCH = { args: ["--plugin-dir", "/m/moai", "--add-dir", "/m/moai"], env: { MOAI_PLUGIN: "/m/moai" }, secrets: {} };
  const ACCOUNTS = { accounts: [{ id: "claude-main", kind: "claude" }], "account-folder": "/c/accounts/agents" };

  // C187 (docs/spec/room.md#group): the members of a maker group, whose launch holds secrets since agents A75, reach the room.
  it("shows the members of a maker group whose launch holds secrets (C187)", async () => {
    const { view, close } = await openRoom({
      ...ACCOUNTS,
      definitions: {
        "moai-builder-harness": { ...MAKER, name: "builder-harness", role: "moai-builder-harness", launch: LAUNCH },
        "moai-sync-auditor": { ...MAKER, name: "sync-auditor", role: "moai-sync-auditor", launch: { ...LAUNCH, secrets: { MOAI_TOKEN: { plugin: "moai", key: "token" } } } },
      },
      groups: { moai: { name: "moai", members: ["moai-builder-harness", "moai-sync-auditor"], leader: "moai-builder-harness" } },
    });
    const state = (await view.request("soksak-plugin-agents-clubhouse.state", {})) as Transport;
    expect({ members: state.members, transport: state.transport.state }).toEqual({
      members: [{ id: "moai-builder-harness", leader: true }, { id: "moai-sync-auditor", leader: false }],
      transport: "ready",
    });
    expect({ errors: view.observed.errors, failures: view.observed.failures, tab: view.observed.tab.error }).toEqual({ errors: [], failures: [], tab: null });
    // C191, C205 (docs/spec/room.md#header): the member section lays itself out, so the room observes no size; the observer of the member
    // grid that WebKit once reported as an uncaught error of the page is gone with the grid.
    expect(view.observers.filter((observer: { targets: unknown[] }) => observer.targets.length > 0)).toEqual([]);
    await close();
  });

  // C188 (docs/spec/room.md#group): definitions that the room cannot read leave the room without members, and the transport status states
  // the refusal, not a room without a group.
  it("states the refusal of the definitions in the transport status (C188)", async () => {
    const { view, close } = await openRoom({
      ...ACCOUNTS,
      definitions: { "moai-builder-harness": { ...MAKER, name: "builder-harness", role: "moai-builder-harness", launch: { args: [], env: {} } } },
      groups: { moai: { name: "moai", members: ["moai-builder-harness"], leader: "moai-builder-harness" } },
    });
    const state = (await view.request("soksak-plugin-agents-clubhouse.state", {})) as Transport;
    const refusal =
      "agents project data definitions: definition moai-builder-harness launch must be {args, env, secrets} with args a list of text, env an object of variable name to text and secrets an object of variable name to {plugin, key} texts";
    expect({ group: state.group, members: state.members, transport: state.transport }).toEqual({
      group: "moai",
      members: [],
      transport: { state: "unavailable", reason: `에이전트 정의를 읽지 못했습니다: ${refusal}`, notIsolated: [] },
    });
    expect((view.window.document.querySelector("textarea") as HTMLTextAreaElement).disabled).toBe(true);
    await close();
  });
});
