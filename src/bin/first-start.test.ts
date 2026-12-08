// The first start program (docs/spec/room.md#first-start) against a real git repository, a real home folder and a real Claude Code
// configuration file in a temporary folder.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "./first-start";

// The folders that the tests created; each test removes its folder when it ends, also when an assertion fails.
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function setup({ commit = true }: { commit?: boolean } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "first-start-")));
  folders.push(base);
  const home = join(base, "home");
  const repo = join(base, "project");
  mkdirSync(home);
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  if (commit) git("commit", "-q", "--allow-empty", "-m", "init");
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ numStartups: 3, projects: { "/other": { hasTrustDialogAccepted: true } } }));
  return { home, repo, git };
}

const config = (home: string) => JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));

describe("first-start start", () => {
  // The configuration folder of an account home as the agents plugin creates it: an empty folder (agents docs/spec/definitions.md#account-homes).
  function accountHome(base: string): string {
    const folder = join(base, "accounts", "claude-main");
    mkdirSync(folder, { recursive: true });
    return folder;
  }

  it("ends the first-start steps and trusts the folder in the configuration file of the account home, not of the person", async () => {
    const { home, repo } = setup();
    const account = accountHome(home);
    expect(await run(["start", account, repo], home, {})).toEqual({ root: repo, changed: true });
    expect(JSON.parse(readFileSync(join(account, ".claude.json"), "utf8"))).toEqual({
      hasCompletedOnboarding: true,
      claudeInChromeDefaultEnabled: false,
      projects: { [repo]: { hasTrustDialogAccepted: true } },
    });
    expect(config(home)).toEqual({ numStartups: 3, projects: { "/other": { hasTrustDialogAccepted: true } } });
  });

  it("writes each missing value alone and keeps the other members, so any one of the first-start questions is answered", async () => {
    const { home, repo } = setup();
    const account = accountHome(home);
    const maker = join(home, "maker");
    mkdirSync(maker);
    writeFileSync(join(account, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, claudeInChromeDefaultEnabled: true, userID: "u", projects: { [repo]: { hasTrustDialogAccepted: true, allowedTools: [] } } }));
    expect(await run(["start", account, repo], home, {})).toEqual({ root: repo, changed: false });
    expect(await run(["start", account, maker], home, {})).toEqual({ root: maker, changed: true });
    expect(JSON.parse(readFileSync(join(account, ".claude.json"), "utf8"))).toEqual({
      hasCompletedOnboarding: true,
      claudeInChromeDefaultEnabled: true,
      userID: "u",
      projects: { [repo]: { hasTrustDialogAccepted: true, allowedTools: [] }, [maker]: { hasTrustDialogAccepted: true } },
    });
    writeFileSync(join(account, ".claude.json"), JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: true } } }));
    expect(await run(["start", account, repo], home, {})).toEqual({ root: repo, changed: true });
    expect(JSON.parse(readFileSync(join(account, ".claude.json"), "utf8"))).toMatchObject({ hasCompletedOnboarding: true, claudeInChromeDefaultEnabled: false });
  });

  it("refuses a relative configuration folder or folder and a configuration file that is not a JSON object", async () => {
    const { home, repo } = setup();
    const account = accountHome(home);
    await expect(run(["start", "accounts", repo], home, {})).rejects.toThrow("configuration folder must be an absolute path");
    await expect(run(["start", account, "project"], home, {})).rejects.toThrow("folder must be an absolute path");
    writeFileSync(join(account, ".claude.json"), "[]");
    await expect(run(["start", account, repo], home, {})).rejects.toThrow(`${join(account, ".claude.json")} is not a JSON object`);
  });
});

// C148 (docs/spec/room.md#worktrees): the worktree of a member of a room, on a real repository.
describe("first-start worktree and remove", () => {
  const branch = "clubhouse/tab-1/dev-1";
  const worktreeOf = (home: string, repo: string) => {
    const hash = createHash("sha256").update(repo).digest("hex").slice(0, 8);
    return join(home, "soksak", "worktrees", `project-${hash}`, "tab-1", "dev-1");
  };

  it("creates the worktree on the room branch from the main checkout, names the integration branch, and keeps it when run again", async () => {
    const { home, repo, git } = setup();
    mkdirSync(join(repo, "sub"));
    const worktree = worktreeOf(home, repo);
    const answer = { root: repo, worktree, branch, integration: "main" };
    expect(await run(["worktree", join(repo, "sub"), "tab-1", "dev-1"], home, {})).toEqual(answer);
    expect(git("worktree", "list", "--porcelain")).toContain(`worktree ${worktree}\nHEAD`);
    expect(git("rev-parse", branch)).toBe(git("rev-parse", "main"));
    expect(await run(["worktree", repo, "tab-1", "dev-1"], home, {})).toEqual(answer);
  });

  it("answers no worktree for a folder outside git, and refuses a branch of the room without its worktree and a checkout on no branch", async () => {
    const { home, repo, git } = setup();
    const plain = join(home, "plain");
    mkdirSync(plain);
    expect(await run(["worktree", plain, "tab-1", "dev-1"], home, {})).toEqual({ worktree: null });
    git("branch", branch);
    await expect(run(["worktree", repo, "tab-1", "dev-1"], home, {})).rejects.toThrow(`branch ${branch} exists and is not the worktree of the room`);
    git("branch", "-D", branch);
    git("checkout", "-q", "--detach");
    await expect(run(["worktree", repo, "tab-1", "dev-1"], home, {})).rejects.toThrow(`the main checkout ${repo} is on no branch`);
    await expect(run(["worktree", repo, "tab-1", "../x"], home, {})).rejects.toThrow("member must match");
  });

  // C237: a repository whose integration branch has no commit yet, as `git init` leaves it. `git worktree add` needs a commit to start
  // the branch of the room from and failed with `fatal: invalid reference: HEAD` (proof rd3).
  it("starts the history of a repository without a commit with one empty commit, without touching the index or the files (C237)", async () => {
    const { home, repo, git } = setup({ commit: false });
    writeFileSync(join(repo, "staged.txt"), "staged\n");
    writeFileSync(join(repo, "loose.txt"), "loose\n");
    git("add", "staged.txt");
    const worktree = worktreeOf(home, repo);
    expect(await run(["worktree", repo, "tab-1", "dev-1"], home, {})).toEqual({ root: repo, worktree, branch, integration: "main" });
    expect(git("log", "--format=%s", "main")).toBe("chore: Start the history of the repository");
    expect(git("rev-parse", "main^{tree}")).toBe(git("hash-object", "-t", "tree", "/dev/null"));
    expect(git("rev-parse", branch)).toBe(git("rev-parse", "main"));
    // The person's staged and untracked files stay as they were.
    expect(git("status", "--porcelain")).toBe("A  staged.txt\n?? loose.txt");
    // A second member starts from the same commit, so the merge order of the worktree line joins both branches.
    expect(await run(["worktree", repo, "tab-1", "dev-2"], home, {})).toMatchObject({ branch: "clubhouse/tab-1/dev-2" });
    expect(git("rev-parse", "clubhouse/tab-1/dev-2")).toBe(git("rev-parse", "main"));
    expect(git("rev-list", "--count", "main")).toBe("1");
  });

  it("has no remove command, because the leader cleans up a member through the conversation (C155)", async () => {
    const { repo, home } = setup();
    await expect(run(["remove", repo, "tab-1", "dev-1", "main"], home, {})).rejects.toThrow('command must be start, worktree, root, memory or check, got "remove"');
  });

});

describe("first-start root (C148)", () => {
  it("names the root of the main checkout of a folder, from a worktree too, and null outside git", async () => {
    const { home, repo } = setup();
    mkdirSync(join(repo, "sub"));
    expect(await run(["root", join(repo, "sub")], home, {})).toEqual({ root: repo });
    const { worktree } = (await run(["worktree", repo, "tab-1", "dev-1"], home, {})) as { worktree: string };
    expect(await run(["root", worktree], home, {})).toEqual({ root: repo });
    const plain = join(home, "plain");
    mkdirSync(plain);
    expect(await run(["root", plain], home, {})).toEqual({ root: null });
  });
});

// C143-3 (docs/spec/room.md#memory): the memory of a project in the folder of a member, tracked by git with union merges.
describe("first-start memory", () => {
  it("commits the memory in each worktree, so two members that start it at once and append to one monthly log merge without a conflict", async () => {
    const { home, repo, git } = setup();
    const trees: string[] = [];
    for (const member of ["dev-1", "dev-2"]) trees.push(((await run(["worktree", repo, "tab-1", member], home, {})) as { worktree: string }).worktree);
    for (const tree of trees) {
      expect(await run(["memory", tree], home, {})).toEqual({ memory: join(tree, ".memory"), indexLines: 1 });
      expect(await run(["memory", tree], home, {})).toEqual({ memory: join(tree, ".memory"), indexLines: 1 });
      expect(readFileSync(join(tree, ".gitattributes"), "utf8")).toBe(".memory/index.md merge=union\n.memory/log/*.md merge=union\n");
      expect(git("-C", tree, "status", "--porcelain")).toBe("");
    }
    const log = (tree: string, line: string) => {
      mkdirSync(join(tree, ".memory", "log"), { recursive: true });
      appendFileSync(join(tree, ".memory", "log", "2026-11.md"), line);
      appendFileSync(join(tree, ".memory", "index.md"), line);
      git("-C", tree, "add", ".memory");
      git("-C", tree, "commit", "-q", "-m", "log");
    };
    log(trees[0], "## a @one: first\n");
    git("merge", "-q", "--ff-only", "clubhouse/tab-1/dev-1");
    log(trees[1], "## b @two: second\n");
    git("-C", trees[1], "merge", "-q", "--no-edit", "main");
    git("merge", "-q", "--ff-only", "clubhouse/tab-1/dev-2");
    // The union driver keeps the lines of both branches, those of the merging branch first, so the order follows the merges.
    expect(readFileSync(join(repo, ".memory", "log", "2026-11.md"), "utf8").split("\n").sort()).toEqual(["", "## a @one: first", "## b @two: second"]);
    expect(readFileSync(join(repo, ".memory", "index.md"), "utf8").split("\n").sort()).toEqual(["", "# Memory index", "## a @one: first", "## b @two: second"]);
    expect(await run(["memory", repo], home, {})).toEqual({ memory: join(repo, ".memory"), indexLines: 3 });
  });

  it("creates the memory in a folder outside git without .gitattributes", async () => {
    const { home } = setup();
    const plain = join(home, "plain");
    mkdirSync(plain);
    expect(await run(["memory", plain], home, {})).toEqual({ memory: join(plain, ".memory"), indexLines: 1 });
    expect(existsSync(join(plain, ".memory", "index.md"))).toBe(true);
    expect(existsSync(join(plain, ".gitattributes"))).toBe(false);
  });
});

// C152 (docs/spec/room.md#check): the folder and the program of a member before its session opens.
describe("first-start check", () => {
  it("answers null for an existing folder and a program found in PATH or by its path", async () => {
    const { home, repo } = setup();
    expect(await run(["check", repo, "git"], home, { PATH: "/usr/bin:/bin" })).toEqual({ folder: null, cli: null });
    expect(await run(["check", repo, "/bin/sh"], home, { PATH: "" })).toEqual({ folder: null, cli: null });
  });

  it("names a missing folder, a file that is no folder, a program not in PATH and a file that is not executable", async () => {
    const { home, repo } = setup();
    const file = join(home, "file.txt");
    writeFileSync(file, "x");
    expect(await run(["check", join(home, "gone"), "no-such-cli-c152"], home, { PATH: "/usr/bin:/bin" })).toEqual({
      folder: `${join(home, "gone")} does not exist`,
      cli: "the program no-such-cli-c152 is not found in PATH",
    });
    expect(await run(["check", file, file], home, { PATH: "/usr/bin" })).toEqual({
      folder: `${file} is not a folder`,
      cli: `the program ${file} is not an executable file`,
    });
    expect(await run(["check", repo, "git"], home, { PATH: "" })).toEqual({ folder: null, cli: "the program git is not found in PATH" });
  });
});

describe("first-start commands", () => {
  it("refuses another command", async () => {
    const { home, repo } = setup();
    await expect(run(["add", repo, "dev-1"], home, {})).rejects.toThrow('command must be start, worktree, root, memory or check, got "add"');
  });
});
