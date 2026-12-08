// A person starts the release (gh workflow run release.yml --ref main), and a push to main runs only ci.yml; the release runs
// ci.yml as its checks and the release gate of the kit (core docs/spec/plugins.md).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(process.cwd(), ".github", "workflows", file), "utf8");

describe("release workflow", () => {
  it("starts the release and the checks only when a person runs them", () => {
    const release = read("release.yml");
    expect(release, "release.yml must start only on workflow_dispatch").toMatch(/^on:\n {2}workflow_dispatch:\n(?! )/m);
    expect(release, "release.yml must not start on a push").not.toMatch(/^ {2}push:/m);
    expect(release, "release.yml must run ci.yml as its checks").toMatch(/^\s*uses: \.\/\.github\/workflows\/ci\.yml$/m);
    expect(release, "release.yml must run the release gate").toMatch(/sok-check release package\.json docs\/features\.md/);
    const ci = read("ci.yml");
    expect(ci, "ci.yml must run only when release.yml calls it or a person dispatches it").toMatch(/^on:\n {2}workflow_call:\n {2}workflow_dispatch:\n\n/m);
    expect(ci, "the pushed range step must run only on a push or a pull request").toMatch(/github\.event_name == 'push' && github\.event\.before/);
  });
});
