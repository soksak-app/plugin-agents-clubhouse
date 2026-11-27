// The agent definitions of the room, read from the stored data of the agents plugin (agents docs/spec/definitions.md): the key
// definitions holds each definition with {name, account, plugin, role, cwd}, the key accounts holds each account with {id, name, kind},
// and the key account-folder holds the folder of the account homes. Program and arguments are not stored: each definition resolves to the
// kind of its account, started through env in the home of the account, so the CLI uses the login of that account
// (agents docs/spec/definitions.md#resolution). The room names no plugin in its code; plugin comes from each definition. A stored value of
// another form is refused with an explicit error that names the agents project data and the key.
import { memberLaunch } from "./isolation";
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
  // The configuration home of the account, {variable, folder}, with folder <account-folder>/<account id>.
  home: { variable: string; folder: string };
  // The launch of a definition that a maker group listed: the arguments and variables of a session of the maker folder, or null.
  launch: { args: string[]; env: Record<string, string> } | null;
  role: string;
  cwd: string;
}

// Reads the key of the agents plugin through get; the room passes the read of runtime.data.get with plugin agents (F1075).
export type AgentDataGet = (key: string) => Promise<unknown>;

const WHERE = "agents project data";
const DEFINITION_MEMBERS = ["account", "cwd", "name", "plugin", "role"];
// The agents plugin stores maker with launch on a definition that the listing of a maker group stored (agents docs/spec/definitions.md).
const DEFINITION_OPTIONAL = ["maker", "launch"];
const ACCOUNT_MEMBERS = ["id", "kind", "name"];
const KINDS = Object.keys(HOME_VARIABLE);
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

// Whether a value is {args, env}: args a list of text and env an object of variable name to text.
function isLaunch(value: unknown): value is { args: string[]; env: Record<string, string> } {
  return isRecord(value) && sameMembers(value, ["args", "env"]) && Array.isArray(value.args) && value.args.every((arg) => typeof arg === "string")
    && isRecord(value.env) && Object.entries(value.env).every(([name, text]) => VARIABLE.test(name) && typeof text === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sameMembers(record: Record<string, unknown>, members: string[]): boolean {
  const keys = Object.keys(record).sort();
  return keys.length === members.length && keys.every((key, i) => key === members[i]);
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
  const ids = new Set<string>();
  const names = new Set<string>();
  accounts.forEach((account, index) => {
    if (!isRecord(account) || !sameMembers(account, ACCOUNT_MEMBERS)) throw new Error(`${WHERE} accounts: account ${index} must have the members id, kind and name only`);
    if (typeof account.id !== "string" || typeof account.name !== "string") throw new Error(`${WHERE} accounts: account ${index} id and name must be text`);
    if (typeof account.kind !== "string" || !KINDS.includes(account.kind)) throw new Error(`${WHERE} accounts: account ${index} kind must be claude or codex`);
    if (ids.has(account.id)) throw new Error(`${WHERE} accounts: account ${index} repeats the id ${account.id}`);
    if (names.has(account.name)) throw new Error(`${WHERE} accounts: account ${index} repeats the name ${account.name}`);
    ids.add(account.id);
    names.add(account.name);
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
      throw new Error(`${WHERE} definitions: definition ${id} launch must be {args, env} with args a list of text and env an object of variable name to text`);
    }
    const account = (accounts as Record<string, unknown>[]).find((entry) => entry.id === record.account);
    // The settings window removes an account without reading the definitions, so only the definition of a removed account is refused.
    if (account === undefined) {
      report(`${WHERE}: definition ${id} uses account ${String(record.account)} that is not defined`);
      return null;
    }
    if (accountFolder === null) throw new Error(`${WHERE} account-folder: the value is null, so definition ${id} cannot resolve the home of account ${String(record.account)}`);
    const kind = account.kind as Kind;
    return {
      id,
      name: record.name as string,
      account: record.account as string,
      plugin: record.plugin as string,
      program: kind,
      home: { variable: HOME_VARIABLE[kind], folder: `${accountFolder}/${account.id as string}` },
      launch: isLaunch(record.launch) ? { args: [...record.launch.args], env: { ...record.launch.env } } : null,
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

// The flag of each program that accepts every request without asking, with the flags of the same meaning: the room starts a program
// without a shell, so an alias or a shell function of the person that adds such a flag does not apply, and Codex refuses a repeated
// --yolo (docs/spec/room.md#accept-all).
const ACCEPT_ALL: Record<Kind, { add: string; same: string[] }> = {
  claude: { add: "--dangerously-skip-permissions", same: ["--dangerously-skip-permissions"] },
  codex: { add: "--yolo", same: ["--yolo", "--dangerously-bypass-approvals-and-sandbox"] },
};

// The arguments that the setting acceptAll adds for the program: none when the arguments hold a flag of the same meaning.
function acceptAllArgs(program: Kind, args: readonly string[]): string[] {
  const flag = ACCEPT_ALL[program];
  return flag.same.some((one) => args.includes(one)) ? [] : [flag.add];
}

// The program and arguments that start the CLI with args: through env, with the home variable of the account first, so the member uses its
// login, then the variables of the launch of a maker definition sorted by name (agents docs/spec/definitions.md#resolution).
function homeLaunch(definition: AgentDefinition, args: string[]): { program: string; args: string[] } {
  const env = definition.launch?.env ?? {};
  const variables = [`${definition.home.variable}=${definition.home.folder}`, ...Object.keys(env).sort().map((name) => `${name}=${env[name]}`)];
  return { program: "env", args: [...variables, definition.program, ...args] };
}

// The member of the room for a definition: the session opens with the terminal's start values of the definition (program, arguments,
// the directory of the definition and its role), and the plugin that runs the session is the one of the definition. A Claude Code member
// whose definition has an agent file starts with `--agent <agent>`, so it runs with the instructions and tools of that agent (C101). The
// resume arguments come last, so `resume --last` of Codex follows every option (docs/spec/room.md#conversation-resume).
export function toMemberDefinition(definition: AgentDefinition, agent: string | null = null, acceptAll = false, resume: readonly string[] = []): MemberDefinition {
  // The arguments of the launch of a maker definition (agents docs/spec/definitions.md#resolution).
  const launched = memberLaunch(definition.program, definition.launch?.args ?? []).args;
  const args = acceptAll ? [...launched, ...acceptAllArgs(definition.program, launched)] : launched;
  return {
    id: definition.id,
    name: definition.name,
    plugin: definition.plugin,
    params: { ...homeLaunch(definition, [...(agent === null ? args : [...args, "--agent", agent]), ...resume]), directory: definition.cwd, role: definition.role },
    cwd: definition.cwd,
  };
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
