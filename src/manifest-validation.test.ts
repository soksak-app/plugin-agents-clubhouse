// plugin.json passes the manifest validator of core (docs/spec/room.md#manifest), validateManifest of the plugin-api release of the
// core version that the plugin installs into, which `sok plugin install` replays; a schema keyword outside the subset of core
// exposures (type, properties, required, items, enum) is refused at install.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validateManifest } from "@soksak/plugin-api";

const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "plugin.json"), "utf8"));

describe("plugin.json", () => {
  it("passes validateManifest of core", () => {
    expect(() => validateManifest(manifest)).not.toThrow();
  });

  it("requires a plugin of the terminal category (C168)", () => {
    expect(manifest.requires).toEqual(["terminal"]);
  });

  // The Go and Rust readers of sok refuse a Slider whose unit is empty with `component Slider needs an integer step and a unit`, which
  // the JS reader of the plugin API accepts, so `sok plugin install` refused 0.0.33 (C183).
  it("gives each Slider a unit that is not empty (C183)", () => {
    const sliders = manifest.settings.flatMap((page: { sections: { items: { component: string; unit?: string }[] }[] }) =>
      page.sections.flatMap((section) => section.items.filter((item) => item.component === "Slider")));
    // The manifest declares no Slider since C196 removed conversationTurns; the rule holds for a Slider that it declares later.
    for (const slider of sliders) expect(slider.unit).toMatch(/^.+$/);
  });
});
