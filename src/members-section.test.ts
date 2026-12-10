// The declaration of the member section (C230, C205, docs/spec/room.md#member-section): plugin.json declares the section members, the spec
// surface members of ui/members.json, and a default set of the right sidebar of the room cards, and the release packs its tree. The member
// section of the room view, its fold and the command members.fold are gone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("plugin.json"));
const P = "soksak-plugin-agents-clubhouse";

describe("the member section declaration", () => {
  it("declares the section members and maps a set of it to the right sidebar of the room cards", () => {
    // The section is the spec surface members, which core draws from ui/members.json (C205, D16).
    expect(manifest.sections).toEqual([{ id: `${P}.members`, name: "멤버", composition: { kind: "spec", ui: "members" }, height: "fill" }]);
    expect(manifest.sidebars).toEqual({ sets: [{ id: "room", title: "방", sections: [`${P}.members`], layout: "list" }], card: { right: "room" } });
  });

  it("packs the tree of the section and no page of its own: the service serves it (C205)", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.files).toEqual(expect.arrayContaining(["ui/members.json"]));
    expect(pkg.files).not.toContain("ui/members.html");
    expect(pkg.files).not.toContain("ui/members.js");
    expect(read("build.mjs")).toContain('writeFileSync("ui/members.json"');
    expect(read("build.mjs")).not.toContain("src/members.ts");
  });

  it("declares the status members that the room tab publishes and no fold of a member section in the view", () => {
    const status = manifest.exposes.status.find((one: { name: string }) => one.name === `${P}.members`);
    expect(status?.schema?.required).toEqual(["members"]);
    const names = [...manifest.exposes.commands, ...manifest.exposes.element].map((one: { name: string }) => one.name);
    expect(names).not.toContain(`${P}.members.fold`);
    expect(names).not.toContain(`${P}.fold`);
    expect(names).toContain(`${P}.member`);
  });
});
