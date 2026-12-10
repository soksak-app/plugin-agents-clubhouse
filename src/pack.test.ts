// The release contract of the room: the view page and its bundle are the only runtime files, the ACP dependency is gone, and
// plugin.json declares the statuses, commands, elements and project data that the page registers.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");
const pkg = JSON.parse(read("package.json")) as { engines?: Record<string, string>; files: string[]; dependencies?: Record<string, string>; devDependencies: Record<string, string> };
const manifest = JSON.parse(read("plugin.json")) as {
  dependencies?: Record<string, string>;
  surface: { composition: { kind: string; page: string } };
  exposes: { commands: { name: string; params: { properties?: Record<string, unknown> } }[]; element: { name: string }[]; status: { name: string }[] };
};

describe("core range", () => {
  // The room declares the core range of the view component kit (C205): core 0.0.76 is the first release that serves @soksak/plugin-api/ui.
  it("declares engines.soksak ^0.0.76", () => {
    expect(pkg.engines).toEqual({ soksak: "^0.0.76" });
  });
});

describe("first start program", () => {
  // pnpm pack keeps the execute bit only of a file that bin names, and core installs a plugin: program only with that bit (C104).
  it("declares bin/first-start.mjs as the program of member-start, ships it and names it in bin", () => {
    const programs = (manifest as unknown as { programs: Record<string, { program: string }> }).programs;
    expect(programs["member-start"]!.program).toBe("plugin:bin/first-start.mjs");
    expect(programs["team-worktree"]).toBeUndefined();
    // C148 (docs/spec/room.md#worktrees): the worktree commands of the same program.
    expect(programs["member-worktree-remove"]).toBeUndefined();
    for (const name of ["member-worktree", "member-root", "member-memory", "member-check"]) expect(programs[name]!.program).toBe("plugin:bin/first-start.mjs");
    expect(pkg.files).toContain("bin/first-start.mjs");
    expect(Object.values((pkg as unknown as { bin: Record<string, string> }).bin)).toEqual(["bin/first-start.mjs"]);
  });
});

// The hosts compile each argument pattern of a program with RE2 (Go regexp), whose repeat count is at most 1000; a larger count makes the
// host refuse the whole plugin, although the JavaScript validator accepts it (C152).
describe("program argument patterns", () => {
  it("use no repeat count above 1000", () => {
    const programs = (manifest as unknown as { programs: Record<string, { args: unknown[] }> }).programs;
    const counts = Object.values(programs)
      .flatMap((one) => one.args)
      .flatMap((arg) => (typeof arg === "object" && arg !== null && "pattern" in arg ? [String((arg as { pattern: string }).pattern)] : []))
      .flatMap((pattern) => [...pattern.matchAll(/\{(\d+)(?:,(\d*))?\}/g)].flatMap((match) => [Number(match[1]), Number(match[2] || 0)]));
    expect(counts.filter((count) => count > 1000)).toEqual([]);
  });
});

// The home of an account is the home that core names: <shared root>/agents/<id>, with id an identifier of core (^[a-z0-9_-]{1,40}$,
// core F2002, agents A190). The host refuses a run whose argument the declared pattern does not match, so each home that core names on
// each system must match the home argument of claude-status, codex-status and member-start, and the earlier layout and an identifier
// that core refuses must not (C222, docs/spec/room.md#login).
describe("account home patterns (C222)", () => {
  const programs = (manifest as unknown as { programs: Record<string, { args: (string | { pattern: string })[] }> }).programs;
  const homeArg = (name: string, index: number, prefix: string): ((home: string) => boolean) => {
    const arg = programs[name]!.args[index];
    const pattern = new RegExp(`^(?:${typeof arg === "string" ? arg : arg.pattern})$`);
    return (home) => pattern.test(`${prefix}${home}`);
  };
  const checks = [homeArg("claude-status", 0, "CLAUDE_CONFIG_DIR="), homeArg("codex-status", 0, "CODEX_HOME="), homeArg("member-start", 1, "")];
  const roots = ["/Users/p/Library/Application Support/soksak/accounts", "/home/p/.local/share/soksak/accounts", "/run/user data/soksak/accounts"];
  const accepted = ["a", "9", "_", "-", "work_2-b", "claude-main", "a".repeat(40)];
  const refused = ["", "Account", "a.b", "a/b", "../x", "a".repeat(41)];

  it("accepts each home that core names and refuses the identifiers that core refuses", () => {
    for (const check of checks) {
      for (const root of roots) {
        for (const id of accepted) expect(check(`${root}/agents/${id}`), `${root}/agents/${id}`).toBe(true);
        for (const id of refused) expect(check(`${root}/agents/${id}`), `${root}/agents/${id}`).toBe(false);
      }
    }
  });

  it("refuses the earlier layout and the home of another plugin", () => {
    for (const check of checks) {
      expect(check("/Users/p/Library/Application Support/soksak/plugin-data/agents/accounts/claude-main")).toBe(false);
      expect(check("/Users/p/Library/Application Support/soksak/accounts/terminal/claude-main")).toBe(false);
    }
  });
});

// C224 (docs/spec/room.md#commands): message.send answers with the entry of the owner line before the conversation ends, so its declared
// result is {entry} and its description sends the caller to the conversation status for the replies.
describe("message.send result (C224)", () => {
  it("declares the result {entry} and names the conversation status for the replies", () => {
    const send = (manifest.exposes.commands as unknown as { name: string; description: string; result: unknown }[]).find((command) => command.name.endsWith(".message.send"))!;
    expect(send.result).toEqual({ type: "object", properties: { entry: { type: "integer" } }, required: ["entry"] });
    expect(send.description).toContain("soksak-plugin-agents-clubhouse.conversation");
    expect(send.description).not.toContain("after the whole conversation");
  });
});

describe("release files", () => {
  it("lists the room tree and the service page with its bundle in the files of package.json (C263)", () => {
    expect(pkg.files).toEqual(expect.arrayContaining(["plugin.json", "ui/room.json", "ui/service.html", "ui/service.js"]));
  });

  it("serves the service bundle from the service page, which exists in the repository (C263)", () => {
    expect((manifest as unknown as { service: { page: string } }).service.page).toBe("ui/service.html");
    expect(read("ui/service.html")).toContain('src="./service.js"');
  });

  it("builds only the service bundle from src/service.ts into ui/service.js, with no room page (C264)", () => {
    expect(read("build.mjs")).toContain('outfile: "ui/service.js"');
    expect(read("build.mjs")).toContain('entryPoints: ["src/service.ts"]');
    expect(read("build.mjs")).not.toContain("src/main.ts");
    expect(read("package.json")).not.toContain("ui/clubhouse");
  });
});

describe("message.send declaration (C159, docs/spec/room.md#mood)", () => {
  // The send button and the input run message.send with {text, mood}, so its params declare mood, and mention.insert keeps its result {text}.
  it("declares mood among the params of message.send and in no other command", () => {
    const send = manifest.exposes!.commands!.find((one) => one.name.endsWith(".message.send"))!;
    expect(Object.keys(send.params.properties ?? {})).toEqual(["text", "mood"]);
    const others = manifest.exposes!.commands!.filter((one) => one !== send && JSON.stringify(one).includes('"mood":{"type":"string","enum"'));
    expect(others.map((one) => one.name)).toEqual([]);
  });

  // C228: the composer has no mood choice; the mood is the setting mood of the room, so no element mood is declared.
  it("declares no mood element of the composer", () => {
    const names = (manifest.exposes as unknown as { element: { name: string }[] }).element.map((one) => one.name);
    expect(names).not.toContain("soksak-plugin-agents-clubhouse.mood");
  });
});

describe("ACP removal", () => {
  // The only dependency is the package of the agents plugin, whose data the room reads (core F1074); no ACP plugin is named. The room
  // reads the leader of a group, which the stored groups hold from agents 0.0.10 (A54, C157); the launch of a member needs agents 0.0.13 (C172), and the delivery reads the items of agents 0.0.22 (C206).
  it("declares the agents plugin with group leaders as its only dependency and no ACP package", () => {
    expect(manifest.dependencies ?? {}).toEqual({ "@soksak/plugin-agents": ">=0.0.22" });
    expect(Object.keys(pkg.devDependencies)).not.toContain("@agentclientprotocol/sdk");
  });

  it("has no ACP transport source", () => {
    expect(existsSync(join(root, "src/engine.ts"))).toBe(false);
    expect(existsSync(join(root, "src/room/acp-shapes.ts"))).toBe(false);
  });

  it("exposes no ask, converse or send command, and declares the arrangement, check, conversation, memory, members, view and transport statuses", () => {
    const names = manifest.exposes.commands.map((c) => c.name);
    for (const removed of ["ask", "converse", "send"]) {
      expect(names).not.toContain(`soksak-plugin-agents-clubhouse.${removed}`);
    }
    expect(manifest.exposes.status.map((s) => s.name)).toEqual([
      "soksak-plugin-agents-clubhouse.arrangement",
      "soksak-plugin-agents-clubhouse.check",
      "soksak-plugin-agents-clubhouse.conversation",
      // C248: the memory status (docs/spec/room.md#memory-status).
      "soksak-plugin-agents-clubhouse.memory",
      "soksak-plugin-agents-clubhouse.members",
      "soksak-plugin-agents-clubhouse.view",
      "soksak-plugin-agents-clubhouse.transport",
    ]);
  });
});

describe("the conversation bound (docs/spec/room.md#conversation)", () => {
  // C196: the room has no turn limit; the owner ends a conversation with conversation.stop.
  it("declares no turn limit setting, and declares the stop command and the stop button", () => {
    const full = JSON.parse(read("plugin.json"));
    const items = full.settings.flatMap((page: { sections: { items: { key?: string }[] }[] }) => page.sections.flatMap((section) => section.items));
    expect(items.map((item: { key?: string }) => item.key)).not.toContain("conversationTurns");
    expect(manifest.exposes.commands.map((c) => c.name)).toContain("soksak-plugin-agents-clubhouse.conversation.stop");
    expect(manifest.exposes.commands.map((c) => c.name)).toContain("soksak-plugin-agents-clubhouse.conversation.resume");
    expect(manifest.exposes.element.map((e) => e.name)).toContain("soksak-plugin-agents-clubhouse.stop");
  });
});
