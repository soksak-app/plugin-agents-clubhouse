import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The first start tests create a folder for each test in the temporary directory, and each must remove it when it ends. The run gets
// an empty temporary directory of its own, so only the folders of this run are counted.
describe("first start tests", () => {
  it("leave no first-start folder in the temporary directory", () => {
    const temporary = mkdtempSync(join(tmpdir(), "agents-temp-folders-"));
    try {
      // The variables of an enclosing test run belong to that run, so the child gets an environment without them.
      const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: temporary };
      for (const name of Object.keys(env)) if (name.startsWith("VITEST")) delete env[name];
      execFileSync(process.execPath, [join(process.cwd(), "node_modules/vitest/vitest.mjs"), "run", "src/bin/first-start.test.ts"], { env, encoding: "utf8", stdio: "pipe" });
      expect(readdirSync(temporary).filter((name) => name.startsWith("first-start-"))).toEqual([]);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }, 120000);
});
