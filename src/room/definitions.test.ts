// The agent definitions that the room reads from the stored data of the agents plugin: the keys definitions, accounts and account-folder
// (agents docs/spec/definitions.md). The room resolves the program and the home of each definition from its account, with the same rule as
// the agents plugin. Reads of the other plugin go through F1075 (runtime.data.get with plugin agents); the reader gets the reads.
import { describe, expect, it } from "vitest";
import manifest from "../../plugin.json";
import { readAgentDefinitions, startFolders, type AgentDefinition } from "./definitions";

const DEFINITIONS = {
  writer: { name: "Writer", account: "codex-main", plugin: "terminal", role: "writer", cwd: "/work/docs" },
  reviewer: { name: "Reviewer", account: "claude-main", plugin: "terminal", role: "reviewer", cwd: "/work/project" },
};
const ACCOUNT_FOLDER = "/c/accounts/agents";
const ACCOUNTS = [
  { id: "claude-main", kind: "claude" },
  { id: "codex-main", kind: "codex" },
];
const CLAUDE_HOME = { variable: "CLAUDE_CONFIG_DIR", folder: "/c/accounts/agents/claude-main" };
// The providers that agents has stored as the plugin data key providers (agents docs/spec/definitions.md#providers), each with its interface.
const STORED_PROVIDERS = [
  { id: "mesh-claude", interface: "claude" },
  { id: "mesh-codex", interface: "codex" },
  { id: "claude-api", interface: "claude" },
];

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
    expect(manifest.dependencies).toEqual({ "@soksak/plugin-agents": ">=0.0.22" });
  });
});

describe("readAgentDefinitions", () => {
  it("resolves each definition with the kind of its account and the home folder of the account, in the code point order of its identifier", async () => {
    expect(await readAgentDefinitions(roomOf(DEFINITIONS).get, fail)).toEqual([
      { id: "reviewer", name: "Reviewer", account: "claude-main", plugin: "terminal", program: "claude", provider: null, home: CLAUDE_HOME, launch: null, role: "reviewer", cwd: "/work/project" },
      { id: "writer", name: "Writer", account: "codex-main", plugin: "terminal", program: "codex", provider: null, home: { variable: "CODEX_HOME", folder: "/c/accounts/agents/codex-main" }, launch: null, role: "writer", cwd: "/work/docs" },
    ]);
  });

  it("refuses an account of an earlier form, naming the account", async () => {
    for (const old of [[{ id: "claude-main", cli: "claude", args: [], env: [], home: null }], [{ id: "claude-main", name: "Claude", kind: "claude" }]]) {
      await expect(readAgentDefinitions(storeOf({ definitions: DEFINITIONS, accounts: old, "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
        "agents project data accounts: account 0 must have the members id and kind only",
      );
    }
  });

  it("accepts an account of a custom provider with its model mapping, and resolves the CLI of its interface as the program", async () => {
    const accounts = [
      ...ACCOUNTS,
      // A row with an empty alias stays in the record, so the person can finish it (agents docs/spec/definitions.md#providers).
      { id: "mesh-main", kind: "mesh-claude", models: [{ alias: "opus", model: "claude-opus" }, { alias: "", model: "" }] },
      { id: "mesh-cx", kind: "mesh-codex", models: [] },
    ];
    const definitions = {
      mesh: { name: "Mesh", account: "mesh-main", plugin: "terminal", role: "mesh", cwd: "/p" },
      "mesh-cx": { name: "MeshCodex", account: "mesh-cx", plugin: "terminal", role: "mesh-cx", cwd: "/p" },
    };
    expect(await readAgentDefinitions(storeOf({ definitions, accounts, providers: STORED_PROVIDERS, "account-folder": ACCOUNT_FOLDER }).get, fail)).toEqual([
      { id: "mesh", name: "Mesh", account: "mesh-main", plugin: "terminal", program: "claude", provider: "mesh-claude", home: { variable: "CLAUDE_CONFIG_DIR", folder: "/c/accounts/agents/mesh-main" }, launch: null, role: "mesh", cwd: "/p" },
      { id: "mesh-cx", name: "MeshCodex", account: "mesh-cx", plugin: "terminal", program: "codex", provider: "mesh-codex", home: { variable: "CODEX_HOME", folder: "/c/accounts/agents/mesh-cx" }, launch: null, role: "mesh-cx", cwd: "/p" },
    ]);
  });

  it("reads an account of the claude-api provider with the claude program in its home", async () => {
    const accounts = [{ id: "api-main", kind: "claude-api", models: [{ alias: "sonnet", model: "claude-sonnet" }] }];
    const definitions = { api: { name: "Api", account: "api-main", plugin: "terminal", role: "api", cwd: "/p" } };
    expect(await readAgentDefinitions(storeOf({ definitions, accounts, providers: STORED_PROVIDERS, "account-folder": ACCOUNT_FOLDER }).get, fail)).toEqual([
      { id: "api", name: "Api", account: "api-main", plugin: "terminal", program: "claude", provider: "claude-api", home: { variable: "CLAUDE_CONFIG_DIR", folder: "/c/accounts/agents/api-main" }, launch: null, role: "api", cwd: "/p" },
    ]);
  });

  it("refuses a provider account whose members or model mapping are of another form, and a kind that is neither a kind nor a provider", async () => {
    const read = (account: unknown) => readAgentDefinitions(storeOf({ definitions: {}, accounts: [account], providers: STORED_PROVIDERS, "account-folder": ACCOUNT_FOLDER }).get, fail);
    await expect(read({ id: "m", kind: "mesh-claude" })).rejects.toThrow("agents project data accounts: account 0 of provider mesh-claude must have the members id, kind and models only");
    await expect(read({ id: "m", kind: "mesh-claude", models: [], name: "x" })).rejects.toThrow("agents project data accounts: account 0 of provider mesh-claude must have the members id, kind and models only");
    await expect(read({ id: "m", kind: "mesh-claude", models: "opus" })).rejects.toThrow("agents project data accounts: account 0 models must be a list of {alias, model} texts");
    await expect(read({ id: "m", kind: "mesh-claude", models: [{ alias: "opus" }] })).rejects.toThrow("agents project data accounts: account 0 models must be a list of {alias, model} texts");
    await expect(read({ id: "m", kind: "claude", models: [] })).rejects.toThrow("agents project data accounts: account 0 must have the members id and kind only");
  });

  it("refuses an account whose kind is neither claude nor codex and agents has not stored, and accounts that repeat an identifier", async () => {
    const reported: string[] = [];
    const definitions = { g: { name: "G", account: "a", plugin: "terminal", role: "g", cwd: "/p" } };
    expect(await readAgentDefinitions(storeOf({ definitions, accounts: [{ id: "a", kind: "gemini" }], providers: STORED_PROVIDERS, "account-folder": ACCOUNT_FOLDER }).get, (text) => void reported.push(text))).toEqual([]);
    expect(reported).toEqual(["agents project data: account a uses the provider gemini that agents has not stored"]);
    await expect(readAgentDefinitions(storeOf({ definitions: {}, accounts: [ACCOUNTS[0], { id: "claude-main", kind: "codex" }], "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data accounts: account 1 repeats the id claude-main",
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

  it("reads only the four keys of the agents project data, and an absent key gives no definitions", async () => {
    const store = storeOf({});
    expect(await readAgentDefinitions(store.get, fail)).toEqual([]);
    expect(store.asked.sort()).toEqual(["account-folder", "accounts", "definitions", "providers"]);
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
  // Since agents A75 the launch holds secrets, each secret variable as {plugin, key} with no value (C187).
  it("reads a definition with maker and launch, and refuses maker without launch and a launch of another form (A35, C187)", async () => {
    const launch = {
      args: ["--plugin-dir", "/m/plugin", "--add-dir", "/m/plugin"],
      env: { MOAI_PLUGIN: "/m/plugin" },
      secrets: { MOAI_TOKEN: { plugin: "moai", key: "token" } },
    };
    const listed = { reviewer: { ...DEFINITIONS.reviewer, maker: "moai", launch } };
    const read = await readAgentDefinitions(roomOf(listed).get, fail);
    expect(read.map((definition) => definition.launch)).toEqual([launch]);
    const members = "agents project data definitions: definition a must have the members account, cwd, name, plugin and role, and maker with launch or neither";
    for (const record of [{ ...DEFINITIONS.reviewer, maker: "moai" }, { ...DEFINITIONS.reviewer, launch }, { ...DEFINITIONS.reviewer, maker: 1, launch }]) {
      await expect(readAgentDefinitions(roomOf({ a: record }).get, fail)).rejects.toThrow(members);
    }
    const shape =
      "agents project data definitions: definition a launch must be {args, env, secrets} with args a list of text, env an object of variable name to text and secrets an object of variable name to {plugin, key} texts";
    for (const other of [
      { args: [], env: { "1X": "a" }, secrets: {} },
      { args: [], env: {} },
      { args: [], env: {}, secrets: { "1X": { plugin: "moai", key: "token" } } },
      { args: [], env: {}, secrets: { TOKEN: { plugin: "moai" } } },
      { args: [], env: {}, secrets: { TOKEN: { plugin: "moai", key: 1 } } },
      { args: [], env: {}, secrets: [] },
    ]) {
      await expect(readAgentDefinitions(roomOf({ a: { ...DEFINITIONS.reviewer, maker: "moai", launch: other } }).get, fail)).rejects.toThrow(shape);
    }
  });

  it("refuses accounts of another form, naming the agents project data and the key", async () => {
    await expect(readAgentDefinitions(storeOf({ definitions: {}, accounts: {}, "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data accounts: the value is not a list of accounts",
    );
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
  const definition: AgentDefinition = { id: "d", name: "D", account: "a", plugin: "terminal", program: "claude", provider: null, home: CLAUDE_HOME, launch: null, role: "r", cwd: "/work" };

  it("lists the start folder and each folder of --add-dir in the launch arguments, once", () => {
    expect(startFolders(definition, "/work")).toEqual(["/work"]);
    expect(startFolders({ ...definition, launch: { args: ["--add-dir", "/a", "/b", "--verbose", "--add-dir", "/m"], env: {}, secrets: {} } }, "/tree"))
      .toEqual(["/tree", "/a", "/b", "/m"]);
    expect(startFolders({ ...definition, launch: { args: ["--add-dir=/a", "--add-dir", "/work"], env: {}, secrets: {} } }, "/work")).toEqual(["/work", "/a"]);
  });

  it("refuses a folder of --add-dir that is not an absolute path, because its trust would name another folder", () => {
    expect(() => startFolders({ ...definition, launch: { args: ["--add-dir", "rel"], env: {}, secrets: {} } }, "/work")).toThrow("definition d: --add-dir rel is not an absolute path");
  });
});

describe("readAgentDefinitions — providers stored by agents", () => {
  it("takes the program of a provider from its stored interface, with no table of its own", async () => {
    const providers = [{ id: "x-provider", interface: "codex" }];
    const accounts = [{ id: "x-main", kind: "x-provider", models: [{ alias: "m", model: "gpt" }] }];
    const definitions = { x: { name: "X", account: "x-main", plugin: "terminal", role: "x", cwd: "/p" } };
    expect(await readAgentDefinitions(storeOf({ definitions, accounts, providers, "account-folder": ACCOUNT_FOLDER }).get, fail)).toEqual([
      { id: "x", name: "X", account: "x-main", plugin: "terminal", program: "codex", provider: "x-provider", home: { variable: "CODEX_HOME", folder: "/c/accounts/agents/x-main" }, launch: null, role: "x", cwd: "/p" },
    ]);
  });

  it("refuses through report the definition of an account whose provider agents has not stored, naming both, and keeps the other definitions", async () => {
    const reported: string[] = [];
    const accounts = [...ACCOUNTS, { id: "mesh-main", kind: "mesh-claude", models: [] }];
    const definitions = { writer: DEFINITIONS.writer, mesh: { name: "Mesh", account: "mesh-main", plugin: "terminal", role: "mesh", cwd: "/p" } };
    const read = await readAgentDefinitions(storeOf({ definitions, accounts, "account-folder": ACCOUNT_FOLDER }).get, (text) => void reported.push(text));
    expect(reported).toEqual(["agents project data: account mesh-main uses the provider mesh-claude that agents has not stored"]);
    expect(read.map((definition) => definition.id)).toEqual(["writer"]);
  });

  it("refuses the definition of an account of a provider that agents has not stored, when other providers are stored", async () => {
    const reported: string[] = [];
    const accounts = [{ id: "g", kind: "gemini-api", models: [] }];
    const definitions = { g: { name: "G", account: "g", plugin: "terminal", role: "g", cwd: "/p" } };
    expect(await readAgentDefinitions(storeOf({ definitions, accounts, providers: STORED_PROVIDERS, "account-folder": ACCOUNT_FOLDER }).get, (text) => void reported.push(text))).toEqual([]);
    expect(reported).toEqual(["agents project data: account g uses the provider gemini-api that agents has not stored"]);
  });

  it("refuses a stored providers value of another form, naming the agents project data and the key", async () => {
    await expect(readAgentDefinitions(storeOf({ definitions: {}, accounts: ACCOUNTS, providers: { "mesh-claude": "claude" }, "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data providers: the value is not a list of {id, interface} with interface claude or codex",
    );
    await expect(readAgentDefinitions(storeOf({ definitions: {}, accounts: ACCOUNTS, providers: [{ id: "a", interface: "gemini" }], "account-folder": ACCOUNT_FOLDER }).get, fail)).rejects.toThrow(
      "agents project data providers: the value is not a list of {id, interface} with interface claude or codex",
    );
  });

  it("resolves the definition of a provider account once agents has stored its provider, after the start that stored nothing", async () => {
    const accounts = [{ id: "mesh-main", kind: "mesh-claude", models: [] }];
    const definitions = { mesh: { name: "Mesh", account: "mesh-main", plugin: "terminal", role: "mesh", cwd: "/p" } };
    const before: string[] = [];
    expect(await readAgentDefinitions(storeOf({ definitions, accounts, "account-folder": ACCOUNT_FOLDER }).get, (text) => void before.push(text))).toEqual([]);
    expect(before).toEqual(["agents project data: account mesh-main uses the provider mesh-claude that agents has not stored"]);
    const after = await readAgentDefinitions(storeOf({ definitions, accounts, providers: [{ id: "mesh-claude", interface: "claude" }], "account-folder": ACCOUNT_FOLDER }).get, fail);
    expect(after.map((definition) => [definition.id, definition.program, definition.provider])).toEqual([["mesh", "claude", "mesh-claude"]]);
  });

  it("reads no providers before agents has stored them, so the kind accounts still resolve", async () => {
    expect(await readAgentDefinitions(storeOf({ definitions: { writer: DEFINITIONS.writer }, accounts: ACCOUNTS, "account-folder": ACCOUNT_FOLDER }).get, fail)).toEqual([
      { id: "writer", name: "Writer", account: "codex-main", plugin: "terminal", program: "codex", provider: null, home: { variable: "CODEX_HOME", folder: "/c/accounts/agents/codex-main" }, launch: null, role: "writer", cwd: "/work/docs" },
    ]);
  });
});
