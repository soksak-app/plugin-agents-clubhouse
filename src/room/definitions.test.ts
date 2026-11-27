// The agent definitions that the room reads from the stored data of the agents plugin: the keys definitions, accounts and account-folder
// (agents docs/spec/definitions.md). The room resolves the program and the home of each definition from its account, with the same rule as
// the agents plugin. Reads of the other plugin go through F1075 (runtime.data.get with plugin agents); the reader gets the reads.
import { describe, expect, it } from "vitest";
import manifest from "../../plugin.json";
import { readAgentDefinitions, startFolders, toMemberDefinition, type AgentDefinition } from "./definitions";

const DEFINITIONS = {
  writer: { name: "Writer", account: "codex-main", plugin: "terminal", role: "writer", cwd: "/work/docs" },
  reviewer: { name: "Reviewer", account: "claude-main", plugin: "terminal", role: "reviewer", cwd: "/work/project" },
};
const ACCOUNT_FOLDER = "/c/plugin-data/agents/accounts";
const ACCOUNTS = [
  { id: "claude-main", name: "Claude", kind: "claude" },
  { id: "codex-main", name: "Codex", kind: "codex" },
];
const CLAUDE_HOME = { variable: "CLAUDE_CONFIG_DIR", folder: "/c/plugin-data/agents/accounts/claude-main" };
const HOME_ARG = "CLAUDE_CONFIG_DIR=/c/plugin-data/agents/accounts/claude-main";

// A stored value of the agents plugin per key; a missing key reads as null, as runtime.data.get answers the default of an absent key.
function storeOf(values: Record<string, unknown>) {
  const asked: string[] = [];
  return { asked, get: async (key: string) => { asked.push(key); return key in values ? values[key] : null; } };
}

// The stored values of a room with the definitions given.
const roomOf = (definitions: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  storeOf({ definitions, accounts: ACCOUNTS, "account-folder": ACCOUNT_FOLDER, ...extra });

// A report fails a test that expects no refused definition.
const fail = (text: string): void => { throw new Error(text); };

describe("plugin.json lists the agents plugin in dependencies", () => {
  it("declares the package of agents, whose project data the room reads", () => {
    expect(manifest.dependencies).toEqual({ "@soksak/plugin-agents": ">=0.0.10" });
  });
});

describe("readAgentDefinitions", () => {
  it("resolves each definition with the kind of its account and the home folder of the account, in the code point order of its identifier", async () => {
    expect(await readAgentDefinitions(roomOf(DEFINITIONS).get, fail)).toEqual([
      { id: "reviewer", name: "Reviewer", account: "claude-main", plugin: "terminal", program: "claude", home: CLAUDE_HOME, launch: null, role: "reviewer", cwd: "/work/project" },
      { id: "writer", name: "Writer", account: "codex-main", plugin: "terminal", program: "codex", home: { variable: "CODEX_HOME", folder: "/c/plugin-data/agents/accounts/codex-main" }, launch: null, role: "writer", cwd: "/work/docs" },
    ]);
  });

  it("refuses an account of the form before the kinds, naming the account", async () => {
    const old = [{ id: "claude-main", cli: "claude", args: [], env: [], home: null }];
    await expect(readAgentDefinitions(storeOf({ definitions: DEFINITIONS, accounts: old, "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data accounts: account 0 must have the members id, kind and name only",
    );
  });

  it("refuses an account whose kind is neither claude nor codex, and accounts that repeat an identifier or a name", async () => {
    await expect(readAgentDefinitions(storeOf({ definitions: {}, accounts: [{ id: "a", name: "A", kind: "gemini" }], "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data accounts: account 0 kind must be claude or codex",
    );
    await expect(readAgentDefinitions(storeOf({ definitions: {}, accounts: [ACCOUNTS[0], { id: "claude-main", name: "Other", kind: "codex" }], "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data accounts: account 1 repeats the id claude-main",
    );
    await expect(readAgentDefinitions(storeOf({ definitions: {}, accounts: [ACCOUNTS[0], { id: "other", name: "Claude", kind: "codex" }], "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data accounts: account 1 repeats the name Claude",
    );
  });

  it("refuses a null or relative account-folder for a definition, and reads no folder while no definition needs one", async () => {
    await expect(readAgentDefinitions(storeOf({ definitions: DEFINITIONS, accounts: ACCOUNTS, "account-folder": null }).get, fail)).rejects.toThrow(
      "agents project data account-folder: the value is null, so definition reviewer cannot resolve the home of account claude-main",
    );
    await expect(readAgentDefinitions(storeOf({ definitions: DEFINITIONS, accounts: ACCOUNTS }).get, fail)).rejects.toThrow(
      "agents project data account-folder: the value is null, so definition reviewer cannot resolve the home of account claude-main",
    );
    await expect(readAgentDefinitions(storeOf({ definitions: DEFINITIONS, accounts: ACCOUNTS, "account-folder": "accounts" }).get, fail)).rejects.toThrow(
      "agents project data account-folder: the value is not an absolute folder or null",
    );
    expect(await readAgentDefinitions(storeOf({ accounts: ACCOUNTS }).get, fail)).toEqual([]);
  });

  it("reads only the three keys of the agents project data, and an absent key gives no definitions", async () => {
    const store = storeOf({});
    expect(await readAgentDefinitions(store.get, fail)).toEqual([]);
    expect(store.asked.sort()).toEqual(["account-folder", "accounts", "definitions"]);
  });

  it("refuses through report only a definition whose account is not defined, naming the definition and the account", async () => {
    const store = roomOf({ a: { ...DEFINITIONS.reviewer, account: "gone" }, b: DEFINITIONS.reviewer });
    const reports: string[] = [];
    const definitions = await readAgentDefinitions(store.get, (text) => reports.push(text));
    expect(definitions.map((one) => one.id)).toEqual(["b"]);
    expect(reports).toEqual(["agents project data: definition a uses account gone that is not defined"]);
  });

  it("refuses definitions of another form, naming the agents project data and the key", async () => {
    await expect(readAgentDefinitions(storeOf({ definitions: [], accounts: ACCOUNTS, "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data definitions: the value is not an object of definition identifier to {name, account, plugin, role, cwd}",
    );
    await expect(readAgentDefinitions(roomOf({ a: { name: "A" } }).get, fail)).rejects.toThrow(
      "agents project data definitions: definition a must have the members account, cwd, name, plugin and role, and maker with launch or neither",
    );
  });

  // The agents plugin stores maker with launch on a definition that a maker group listed (agents docs/spec/definitions.md).
  it("reads a definition with maker and launch, and refuses maker without launch and a launch of another form (A35)", async () => {
    const launch = { args: ["--plugin-dir", "/m/plugin", "--add-dir", "/m/plugin"], env: { MOAI_PLUGIN: "/m/plugin" } };
    const listed = { reviewer: { ...DEFINITIONS.reviewer, maker: "moai", launch } };
    const read = await readAgentDefinitions(roomOf(listed).get, fail);
    expect(read.map((definition) => definition.launch)).toEqual([launch]);
    const members = "agents project data definitions: definition a must have the members account, cwd, name, plugin and role, and maker with launch or neither";
    for (const record of [{ ...DEFINITIONS.reviewer, maker: "moai" }, { ...DEFINITIONS.reviewer, launch }, { ...DEFINITIONS.reviewer, maker: 1, launch }]) {
      await expect(readAgentDefinitions(roomOf({ a: record }).get, fail)).rejects.toThrow(members);
    }
    await expect(readAgentDefinitions(roomOf({ a: { ...DEFINITIONS.reviewer, maker: "moai", launch: { args: [], env: { "1X": "a" } } } }).get, fail)).rejects.toThrow(
      "agents project data definitions: definition a launch must be {args, env} with args a list of text and env an object of variable name to text",
    );
  });

  it("refuses accounts of another form, naming the agents project data and the key", async () => {
    await expect(readAgentDefinitions(storeOf({ definitions: {}, accounts: {}, "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data accounts: the value is not a list of accounts",
    );
  });
});

describe("toMemberDefinition", () => {
  it("starts the CLI through env in the home of the account, so the member uses the login of the account (A36)", async () => {
    const [definition] = await readAgentDefinitions(roomOf({ reviewer: DEFINITIONS.reviewer }).get, fail);
    expect(toMemberDefinition(definition!)).toEqual({
      id: "reviewer",
      name: "Reviewer",
      plugin: "terminal",
      params: { program: "env", args: ["CLAUDE_CONFIG_DIR=/c/plugin-data/agents/accounts/claude-main", "claude", "--setting-sources", "project,local", "--settings", '{"env":{"CLAUDE_CODE_SHELL":"/bin/bash"}}'], directory: "/work/project", role: "reviewer" },
      cwd: "/work/project",
    });
  });

  it("starts a maker member with the variables of its launch after the home variable and its arguments after the CLI (A35)", async () => {
    const launch = { args: ["--plugin-dir", "/m/plugin", "--add-dir", "/m/plugin"], env: { MOAI_PLUGIN: "/m/plugin", A_FIRST: "1" } };
    const [definition] = await readAgentDefinitions(roomOf({ reviewer: { ...DEFINITIONS.reviewer, maker: "moai", launch } }).get, fail);
    expect(toMemberDefinition(definition!, "manager-lead").params).toMatchObject({
      program: "env",
      args: [
        "CLAUDE_CONFIG_DIR=/c/plugin-data/agents/accounts/claude-main", "A_FIRST=1", "MOAI_PLUGIN=/m/plugin", "claude",
        "--plugin-dir", "/m/plugin", "--add-dir", "/m/plugin", "--setting-sources", "project,local", "--settings", '{"env":{"CLAUDE_CODE_SHELL":"/bin/bash"}}', "--agent", "manager-lead",
      ],
    });
  });

  it("starts a member with its resume arguments after every other argument (C131, docs/spec/room.md#conversation-resume)", async () => {
    const [definition] = await readAgentDefinitions(roomOf({ reviewer: DEFINITIONS.reviewer }).get, fail);
    expect((toMemberDefinition(definition!, "manager-lead", false, ["--resume", "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f"]).params.args as string[]).slice(-4)).toEqual([
      "--agent", "manager-lead", "--resume", "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f",
    ]);
  });

  it("starts a member with the agent of its definition when one is given (C101, docs/spec/room.md#group)", async () => {
    const [definition] = await readAgentDefinitions(roomOf({ reviewer: DEFINITIONS.reviewer }).get, fail);
    expect(toMemberDefinition(definition!, "manager-lead").params.args).toEqual([
      "CLAUDE_CONFIG_DIR=/c/plugin-data/agents/accounts/claude-main", "claude", "--setting-sources", "project,local", "--settings", '{"env":{"CLAUDE_CODE_SHELL":"/bin/bash"}}', "--agent", "manager-lead",
    ]);
  });
});

// C111 (docs/spec/room.md#accept-all): the setting acceptAll starts each member with the flag of its program that accepts every request.
describe("acceptAll", () => {
  const base = { id: "w", name: "W", account: "a", plugin: "terminal", role: "", cwd: "/p", home: CLAUDE_HOME, launch: null };
  it("adds --dangerously-skip-permissions to Claude Code and --yolo to Codex", () => {
    expect(toMemberDefinition({ ...base, program: "claude" }, null, true).params.args).toContain("--dangerously-skip-permissions");
    expect(toMemberDefinition({ ...base, program: "codex" }, null, true).params.args).toEqual([HOME_ARG, "codex", "--yolo"]);
  });

  it("adds no flag that the launch arguments already hold, because Codex refuses a repeated --yolo", () => {
    const launch = (args: string[]) => ({ args, env: {} });
    expect(toMemberDefinition({ ...base, program: "codex", launch: launch(["--yolo"]) }, null, true).params.args).toEqual([HOME_ARG, "codex", "--yolo"]);
    expect(toMemberDefinition({ ...base, program: "codex", launch: launch(["--dangerously-bypass-approvals-and-sandbox"]) }, null, true).params.args)
      .toEqual([HOME_ARG, "codex", "--dangerously-bypass-approvals-and-sandbox"]);
  });

  it("adds nothing while the setting is off", () => {
    expect(toMemberDefinition({ ...base, program: "codex" }).params.args).toEqual([HOME_ARG, "codex"]);
  });
});

describe("reserved names (C95, docs/spec/room.md#mentions)", () => {
  it("refuses a definition named or identified all, owner or clubhouse, reports it and keeps the others", async () => {
    const definitions = {
      ...DEFINITIONS,
      all: { name: "Everyone", account: "claude-main", plugin: "terminal", role: "all", cwd: "/p" },
      "x-1": { name: "Owner", account: "claude-main", plugin: "terminal", role: "x-1", cwd: "/p" },
    };
    const reported: string[] = [];
    const read = await readAgentDefinitions(roomOf(definitions).get, (text) => void reported.push(text));
    expect(read.map((definition) => definition.id)).toEqual(Object.keys(DEFINITIONS).sort());
    expect(reported).toEqual([
      "agents project data definitions: definition all uses the reserved name all",
      "agents project data definitions: definition x-1 uses the reserved name Owner",
    ]);
  });
});

describe("startFolders", () => {
  const definition: AgentDefinition = { id: "d", name: "D", account: "a", plugin: "terminal", program: "claude", home: CLAUDE_HOME, launch: null, role: "r", cwd: "/work" };

  it("lists the start folder and each folder of --add-dir in the launch arguments, once", () => {
    expect(startFolders(definition, "/work")).toEqual(["/work"]);
    expect(startFolders({ ...definition, launch: { args: ["--add-dir", "/a", "/b", "--verbose", "--add-dir", "/m"], env: {} } }, "/tree"))
      .toEqual(["/tree", "/a", "/b", "/m"]);
    expect(startFolders({ ...definition, launch: { args: ["--add-dir=/a", "--add-dir", "/work"], env: {} } }, "/work")).toEqual(["/work", "/a"]);
  });

  it("refuses a folder of --add-dir that is not an absolute path, because its trust would name another folder", () => {
    expect(() => startFolders({ ...definition, launch: { args: ["--add-dir", "rel"], env: {} } }, "/work")).toThrow("definition d: --add-dir rel is not an absolute path");
  });
});
