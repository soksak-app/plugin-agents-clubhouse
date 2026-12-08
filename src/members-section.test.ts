// The declaration of the member section (C230, docs/spec/room.md#member-section): plugin.json declares the section members, a view of the
// page ui/members.html, and a default set of the right sidebar of the room cards, and the release packs its page and bundle. The member
// section of the room view, its fold and the command members.fold are gone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const manifest = JSON.parse(read("plugin.json"));
const P = "soksak-plugin-agents-clubhouse";

describe("the member section declaration", () => {
  it("declares the section members and maps a set of it to the right sidebar of the room cards", () => {
    expect(manifest.sections).toEqual([{ id: `${P}.members`, name: "멤버", composition: { kind: "view", page: "ui/members.html" }, height: "fill" }]);
    expect(manifest.sidebars).toEqual({ sets: [{ id: "room", title: "방", sections: [`${P}.members`], layout: "list" }], card: { right: "room" } });
  });

  it("packs the page of the section and its bundle, built from src/members.ts", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.files).toEqual(expect.arrayContaining(["ui/members.html", "ui/members.js"]));
    expect(read("ui/members.html")).toContain('src="./members.js"');
    expect(read("build.mjs")).toContain('outfile: "ui/members.js"');
    expect(read("build.mjs")).toContain('entryPoints: ["src/members.ts"]');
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
