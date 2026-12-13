// The agent definitions of the room, read from the stored data of the agents plugin (agents docs/spec/definitions.md): the key
// definitions holds each definition with {name, account, plugin, role, cwd}, the key accounts holds each account with {id, kind}, or with
// {id, kind, models} for an account of a custom provider, the key account-folder holds the folder of the account homes, and the key
// providers holds the providers of agents with their interface. Program and
// arguments are not stored: each definition resolves to the kind of its account (the interface CLI for a provider), started through env in
// the home of the account, so the CLI uses the login of that account
// (agents docs/spec/definitions.md#resolution). The room names no plugin in its code; plugin comes from each definition. A stored value of
// another form is refused with an explicit error that names the agents project data and the key.
import type { MemberDefinition } from "./summon";

// The kinds of account and the program of each, which is also the name of the CLI.
export type Kind = "claude" | "codex";
// The variable that holds the configuration home of each CLI (agents docs/spec/definitions.md#account-homes).
const HOME_VARIABLE: Record<Kind, string> = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };

export interface AgentDefinition {
  id: string;
  name: string;
  account: string;
  plugin: string;
  // The kind of the account, which is the program of the session.
  program: Kind;
  // The custom provider of the account, or null for an account of a kind. An account of a provider holds a key and no login, so the room
  // runs no login check for it (docs/spec/room.md#login).
  provider: string | null;
  // The configuration home of the account, {variable, folder}, with folder <account-folder>/<account id>.
  home: { variable: string; folder: string };
  // The launch of a definition that a maker group listed: the arguments and variables of a session of the maker folder and its secret
  // variables, each the plugin and the setting key that holds its value (agents A75), or null.
  launch: Launch | null;
  role: string;
  cwd: string;
}

// Reads the key of the agents plugin through get; the room passes the read of runtime.data.get with plugin agents (F1075).
export type AgentDataGet = (key: string) => Promise<unknown>;

const WHERE = "agents project data";
const DEFINITION_MEMBERS = ["account", "cwd", "name", "plugin", "role"];
// The agents plugin stores maker with launch on a definition that the listing of a maker group stored (agents docs/spec/definitions.md).
const DEFINITION_OPTIONAL = ["maker", "launch"];
const ACCOUNT_MEMBERS = ["id", "kind"];
// An account of a custom provider holds its model mapping too (agents docs/spec/definitions.md#providers).
const PROVIDER_MEMBERS = ["id", "kind", "models"];
const KINDS = Object.keys(HOME_VARIABLE);
// The providers that agents stores as the plugin data key providers, each with the interface whose CLI runs its accounts (agents
// docs/spec/definitions.md#providers). The room reads them and keeps no table of its own. Agents stores them at each start of its service,
// so before that start there is no value: the accounts of those providers are then refused through report, naming the account and the provider.
// A value of another form is refused, so the room never guesses an interface.
function storedProvidersOf(value: unknown): Map<string, Kind> {
  const list = value ?? [];
  if (!Array.isArray(list) || !list.every((entry) => isRecord(entry) && sameMembers(entry, ["id", "interface"]) && typeof entry.id === "string"
    && typeof entry.interface === "string" && KINDS.includes(entry.interface))) {
    throw new Error(`${WHERE} providers: the value is not a list of {id, interface} with interface claude or codex`);
  }
  return new Map(list.map((entry) => [entry.id as string, entry.interface as Kind]));
}
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

// The launch that the agents plugin stores on a definition of a maker group (agents docs/spec/makers.md, A75).
export type Launch = { args: string[]; env: Record<string, string>; secrets: Record<string, { plugin: string; key: string }> };

// Whether a value is {args, env, secrets}: args a list of text, env an object of variable name to text and secrets an object of variable
// name to {plugin, key} texts, the form that the agents plugin checks when it stores a launch (agents ui/definition-records.js).
function isLaunch(value: unknown): value is Launch {
  return isRecord(value) && sameMembers(value, ["args", "env", "secrets"]) && Array.isArray(value.args) && value.args.every((arg) => typeof arg === "string")
    && isRecord(value.env) && Object.entries(value.env).every(([name, text]) => VARIABLE.test(name) && typeof text === "string")
    && isRecord(value.secrets) && Object.entries(value.secrets).every(([name, reference]) => VARIABLE.test(name) && isRecord(reference)
      && sameMembers(reference, ["key", "plugin"]) && typeof reference.plugin === "string" && typeof reference.key === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sameMembers(record: Record<string, unknown>, members: string[]): boolean {
  const keys = Object.keys(record).sort();
  return keys.length === members.length && keys.every((key, i) => key === members[i]);
}

// Whether a value is a model mapping: a list of {alias, model} texts, in their order. The rows stay as they are, an empty row included, which
// the start refuses (agents docs/spec/definitions.md#providers); the read checks only the form.
function isModels(value: unknown): boolean {
  return Array.isArray(value) && value.every((row) => isRecord(row) && sameMembers(row, ["alias", "model"]) && typeof row.alias === "string" && typeof row.model === "string");
}

// The names that a mention or a section heading reserves (docs/spec/room.md#mentions), compared without case.
const RESERVED = ["all", "owner", "clubhouse"];

// Reads the definitions and the accounts, and resolves each definition with the kind and home of its account, in the code point order of
// its identifier. An absent key reads as no definitions and no accounts. A definition needs the folder of the accounts, so a null folder
// with a definition is refused; a definition whose account is not defined or whose name or identifier is reserved is refused through
// report, and the other definitions stay.
export async function readAgentDefinitions(get: AgentDataGet, report: (text: string) => void): Promise<AgentDefinition[]> {
  const stored = (await get("definitions")) ?? {};
  const accounts = (await get("accounts")) ?? [];
  const accountFolder = (await get("account-folder")) ?? null;
  if (!isRecord(stored)) throw new Error(`${WHERE} definitions: the value is not an object of definition identifier to {name, account, plugin, role, cwd}`);
  if (!Array.isArray(accounts)) throw new Error(`${WHERE} accounts: the value is not a list of accounts`);
  if (accountFolder !== null && (typeof accountFolder !== "string" || !accountFolder.startsWith("/"))) {
    throw new Error(`${WHERE} account-folder: the value is not an absolute folder or null`);
  }
  const providers = storedProvidersOf(await get("providers"));
  const ids = new Set<string>();
  accounts.forEach((account, index) => {
    if (!isRecord(account)) throw new Error(`${WHERE} accounts: account ${index} must have the members id and kind only`);
    const kind = account.kind;
    // A kind that is neither claude nor codex is an account of a provider: when agents has stored that provider, its form is checked; when
    // not, the definitions of the account are refused through report, below.
    if (typeof kind === "string" && !KINDS.includes(kind)) {
      if (providers.has(kind)) {
        if (!sameMembers(account, PROVIDER_MEMBERS)) throw new Error(`${WHERE} accounts: account ${index} of provider ${kind} must have the members id, kind and models only`);
        if (!isModels(account.models)) throw new Error(`${WHERE} accounts: account ${index} models must be a list of {alias, model} texts`);
      }
    } else if (!sameMembers(account, ACCOUNT_MEMBERS)) {
      throw new Error(`${WHERE} accounts: account ${index} must have the members id and kind only`);
    }
    if (typeof account.id !== "string") throw new Error(`${WHERE} accounts: account ${index} id must be text`);
    if (ids.has(account.id)) throw new Error(`${WHERE} accounts: account ${index} repeats the id ${account.id}`);
    ids.add(account.id);
  });
  const definitions = Object.keys(stored).sort().map((id) => {
    const record = stored[id];
    const required = isRecord(record) ? Object.keys(record).filter((key) => !DEFINITION_OPTIONAL.includes(key)) : [];
    const shaped = isRecord(record) && sameMembers(Object.fromEntries(required.map((key) => [key, record[key]])), DEFINITION_MEMBERS);
    const texts = shaped && Object.entries(record).every(([key, value]) => key === "launch" || typeof value === "string");
    if (!shaped || !texts || Object.hasOwn(record, "maker") !== Object.hasOwn(record, "launch")) {
      throw new Error(`${WHERE} definitions: definition ${id} must have the members account, cwd, name, plugin and role, and maker with launch or neither`);
    }
    if (Object.hasOwn(record, "launch") && !isLaunch(record.launch)) {
      throw new Error(`${WHERE} definitions: definition ${id} launch must be {args, env, secrets} with args a list of text, env an object of variable name to text and secrets an object of variable name to {plugin, key} texts`);
    }
    const account = (accounts as Record<string, unknown>[]).find((entry) => entry.id === record.account);
    // The settings window removes an account without reading the definitions, so only the definition of a removed account is refused.
    if (account === undefined) {
      report(`${WHERE}: definition ${id} uses account ${String(record.account)} that is not defined`);
      return null;
    }
    if (accountFolder === null) throw new Error(`${WHERE} account-folder: the value is null, so definition ${id} cannot resolve the home of account ${String(record.account)}`);
    // An account of a provider runs the CLI of the interface of its provider, in the home of the account (agents docs/spec/definitions.md#providers).
    const kind = account.kind as string;
    const provider = KINDS.includes(kind) ? null : kind;
    const program = provider === null ? (kind as Kind) : providers.get(provider);
    if (program === undefined) {
      report(`${WHERE}: account ${String(account.id)} uses the provider ${kind} that agents has not stored`);
      return null;
    }
    return {
      id,
      name: record.name as string,
      account: record.account as string,
      plugin: record.plugin as string,
      program,
      provider,
      home: { variable: HOME_VARIABLE[program], folder: `${accountFolder}/${account.id as string}` },
      launch: isLaunch(record.launch)
        ? {
            args: [...record.launch.args],
            env: { ...record.launch.env },
            secrets: Object.fromEntries(Object.entries(record.launch.secrets).map(([name, { plugin, key }]) => [name, { plugin, key }])),
          }
        : null,
      role: record.role as string,
      cwd: record.cwd as string,
    };
  });
  return definitions.filter((definition): definition is AgentDefinition => definition !== null).filter((definition) => {
    const reserved = [definition.id, definition.name].find((name) => RESERVED.includes(name.toLowerCase()));
    if (reserved !== undefined) report(`${WHERE} definitions: definition ${definition.id} uses the reserved name ${reserved}`);
    return reserved === undefined;
  });
}

// The folders that a Claude Code member works in, each once: the folder it starts in and each folder that --add-dir names in the arguments
// of its launch, whose trust Claude Code asks at the first start (docs/spec/room.md#first-start). --add-dir takes the arguments after it up
// to the next option, and --add-dir=<folder> one folder.
export function startFolders(definition: AgentDefinition, folder: string): string[] {
  const args = definition.launch?.args ?? [];
  const folders = [folder];
  let adding = false;
  for (const arg of args) {
    if (arg.startsWith("--add-dir=")) {
      folders.push(arg.slice("--add-dir=".length));
      adding = false;
    } else if (arg === "--add-dir") adding = true;
    else if (arg.startsWith("-")) adding = false;
    else if (adding) folders.push(arg);
  }
  for (const one of folders) {
    if (!one.startsWith("/")) throw new Error(`definition ${definition.id}: --add-dir ${one} is not an absolute path`);
  }
  return [...new Set(folders)];
}
