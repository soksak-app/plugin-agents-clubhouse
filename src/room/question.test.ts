// The question of a blocked member (docs/spec/room.md#questions, C206) against the commands of agents (plugin.json of agents):
// agents.session.meta {tab} answers the meta values with `wait`, the question box that the screen of the tab shows, {kind, title,
// question, lines, choices: [{index, text, current, amend}], ...} or null, and agents.session.respond {tab, action: "choose", index,
// text, expect} answers {tab, action, done, screen}. core.layout.select {tab} makes the tab that shows the session active. The port
// double answers with those shapes; no module is mocked.
import { describe, expect, it, vi } from "vitest";
import { createQuestionReader, metaQuestion, showMember } from "./question";

function port(reply: (name: string, params: Record<string, unknown>) => unknown) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const execute = vi.fn(async (name: string, params: Record<string, unknown>) => {
    calls.push([name, params]);
    return reply(name, params);
  });
  return { calls, port: { commands: { execute } } };
}

const sessions = [
  { session: "s-1", plugin: "terminal", owner: "agents", shownBy: "tab-a", program: { state: "blocked" } },
  { session: "s-2", plugin: "terminal", owner: "agents", shownBy: null, program: null },
];

describe("showMember", () => {
  it("makes the tab that shows the session of the member active with core.layout.select", async () => {
    const { calls, port: p } = port(() => ({}));
    expect(await showMember(p, sessions, "lead", "s-1")).toEqual({ member: "lead", tab: "tab-a" });
    expect(calls).toEqual([["core.layout.select", { tab: "tab-a" }]]);
  });

  // C211: in 레이어로 the tab of the member is a layer of core F1980, which core.grid lists in its home card with `layer` true (one model);
  // the press shows the layer.
  it("shows the layer of the member with core.layer.show when core.grid marks its tab as a layer", async () => {
    const { calls, port: p } = port(() => ({}));
    const grid = { cards: [{ id: "work-card", tabs: [{ tab: "tab-a", plugin: "terminal", active: false, layer: true }] }], groups: [] };
    expect(await showMember(p, sessions, "lead", "s-1", grid)).toEqual({ member: "lead", tab: "tab-a" });
    expect(calls).toEqual([["core.layer.show", { tab: "tab-a" }]]);
  });

  it("refuses a member whose session no tab shows, and selects nothing", async () => {
    const { calls, port: p } = port(() => ({}));
    await expect(showMember(p, sessions, "dev", "s-2")).rejects.toThrow("member dev: no tab shows its session s-2");
    expect(calls).toEqual([]);
  });
});

// The wait of a permission question of claude as agents.session.meta gives it.
const PERMISSION_WAIT = {
  kind: "permission",
  tool: "Bash",
  message: "rm -rf build",
  title: "Bash command",
  question: "Do you want to proceed?",
  lines: ["Bash command", "rm -rf build", "Do you want to proceed?", "❯ 1. Yes", "2. Yes, and don't ask again for rm commands in /tmp/project", "3. No"],
  choices: [
    { index: 0, text: "1. Yes", current: true, amend: true },
    { index: 1, text: "2. Yes, and don't ask again for rm commands in /tmp/project", current: false, amend: false },
    { index: 2, text: "3. No", current: false, amend: true },
  ],
  input: { kind: "choice" },
  form: null,
  links: [],
  actions: [{ action: "choose", key: "enter", label: "select" }],
};
const meta = (wait: unknown) => ({ read: true, kind: "claude", wait, screenError: null });

describe("metaQuestion", () => {
  it("takes the rows, the choices and the expected title and question of the wait box", () => {
    expect(metaQuestion(meta(PERMISSION_WAIT))).toEqual({
      rows: PERMISSION_WAIT.lines,
      choices: PERMISSION_WAIT.choices.map(({ index, text }) => ({ index, text })),
      expect: { title: "Bash command", question: "Do you want to proceed?" },
    });
  });

  it("is an empty question for a wait of null", () => {
    expect(metaQuestion(meta(null))).toEqual({ rows: [], choices: [], expect: null });
  });

  it("refuses a reply of another form", () => {
    expect(() => metaQuestion(null)).toThrow("agents.session.meta reply is not an object");
    expect(() => metaQuestion(meta({ ...PERMISSION_WAIT, lines: [1] }))).toThrow("agents.session.meta wait lines are not a list of texts");
    expect(() => metaQuestion(meta({ ...PERMISSION_WAIT, choices: [{ index: "0", text: "x" }] }))).toThrow(
      "agents.session.meta wait has a choice that is not {index, text}",
    );
  });
});

describe("createQuestionReader", () => {
  const answered = (name: string, params: Record<string, unknown>) => {
    if (name === "agents.session.meta") return meta(PERMISSION_WAIT);
    if (name === "agents.session.respond") return { tab: params.tab, action: "choose", done: true, screen: { title: "Bash command", question: "Do you want to proceed?" } };
    throw new Error(`unexpected command ${name}`);
  };

  it("reads the question with agents.session.meta {tab} and answers with agents.session.respond choose and expect", async () => {
    const { calls, port: p } = port(answered);
    const reader = createQuestionReader(p);
    const question = await reader.read(sessions, "dev-1", "s-1");
    expect(question.choices.map((one) => one.text)).toEqual(PERMISSION_WAIT.choices.map((one) => one.text));
    const choice = "2. Yes, and don't ask again for rm commands in /tmp/project";
    expect(await reader.answer(sessions, "dev-1", "s-1", choice)).toEqual({ member: "dev-1", choice });
    expect(calls).toEqual([
      ["agents.session.meta", { tab: "tab-a" }],
      ["agents.session.meta", { tab: "tab-a" }],
      ["agents.session.respond", { tab: "tab-a", action: "choose", index: 1, text: choice, expect: { title: "Bash command", question: "Do you want to proceed?" } }],
    ]);
    expect(calls.some(([name]) => name.startsWith("core.session."))).toBe(false);
  });

  it("refuses a choice that the current box no longer shows and responds nothing", async () => {
    const { calls, port: p } = port(answered);
    await expect(createQuestionReader(p).answer(sessions, "dev-1", "s-1", "4. Maybe")).rejects.toThrow(
      "member dev-1: the question of session s-1 shows no choice 4. Maybe",
    );
    expect(calls.map(([name]) => name)).toEqual(["agents.session.meta"]);
  });

  it("passes the refusal of agents.session.respond on, such as a question that changed", async () => {
    const { port: p } = port((name, params) => {
      if (name === "agents.session.respond") throw new Error("the question of tab tab-a changed before the answer; read it again");
      return answered(name, params);
    });
    await expect(createQuestionReader(p).answer(sessions, "dev-1", "s-1", "1. Yes")).rejects.toThrow(
      "the question of tab tab-a changed before the answer; read it again",
    );
  });

  it("refuses a session that no tab shows, because agents reads by the tab, and runs nothing", async () => {
    const { calls, port: p } = port(answered);
    await expect(createQuestionReader(p).read(sessions, "dev-2", "s-2")).rejects.toThrow("member dev-2: no tab shows its session s-2");
    expect(calls).toEqual([]);
  });
});
