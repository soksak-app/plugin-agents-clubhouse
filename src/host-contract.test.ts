// plugin.json 형식 게이트 (core docs/spec/plugins.md#pluginjson). 방은 spec surface 라 플러그인 CSS 가 없으므로
// 호스트 크롬 셀렉터 검사는 필요 없다: core 가 ui/room.json 을 자기 렌더러로 그린다.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(join(process.cwd(), "plugin.json"), "utf8")) as {
  id: string;
  exposes?: { commands?: { name: string; params: { type: string } }[]; element?: { name: string }[] };
};

// 현재 매니페스트 형식(core docs/spec/plugins.md#pluginjson)에는 permissions 멤버가 없다. core 검사
// (validateManifest)는 이를 알 수 없는 field로 거부하므로, 이전의 "commands" 권한 게이트 시험은 더 이상 기준이
// 아니다. 아래 시험은 현재 형식의 기준을 확인한다: 제거된 멤버가 없고, view surface 가 상대 경로의 .html page 를
// 가리키며, 노출하는 커맨드와 element 의 이름이 플러그인 id 로 시작하고, 커맨드 params 가 object 스키마다.

// 현재 형식에서 제거된 최상위 멤버(core validateManifest 가 거부하는 이름).
// `programs` is a current member (core docs/spec/plugins.md#pluginjson, checkPrograms of the plugin-api release), so it is not listed.
const REMOVED_MEMBERS = ["permissions", "entry", "configuration", "contributes", "views"];

describe("현재 plugin.json 형식 (core plugins.md#pluginjson)", () => {
  it("제거된 멤버를 선언하지 않는다", () => {
    const raw = manifest as unknown as Record<string, unknown>;
    expect(REMOVED_MEMBERS.filter((member) => member in raw)).toEqual([]);
  });

  it("surface 는 ui room 을 가리키는 spec composition 이고 service page 는 패키지 안의 상대 경로 .html 이다 (C263)", () => {
    const raw = manifest as unknown as { surface: { composition: unknown }; ui: { surfaces: Record<string, { spec: string }> }; service: { page: string } };
    expect(raw.surface.composition).toEqual({ kind: "spec", ui: "room" });
    expect(raw.ui.surfaces.room.spec).toBe("ui/room.json");
    const page = raw.service.page;
    expect(page).toMatch(/\.html$/);
    expect(page.startsWith("/")).toBe(false);
    expect(page.split("/")).not.toContain("..");
  });

  it("노출하는 커맨드 이름은 플러그인 id 로 시작하고 params 는 object 스키마다", () => {
    const commands = manifest.exposes?.commands ?? [];
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) {
      expect(command.name.startsWith(`${manifest.id}.`)).toBe(true);
      expect(command.params.type).toBe("object");
    }
  });

  it("노출하는 element 이름은 플러그인 id 로 시작한다", () => {
    for (const element of manifest.exposes?.element ?? []) {
      expect(element.name.startsWith(`${manifest.id}.`)).toBe(true);
    }
  });
});
