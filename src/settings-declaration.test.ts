// The settings that plugin.json declares and core draws (core docs/spec/settings.md#declarations): the setting acceptAll shows the
// warning line of the design under its control while its value is accept (docs/spec/room.md#accept-all).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

type Item = { key?: string; warnIf?: unknown; warn?: unknown };
const manifest = JSON.parse(readFileSync(join(process.cwd(), "plugin.json"), "utf8")) as { settings: { sections: { items: Item[] }[] }[] };
const items = manifest.settings.flatMap((page) => page.sections.flatMap((section) => section.items));

describe("plugin.json settings", () => {
  it("declares the warning line of acceptAll for the value accept", () => {
    const accept = items.find((item) => item.key === "acceptAll");
    expect(accept?.warnIf).toBe("accept");
    expect(accept?.warn).toBe("모든 member가 확인 없이 명령을 실행한다.");
  });
});
